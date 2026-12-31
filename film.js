// 播放器約定（紅／白兩版共用）：
// - #road.live：影片模式；#stage[data-scene]：目前段落 id（door/seat/toast/bye）；#stage.daylight：迎娶段。
// - #film article.is-current：目前段落；.is-fading：轉場中；.has-video：影片已可顯示（隱藏封面 img）；.show-title：段落名 h2 顯示期間。
// - .opening.is-visible：開場標語顯示期間（迎娶前 3.5s）。
// - .journey i：.passed／.current；.mast.solid：離開影片或減少動態時套用。
// - V18 轉場與異常收斂：
//   1. 送客接迎娶維持淡出 500ms／淡入 700ms（softCurve）；其餘三段淡出 300ms／淡入 450ms（cos/sin^1.35 曲線），
//      標記延遲 50ms／120ms。正常網速下換場時間與曲線不變。
//   2. 所有異常（目前段出錯、目標段出錯、淡出後接不上、seek／解碼卡住、黑畫面超時 800ms、play() 連續失敗退避上限）
//      一律走單一 recover()：清狀態 → 接任一首格就緒段並淡入 → 否則重播目前段（可立即播時）→ 否則顯示迎娶封面（opacity 1）並停 rAF；
//      封面狀態下任一影片就緒仍可接回。
//   3. 等待共用一個 4 秒實際時間期限（不受掉幀與換目標歸零影響），期間預載後續段落；敬酒終點於任何狀態皆守住。
(() => {
  'use strict'
  const get = s => document.querySelector(s)
  const film = get('#film')
  if (!film) return
  const stage = get('#stage') || film.parentElement
  const road = get('#road') || stage.parentElement
  const mast = get('.mast'), opening = get('.opening'), toggle = get('#pause')
  const dots = [...document.querySelectorAll('.journey i')]
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const mobileLayout = matchMedia('(max-width: 960px), (max-aspect-ratio: 1/1)')
  const clamp = n => Math.min(1, Math.max(0, n))
  const softCurve = t => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t))
  const dipOutShort = t => Math.pow(Math.cos(Math.PI * 0.5 * clamp(t)), 1.35)
  const dipInShort = t => Math.pow(Math.sin(Math.PI * 0.5 * clamp(t)), 1.35)
  const DIP_LONG_OUT_MS = 500
  const DIP_LONG_IN_MS = 700
  const DIP_LONG_SYNC_MS = 120
  const DIP_SHORT_OUT_MS = 300
  const DIP_SHORT_IN_MS = 450
  const DIP_SHORT_SYNC_MS = 50
  const WAIT_LIMIT_MS = 4000
  const DARK_LIMIT_MS = 800
  const PLAY_MAX_FAILS = 3
  const isLongDipPair = (fromId, toId) => fromId === 'bye' && toId === 'door'
  const useMobileMedia = innerWidth <= 960 || Boolean(navigator.connection && navigator.connection.saveData)
  const mediaSuffix = useMobileMedia ? '-m.mp4' : '.mp4'
  const tracks = [
    [.62, .608, .59, .575, .563, .55, .533, .516, .50, .5, .5],
    [.57, .53, .50, .535, .515, .475, .445, .44, .44, .44, .44],
    [.655, .64, .615, .584, .562, .535, .506, .468, .42, .355, .294, .224, .15],
    [.641, .596, .565, .548, .545, .545, .545]
  ]
  const titleSpan = [[3.9, 8.3], [0, 4.6], [0, 3.35], [0, 3.35]]
  const chapters = [...film.querySelectorAll('article')].map((el, i) => ({
    el, id: el.id, index: i, img: el.querySelector('img'),
    track: tracks[i] || tracks[0],
    // 敬酒運鏡加速，每半秒取一次雙人中心，其餘每秒一次。
    panDurMs: ((tracks[i] || tracks[0]).length - 1) * (el.id === 'toast' ? 500 : 1000),
    video: null, anim: null, shown: false, starting: false, failed: false,
    playFails: 0, playWaitMs: 0, playBlocked: false,
    vis: '', z: '', op: -1, fading: false, titleOn: null
  }))
  if (!chapters.length) return

  let width = 0, height = 0, screenW = 0, screenH = 0, panMode = false, mastH = 72, mastFixed = true
  let filmTop = 0, filmHeight = 700
  let active = 0, dipStage = '', dipTarget = -1, dipFromHold = false, dipSynced = true, dipLong = false
  let waitHold = false, waitMs = 0, fadeMs = 0, darkMs = 0
  let coverFallback = false, coverFrom = 0, coverRewound = false, everShown = false, laps = 0
  let held = false, deniedIdx = -1, inView = true, frame = 0, lastMs = null, lastScrollMs = -1e4
  let openingOn = null, mastSolid = null, mastOver = null, filmHasMedia = false
  let booted = false, firstReady = false

  const dipOutMs = () => dipLong ? DIP_LONG_OUT_MS : DIP_SHORT_OUT_MS
  const dipInMs = () => dipLong ? DIP_LONG_IN_MS : DIP_SHORT_IN_MS
  const dipSyncMs = () => dipLong ? DIP_LONG_SYNC_MS : DIP_SHORT_SYNC_MS
  const hasCover = img => Boolean(img && img.complete && img.naturalWidth > 0)
  const canRun = () => road.classList.contains('live') && !held && !document.hidden && inView
  const request = () => { if (!frame && !coverFallback && road.classList.contains('live')) frame = requestAnimationFrame(tick) }
  const pauseAll = () => {
    for (const c of chapters) {
      if (c.video && !c.video.paused) c.video.pause()
      if (c.anim && c.anim.playState === 'running') c.anim.pause()
    }
  }

  function clearTransition() {
    dipStage = ''
    dipTarget = -1
    dipFromHold = false
    dipSynced = true
    dipLong = false
    fadeMs = 0
    waitHold = false
    waitMs = 0
  }

  function checkHasMedia() {
    if (!road.classList.contains('live')) return false
    const cur = chapters[active]
    if (!cur) return false
    if (cur.shown) return true
    return active === 0 && hasCover(cur.img)
  }

  function syncMedia() {
    const ready = checkHasMedia()
    if (ready !== filmHasMedia) {
      filmHasMedia = ready
      film.classList.toggle('has-media', ready)
    }
    syncMast()
  }

  function syncMast() {
    if (!mast) return
    const live = road.classList.contains('live')
    const over = live && filmHasMedia
    const solid = !over || filmTop + filmHeight - scrollY <= mastH
    if (over !== mastOver) {
      mastOver = over
      mast.classList.toggle('over-film', over)
    }
    if (solid !== mastSolid) {
      mastSolid = solid
      mast.classList.toggle('solid', solid)
    }
  }

  function syncScene() {
    stage.dataset.scene = chapters[active].id
    stage.classList.toggle('daylight', active === 0)
    chapters.forEach((c, i) => c.el.classList.toggle('is-current', i === active))
    dots.forEach((d, i) => {
      d.classList.toggle('passed', i < active)
      d.classList.toggle('current', i === active)
    })
  }

  function setButton(paused) {
    if (!toggle) return
    toggle.textContent = paused ? '播放' : '暫停'
    toggle.setAttribute('aria-pressed', String(paused))
  }

  function shiftAt(cx) {
    const spill = screenW - width
    const left = spill > 0 ? Math.max(0, Math.min(spill, cx * screenW - width / 2)) : 0
    const ty = -0.4 * (screenH - height)
    return `translate3d(${(-left).toFixed(1)}px,${ty.toFixed(1)}px,0)`
  }

  function buildPanAnim(scene) {
    if (scene.anim) { scene.anim.cancel(); scene.anim = null }
    const v = scene.video
    if (!panMode || !v || typeof v.animate !== 'function') return
    const frames = scene.track.map(cx => ({ transform: shiftAt(cx) }))
    const anim = v.animate(frames, { duration: scene.panDurMs, easing: 'linear', fill: 'forwards' })
    anim.pause()
    const t = scene.shown ? v.currentTime : 0
    anim.currentTime = Math.min(scene.panDurMs, t * 1000)
    scene.anim = anim
  }

  function syncPan(scene, shouldPlay) {
    const anim = scene.anim
    if (!panMode || !anim) return
    const v = scene.video
    const t = v && scene.shown ? v.currentTime : 0
    const wantMs = Math.min(scene.panDurMs, t * 1000)
    const live = shouldPlay && v && scene.shown && !v.paused && !v.ended && !v.seeking && v.readyState >= 2
    if (live) {
      if (anim.playState !== 'running') {
        anim.currentTime = wantMs
        anim.play()
      } else {
        const curMs = typeof anim.currentTime === 'number' ? anim.currentTime : 0
        if (Math.abs(curMs - wantMs) > (scene.id === 'toast' ? 40 : 120)) anim.currentTime = wantMs
      }
    } else if (anim.playState === 'running') {
      anim.pause()
      anim.currentTime = wantMs
    }
  }

  function applyBox(scene) {
    if (scene.anim) { scene.anim.cancel(); scene.anim = null }
    const targets = scene.video ? [scene.img, scene.video] : [scene.img]
    for (const m of targets) {
      if (!m) continue
      if (panMode) {
        m.style.width = screenW + 'px'
        m.style.height = screenH + 'px'
        m.style.maxWidth = 'none'
        m.style.willChange = 'transform'
      } else {
        m.style.width = ''
        m.style.height = ''
        m.style.maxWidth = ''
        m.style.transform = ''
        m.style.willChange = ''
      }
    }
    if (panMode) {
      if (scene.img) scene.img.style.transform = shiftAt(scene.track[0])
      if (scene.video) {
        scene.video.style.transform = ''
        buildPanAnim(scene)
      }
    }
  }

  function markFailed(scene) {
    if (!scene || scene.failed) return
    scene.failed = true
    scene.starting = false
    scene.shown = false
    scene.el.classList.remove('has-video')
    if (scene.anim) { scene.anim.cancel(); scene.anim = null }
    if (scene.video) {
      scene.video.style.opacity = '0'
      if (!scene.video.paused) scene.video.pause()
    }
    if (scene.index === 0 && scene.img) scene.img.style.visibility = ''
  }

  function onMediaEvent() {
    if (!road.classList.contains('live')) return
    if (coverFallback) {
      tryResumeFromCover()
      return
    }
    request()
  }

  function prepare(scene) {
    if (scene.failed) return null
    if (scene.video) {
      if (scene.video.error) {
        markFailed(scene)
        return null
      }
      // 預先回捲上一輪播完的片段至第一格，避免轉場當格才觸發關鍵影格解碼
      if (scene.index !== active && scene.video.paused && !scene.video.seeking && scene.video.currentTime > 0.05) {
        scene.video.currentTime = 0
      }
      return scene.video
    }
    const v = scene.video = document.createElement('video')
    v.muted = v.playsInline = true
    v.preload = 'auto'
    v.setAttribute('aria-hidden', 'true')
    v.style.opacity = '0'
    for (const ev of ['loadeddata', 'canplay', 'canplaythrough', 'playing', 'seeked', 'ended']) {
      v.addEventListener(ev, onMediaEvent)
    }
    v.addEventListener('error', () => {
      markFailed(scene)
      if (scene === chapters[active] && held) {
        if (deniedIdx === scene.index) deniedIdx = -1
        enterCoverFallback()
        return
      }
      if (!coverFallback) request()
    })
    const anchor = scene.img ? (scene.img.closest('picture') || scene.img) : null
    if (anchor) anchor.after(v)
    else scene.el.prepend(v)
    applyBox(scene)
    v.src = 'media/' + scene.id + mediaSuffix
    return v
  }

  function preloadOthers(fromIdx) {
    for (let step = 1; step < chapters.length; step++) {
      const c = chapters[(fromIdx + step) % chapters.length]
      if (!c.failed) prepare(c)
    }
  }

  // 敬酒後鏡頭推近，兩人的臉逐漸超出直式取景寬度，原片最後也切到新娘。
  // 依可見寬度提前接送客，避免拉伸影像或加黑邊。
  function playUntil(scene) {
    const duration = scene.video.duration
    if (scene.id !== 'toast') return duration
    const end = 2.95 + clamp((width / height - .46) / .24) * 2.45
    return Math.min(duration, end)
  }

  function atToastEnd(scene) {
    if (!scene || scene.id !== 'toast' || !scene.video) return false
    const v = scene.video
    if (!Number.isFinite(v.duration) || v.duration <= 0) return false
    const endT = playUntil(scene)
    if (v.currentTime >= endT - 0.02) {
      if (!v.paused) v.pause()
      if (v.currentTime > endT + 0.01 && !v.seeking) v.currentTime = endT
      return true
    }
    return false
  }

  function canPreloadNext(scene) {
    const v = scene.video
    if (!scene.shown || !v || v.seeking || !Number.isFinite(v.duration) || v.duration <= 0) return false
    if (performance.now() - lastScrollMs < 180) return false
    const left = playUntil(scene) - v.currentTime
    if (v.ended || left <= 3.2) return true
    if (v.paused || v.currentTime < 1.2) return false
    let bufEnd = 0
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= v.currentTime + 0.2 && v.buffered.end(i) > bufEnd) {
        bufEnd = v.buffered.end(i)
      }
    }
    return bufEnd >= v.duration - 0.8 || (v.readyState >= 4 && v.currentTime >= 1.8)
  }

  function isFrameReady(scene) {
    const v = scene && scene.video
    return Boolean(scene && !scene.failed && v && !v.error && v.readyState >= 2 && v.videoWidth > 0 && !v.seeking && v.currentTime <= 0.05)
  }

  function isNextReady(scene) {
    const v = scene && scene.video
    return Boolean(scene && !scene.failed && v && !v.error && v.readyState >= 3 && v.videoWidth > 0 && !v.seeking && v.currentTime <= 0.05)
  }

  function hasDecodedFrame(scene) {
    const v = scene && scene.video
    return Boolean(scene && !scene.failed && v && !v.error && v.readyState >= 2 && v.videoWidth > 0 && !v.seeking)
  }

  function hasVisibleFrame(scene) {
    if (!scene) return false
    const v = scene.video
    if (scene.shown && !scene.failed && v && !v.error && v.readyState >= 2 && v.videoWidth > 0 && v.style.opacity !== '0') return true
    if (scene.index === 0 && hasCover(scene.img) && scene.img.style.visibility !== 'hidden') return true
    return false
  }

  function visibleOpacity() {
    const cur = chapters[active]
    if (!hasVisibleFrame(cur)) return 0
    return cur.op >= 0 ? cur.op : 1
  }

  function pickNextTarget(fromIdx) {
    for (let step = 1; step < chapters.length; step++) {
      const idx = (fromIdx + step) % chapters.length
      if (!chapters[idx].failed) return idx
    }
    return fromIdx
  }

  function showVideo(scene) {
    const v = scene.video
    if (scene.shown || scene.failed || !v || v.error || v.readyState < 2 || !v.videoWidth || v.seeking) return
    scene.shown = true
    everShown = true
    v.style.opacity = '1'
    if (scene.img) scene.img.style.visibility = 'hidden'
    scene.el.classList.add('has-video')
    if (scene.index === active && !coverFallback) film.classList.remove('is-cover')
    film.classList.add('is-ready')
    if (panMode && !scene.anim) buildPanAnim(scene)
    if (scene.index === active) syncMedia()
  }

  function place(scene, i, shouldPlay) {
    const v = scene.video, t = v && scene.shown ? v.currentTime : 0
    syncPan(scene, shouldPlay)
    const [t0, t1] = i === 0 && !opening ? [0, 4.6] : (titleSpan[i] || [0, 3.5])
    const wantTitle = i === active && t >= t0 && t < t1
    if (scene.titleOn !== wantTitle) {
      scene.titleOn = wantTitle
      scene.el.classList.toggle('show-title', wantTitle)
    }
    if (opening && i === active) {
      const wantOpen = active === 0 && t < 3.5
      if (openingOn !== wantOpen) {
        openingOn = wantOpen
        opening.classList.toggle('is-visible', wantOpen)
      }
    }
  }

  function paintLayers() {
    let activeOp = 1
    if (dipStage === 'out') {
      activeOp = dipLong ? 1 - softCurve(fadeMs / dipOutMs()) : dipOutShort(fadeMs / dipOutMs())
    } else if (dipStage === 'in') {
      activeOp = dipLong ? softCurve(fadeMs / dipInMs()) : dipInShort(fadeMs / dipInMs())
    }
    for (let i = 0; i < chapters.length; i++) {
      const c = chapters[i]
      const on = i === active
      const vis = on ? 'visible' : 'hidden'
      const z = on ? '1' : '0'
      const op = on ? activeOp : 0
      const fading = Boolean(dipStage) && on
      if (c.fading !== fading) { c.fading = fading; c.el.classList.toggle('is-fading', fading) }
      if (c.vis !== vis) { c.vis = vis; c.el.style.visibility = vis }
      if (c.z !== z) { c.z = z; c.el.style.zIndex = z }
      if (c.op < 0 || (op === 0 || op === 1 ? c.op !== op : Math.abs(op - c.op) >= 0.002)) {
        c.op = op
        c.el.style.opacity = String(op)
      }
    }
  }

  function parkScene(scene) {
    if (scene.titleOn) { scene.titleOn = false; scene.el.classList.remove('show-title') }
    if (scene.anim) {
      scene.anim.pause()
      scene.anim.currentTime = 0
    }
    if (scene.video && !scene.video.paused) scene.video.pause()
  }

  function enterCoverFallback() {
    coverFrom = active
    coverFallback = true
    coverRewound = false
    darkMs = 0
    clearTransition()
    pauseAll()
    const door = chapters[0]
    door.shown = false
    door.el.classList.remove('has-video')
    if (door.video) door.video.style.opacity = '0'
    if (door.img) door.img.style.visibility = ''
    film.classList.add('is-cover')
    film.classList.remove('is-ready')
    active = 0
    syncScene()
    syncMedia()
    place(door, 0, false)
    paintLayers()
    if (frame) { cancelAnimationFrame(frame); frame = 0 }
    lastMs = null
  }

  function tryResumeFromCover() {
    if (!coverFallback || !canRun()) return false
    for (let step = 1; step <= chapters.length; step++) {
      const idx = (coverFrom + step) % chapters.length
      const c = chapters[idx]
      if (!c.playBlocked && isFrameReady(c)) {
        coverFallback = false
        coverRewound = false
        darkMs = 0
        active = idx
        if (active === 0 && everShown) laps++
        film.classList.remove('is-cover')
        if (c.shown) film.classList.add('is-ready')
        else showVideo(c)
        syncScene()
        syncMedia()
        if (c.anim) c.anim.currentTime = 0
        tryPlay(c)
        place(c, active, true)
        paintLayers()
        request()
        return true
      }
    }
    const orig = chapters[coverFrom]
    const ov = orig && !orig.failed && !orig.playBlocked ? orig.video : null
    if (!coverRewound && ov && !ov.error && ov.readyState >= 2 && ov.videoWidth > 0 && !ov.seeking && ov.currentTime > 0.05) {
      coverRewound = true
      if (!ov.paused) ov.pause()
      ov.currentTime = 0
      if (!ov.seeking && isFrameReady(orig)) return tryResumeFromCover()
    }
    return false
  }

  // 單一恢復出口：清掉全部換場與等待狀態 → 接任一首格就緒段落並淡入 → 否則重播目前段（可立即播時）→ 否則顯示迎娶封面並停 rAF。
  function recover() {
    const prevActive = active
    const alreadyDark = darkMs >= DARK_LIMIT_MS - 120
    clearTransition()
    preloadOthers(prevActive)

    for (let step = 1; step < chapters.length; step++) {
      const altIdx = (prevActive + step) % chapters.length
      const alt = chapters[altIdx]
      if (!alt.playBlocked && isFrameReady(alt)) {
        showVideo(alt)
        parkScene(chapters[prevActive])
        active = altIdx
        dipLong = false
        dipStage = 'in'
        dipSynced = false
        fadeMs = alreadyDark ? 60 : 0
        if (active === 0) laps++
        if (alt.anim) alt.anim.currentTime = 0
        if (canRun()) tryPlay(alt)
        if (fadeMs >= dipSyncMs()) { dipSynced = true; syncScene() }
        syncMedia()
        place(alt, active, canRun())
        paintLayers()
        if (visibleOpacity() >= 0.1) darkMs = 0
        request()
        return
      }
    }

    const cur = chapters[prevActive]
    const v = cur && !cur.failed && !cur.playBlocked ? cur.video : null
    if (cur && v && !v.error && v.readyState >= 2 && v.videoWidth > 0 && !v.seeking && darkMs < DARK_LIMIT_MS) {
      if (v.currentTime > 0.05) {
        if (!v.paused) v.pause()
        v.currentTime = 0
      }
      if (!v.seeking && v.readyState >= 2) {
        showVideo(cur)
        dipLong = false
        dipStage = 'in'
        dipSynced = true
        fadeMs = alreadyDark ? 60 : 0
        if (active === 0) laps++
        if (cur.anim) cur.anim.currentTime = 0
        if (canRun()) tryPlay(cur)
        syncMedia()
        place(cur, active, canRun())
        paintLayers()
        if (visibleOpacity() >= 0.1) darkMs = 0
        request()
        return
      }
    }

    enterCoverFallback()
  }

  function startDipOut(targetIdx) {
    const cur = chapters[active], next = chapters[targetIdx]
    if (targetIdx !== active) {
      if (!next || next.failed) return false
      const nv = prepare(next)
      if (!nv || nv.error) { markFailed(next); return false }
      if (nv.currentTime > 0.05 && !nv.seeking) { nv.currentTime = 0; return false }
      if (isFrameReady(next)) showVideo(next)
      if (!isNextReady(next)) return false
    } else {
      if (!cur.video || cur.failed || cur.video.error || cur.video.readyState < 2) return false
    }
    const wasHold = waitHold || atToastEnd(cur)
    clearTransition()
    dipTarget = targetIdx
    dipLong = targetIdx !== active && isLongDipPair(cur.id, next.id)
    dipStage = 'out'
    dipFromHold = wasHold
    paintLayers()
    request()
    return true
  }

  // 下一段已停在第一格就緒時，淡出一完立刻進入淡入並同步觸發 play()，不在暖棕黑底等 play()；重播目前段則先歸零首格再淡入
  function enterDipIn(targetIdx, carryMs = 0) {
    const next = chapters[targetIdx]
    if (!next || next.failed || next.playBlocked) return false
    const nv = prepare(next)
    if (!nv || nv.error) { markFailed(next); return false }
    const isReplay = targetIdx === active
    if (isReplay) {
      if (nv.currentTime > 0.05) {
        if (!nv.paused) nv.pause()
        if (!nv.seeking) nv.currentTime = 0
        return false
      }
      if (nv.seeking || nv.readyState < 2 || !nv.videoWidth) return false
    } else {
      if (nv.currentTime > 0.05 && !nv.seeking) { nv.currentTime = 0; return false }
      if (!isFrameReady(next)) return false
      showVideo(next)
      parkScene(chapters[active])
      active = targetIdx
    }
    dipStage = 'in'
    dipTarget = -1
    dipFromHold = false
    dipSynced = isReplay
    fadeMs = Math.max(0, carryMs)
    if (active === 0) laps++
    if (next.anim) next.anim.currentTime = 0
    if (canRun()) tryPlay(next)
    if (!dipSynced && fadeMs >= dipSyncMs()) {
      dipSynced = true
      syncScene()
    }
    syncMedia()
    place(next, active, canRun())
    paintLayers()
    request()
    return true
  }

  function tryPlay(scene) {
    if (!scene || scene.failed || scene.playBlocked || scene.playWaitMs > 0) return
    const v = prepare(scene)
    if (!v || !v.paused || v.ended || scene.starting) return
    scene.starting = true
    v.play().then(() => {
      scene.starting = false
      scene.playFails = 0
      scene.playWaitMs = 0
      scene.playBlocked = false
      if (!canRun() || waitHold || (scene === chapters[active] && (dipFromHold || atToastEnd(scene)))) {
        v.pause()
        return
      }
      showVideo(scene)
      request()
    }, err => {
      scene.starting = false
      if (v.error) {
        markFailed(scene)
        if (scene === chapters[active] && held) {
          if (deniedIdx === scene.index) deniedIdx = -1
          enterCoverFallback()
          return
        }
        if (!coverFallback) request()
        return
      }
      if (err && err.name === 'NotAllowedError') {
        if (scene === chapters[active] && canRun()) hold(true, scene.index)
        return
      }
      scene.playFails++
      if (scene.playFails >= PLAY_MAX_FAILS) {
        scene.playBlocked = true
        if (scene === chapters[active] && canRun()) recover()
      } else {
        scene.playWaitMs = 150 * Math.pow(3, scene.playFails - 1)
        request()
      }
    })
  }

  function wake() {
    if (!canRun()) { pauseAll(); return }
    if (coverFallback) { tryResumeFromCover(); return }
    request()
  }

  function showPausedFrame() {
    const cur = chapters[active]
    if (hasDecodedFrame(cur)) {
      clearTransition()
      film.classList.remove('is-cover')
      if (cur.shown) film.classList.add('is-ready')
      else showVideo(cur)
      syncScene()
      syncMedia()
      place(cur, active, false)
      paintLayers()
      return
    }
    if (dipStage === 'out' && dipTarget >= 0 && dipTarget !== active && isFrameReady(chapters[dipTarget])) {
      const targetIdx = dipTarget
      const target = chapters[targetIdx]
      parkScene(cur)
      active = targetIdx
      if (active === 0) laps++
      clearTransition()
      film.classList.remove('is-cover')
      if (target.shown) film.classList.add('is-ready')
      else showVideo(target)
      syncScene()
      syncMedia()
      place(target, active, false)
      paintLayers()
      return
    }
    enterCoverFallback()
  }

  function hold(on, denied = -1) {
    if (!on) {
      // Keep the trusted click through play(). Waiting for scroll would lose it.
      if (document.hidden || reduced.matches || !road.classList.contains('live')) return
      cacheGeometry()
      checkView()
      if (!inView) {
        window.scrollTo({ top: filmTop, behavior: 'instant' })
        checkView()
        syncMast()
        if (!inView) return
      }
    }
    held = on
    setButton(on)
    lastMs = null
    if (on) {
      pauseAll()
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
      if (denied >= 0) {
        deniedIdx = denied
        if (visibleOpacity() < 1) {
          enterCoverFallback()
        } else {
          if (!dipSynced) { dipSynced = true; syncScene() }
          syncMedia()
        }
        return
      }
      deniedIdx = -1
      if (visibleOpacity() < 0.5) {
        showPausedFrame()
      } else if (!dipSynced) {
        dipSynced = true
        syncScene()
      }
      return
    }
    for (const c of chapters) {
      c.playFails = 0
      c.playWaitMs = 0
      c.playBlocked = false
    }
    if (!canRun()) return
    if (deniedIdx >= 0) {
      const target = chapters[deniedIdx]
      deniedIdx = -1
      if (target && !target.failed) {
        if (target.video && target.video.error) {
          markFailed(target)
        } else {
          active = target.index
          const v = prepare(target)
          if (v) {
            coverFallback = false
            coverRewound = false
            darkMs = 0
            clearTransition()
            film.classList.remove('is-cover')
            if (hasDecodedFrame(target)) {
              if (target.shown) film.classList.add('is-ready')
              else showVideo(target)
            }
            syncScene()
            syncMedia()
            if (target.anim) target.anim.currentTime = Math.min(target.panDurMs, (target.shown ? v.currentTime : 0) * 1000)
            if (!atToastEnd(target)) tryPlay(target)
            place(target, active, true)
            paintLayers()
            request()
            return
          }
        }
      }
    }
    if (coverFallback) {
      if (!tryResumeFromCover()) preloadOthers(coverFrom)
      return
    }
    const cur = chapters[active]
    if (!waitHold && !dipFromHold && !atToastEnd(cur)) tryPlay(cur)
    request()
  }

  function tick(ms) {
    frame = 0
    const wallDt = lastMs !== null ? Math.max(0, ms - lastMs) : 0
    const dt = Math.min(50, lastMs !== null ? wallDt : 16)
    lastMs = ms
    if (!road.classList.contains('live') || coverFallback) return
    const run = canRun(), cur = chapters[active]
    if (!firstReady && active === 0) return

    if (run) {
      for (const c of chapters) {
        if (c.playWaitMs > 0) c.playWaitMs = Math.max(0, c.playWaitMs - wallDt)
      }
      if (cur.failed || (cur.video && cur.video.error)) {
        markFailed(cur)
        recover()
        return
      }
      if (visibleOpacity() < 0.1) {
        darkMs += wallDt
        if (darkMs >= DARK_LIMIT_MS) {
          recover()
          return
        }
      } else {
        darkMs = 0
      }
    }

    const v = prepare(cur)
    if (!v) {
      if (run) recover()
      return
    }
    if (waitHold && !v.ended && Number.isFinite(v.duration) && v.duration > 0 && v.currentTime < playUntil(cur) - 0.25) {
      waitHold = false
      waitMs = 0
    }
    const nextIdx = pickNextTarget(active)
    if (chapters.length > 1 && !dipStage && nextIdx !== active) {
      if (waitHold) preloadOthers(active)
      else if (canPreloadNext(cur)) prepare(chapters[nextIdx])
    }
    // 預載好的下一段在透明隱藏層就先備妥第一格（隱藏其封面），確保淡出結束能零延遲切入
    if (chapters.length > 1 && cur.shown && !held && nextIdx !== active) {
      const nxt = chapters[nextIdx]
      if (nxt.video && !nxt.shown && isFrameReady(nxt)) showVideo(nxt)
    }

    if (run) {
      const toastFrozen = atToastEnd(cur)
      if (toastFrozen && dipStage === 'out') dipFromHold = true
      if (!waitHold && !dipFromHold && !toastFrozen && v.paused && !v.ended && v.readyState >= 2 && !v.seeking) {
        tryPlay(cur)
      }
      if (!v.paused) showVideo(cur)

      if (dipStage === 'out') {
        const targetIdx = dipTarget >= 0 ? dipTarget : nextIdx
        const tgt = chapters[targetIdx]
        if (targetIdx !== active && (!tgt || tgt.failed || tgt.video?.error)) {
          if (tgt) markFailed(tgt)
          recover()
          return
        }
        if (dipFromHold || ((!v.paused && v.readyState >= 2 && !v.seeking) || v.ended)) {
          fadeMs += dt
          if (fadeMs >= dipOutMs()) {
            const over = Math.min(dt, fadeMs - dipOutMs())
            if (!enterDipIn(targetIdx, over)) {
              recover()
              return
            }
          }
        }
      } else if (dipStage === 'in') {
        if (cur.shown && v.readyState >= 2 && !v.seeking) {
          fadeMs += dt
          if (!dipSynced && fadeMs >= dipSyncMs()) {
            dipSynced = true
            syncScene()
          }
          if (fadeMs >= dipInMs()) {
            if (!dipSynced) { dipSynced = true; syncScene() }
            dipStage = ''
            fadeMs = 0
          }
        }
      } else if (Number.isFinite(v.duration) && v.duration > 0) {
        const endT = playUntil(cur)
        if (waitHold) {
          if (!v.paused) v.pause()
          preloadOthers(active)
          if (nextIdx === active) {
            if (!startDipOut(active)) { recover(); return }
          } else if (isNextReady(chapters[nextIdx])) {
            startDipOut(nextIdx)
          } else {
            waitMs += wallDt
            if (waitMs >= WAIT_LIMIT_MS) {
              let chosen = active
              for (let step = 1; step < chapters.length; step++) {
                const idx = (active + step) % chapters.length
                if (isNextReady(chapters[idx])) { chosen = idx; break }
              }
              if (!startDipOut(chosen)) { recover(); return }
            }
          }
        } else {
          const target = chapters[nextIdx]
          const needOut = (nextIdx !== active && isLongDipPair(cur.id, target.id)) ? DIP_LONG_OUT_MS : DIP_SHORT_OUT_MS
          const left = endT - v.currentTime
          if (v.ended || left <= needOut / 1000) {
            if (!startDipOut(nextIdx) && (v.ended || left <= 0.02)) {
              if (!v.paused) v.pause()
              atToastEnd(cur)
              waitHold = true
              waitMs = 0
              preloadOthers(active)
            }
          }
        }
      }
    } else {
      pauseAll()
    }
    place(chapters[active], active, run)
    paintLayers()
    if (run) request()
  }

  function cacheGeometry() {
    mastH = mast ? (mast.offsetHeight || 72) : 72
    mastFixed = Boolean(mast && getComputedStyle(mast).position === 'fixed')
    const sy = scrollY
    const fr = film.getBoundingClientRect()
    filmTop = fr.top + sy
    filmHeight = fr.height
  }

  function checkView() {
    const top = mastFixed ? mastH : 0
    const rTop = filmTop - scrollY
    const rBottom = rTop + filmHeight
    const visible = Math.min(rBottom, innerHeight) - Math.max(rTop, top)
    const base = Math.min(filmHeight, innerHeight - top)
    const minRatio = mobileLayout.matches ? 0.35 : 0.05
    inView = filmHeight > 0 && base > 0 && visible >= base * minRatio
  }

  function measure() {
    const wasInView = inView
    cacheGeometry()
    syncMast()
    checkView()
    if (inView !== wasInView) lastMs = null
    if (!road.classList.contains('live')) return
    width = film.clientWidth || stage.clientWidth
    height = film.clientHeight || stage.clientHeight
    if (!width || !height) return
    screenW = Math.max(width, height * 16 / 9)
    screenH = screenW * 9 / 16
    panMode = (screenW - width) > 0.5
    for (const c of chapters) applyBox(c)
    place(chapters[active], active, canRun())
    paintLayers()
    if (!wasInView && inView) wake()
    else request()
  }

  function startFirstVideo() {
    if (firstReady || !road.classList.contains('live')) return
    firstReady = true
    prepare(chapters[active])
    request()
  }

  function scheduleFirstVideo() {
    if (firstReady) return
    const img = chapters[0].img
    if (!img || hasCover(img)) {
      syncMedia()
      startFirstVideo()
      return
    }
    const done = () => {
      syncMedia()
      startFirstVideo()
    }
    img.addEventListener('load', done, { once: true })
    img.addEventListener('error', done, { once: true })
    setTimeout(done, 1200)
  }

  function configure() {
    booted = true
    const live = !reduced.matches
    road.classList.toggle('live', live)
    if (!live) {
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
      clearTransition()
      darkMs = 0; coverFallback = false; coverRewound = false; deniedIdx = -1; lastMs = null; openingOn = null; firstReady = false
      film.classList.remove('is-ready', 'has-media', 'is-cover')
      filmHasMedia = false
      delete stage.dataset.scene
      stage.classList.remove('daylight')
      opening?.classList.remove('is-visible')
      dots.forEach(d => d.classList.remove('passed', 'current'))
      for (const c of chapters) {
        if (c.anim) { c.anim.cancel(); c.anim = null }
        c.video?.remove(); c.video = null; c.shown = false; c.starting = false
        c.playFails = 0; c.playWaitMs = 0; c.playBlocked = false
        c.vis = ''; c.z = ''; c.op = -1; c.fading = false; c.titleOn = null
        c.el.classList.remove('is-current', 'is-fading', 'has-video', 'show-title')
        c.el.removeAttribute('style'); c.img?.removeAttribute('style')
      }
      cacheGeometry()
      syncMedia()
      return
    }
    setButton(held)
    syncScene()
    measure()
    syncMedia()
    scheduleFirstVideo()
  }

  if (toggle) toggle.addEventListener('click', () => hold(!held))
  document.addEventListener('visibilitychange', () => { lastMs = null; wake() })
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(() => {
      if (!booted) return
      const was = inView
      checkView()
      if (inView !== was) lastMs = null
      wake()
    }, { threshold: [0, 0.05, 0.2, 0.35, 0.5] }).observe(film)
  }
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => { if (booted) measure() }).observe(film)
  }
  reduced.addEventListener('change', configure)
  addEventListener('resize', () => { if (booted) measure() })
  addEventListener('scroll', () => {
    lastScrollMs = performance.now()
    if (!booted) return
    const was = inView
    checkView()
    syncMast()
    if (inView !== was) {
      lastMs = null
      wake()
    }
  }, { passive: true })
  addEventListener('pageshow', () => { lastMs = null; if (booted) measure() })
  window.__film = {
    get scene() { return chapters[active].id },
    get index() { return active },
    get laps() { return laps },
    get held() { return held },
    get fading() { return Boolean(dipStage) },
    get dipStage() { return dipStage },
    get waitHold() { return waitHold },
    get coverFallback() { return coverFallback },
    get failed() { return chapters.filter(c => c.failed).map(c => c.id) },
    get inView() { return inView },
    get mobileMedia() { return useMobileMedia }
  }
  // 首繪完成後再依原順序載入首屏下方腳本（inquiry → tower → white → motion），不阻塞首次繪製與封面出現
  let restLoaded = false
  function loadDeferredScripts() {
    if (restLoaded) return
    restLoaded = true
    const head = document.head || document.documentElement
    for (const src of ['inquiry.js', 'tower.js', 'white.js', 'motion.js']) {
      if (document.querySelector(`script[src="${src}"]`)) continue
      const s = document.createElement('script')
      s.src = src
      s.async = false
      head.append(s)
    }
  }

  let bootScheduled = false
  function bootAfterPaint() {
    if (bootScheduled) return
    bootScheduled = true
    configure()
    loadDeferredScripts()
  }

  // 減少動態模式立即收起播放態；正常模式先標記 .live 與初始段落（不觸發排版），等首繪送出後再啟動影片與下方腳本
  if (reduced.matches) {
    configure()
    requestAnimationFrame(() => setTimeout(loadDeferredScripts, 0))
    setTimeout(loadDeferredScripts, 120)
  } else {
    road.classList.add('live')
    setButton(held)
    syncScene()
    syncMedia()
    if (chapters[0].img && !hasCover(chapters[0].img)) {
      chapters[0].img.addEventListener('load', syncMedia, { once: true })
    }
    requestAnimationFrame(() => setTimeout(bootAfterPaint, 0))
    setTimeout(bootAfterPaint, 120)
  }
})()
