// 播放器約定（紅／白兩版共用）：
// - #road.live：影片模式；#stage[data-scene]：目前段落 id（door/seat/toast/bye）；#stage.daylight：迎娶段。
// - #film article.is-current：目前段落；.is-fading：轉場中；.has-video：影片已可顯示（隱藏封面 img）；.show-title：段落名 h2 顯示期間。
// - .opening.is-visible：開場標語顯示期間（迎娶前 3.5s）。
// - .journey i：.passed／.current；.mast.solid：離開影片或減少動態時套用。
// - V15r4 轉場與效能：
//   1. 送客接迎娶維持淡出 500ms／淡入 700ms（softCurve）；其餘三段縮短為淡出 300ms／淡入 450ms（cos/sin^1.35 曲線），
//      下一段影片預先備好並停在第一格（隱藏封面、就緒於透明層），淡出一完即刻進入淡入不等待 play()，將幾乎全白（<=8%）壓在 0.12 秒內。
//   2. 段落名與四段進度於新畫面自奶白浮現後切換（短轉場 50ms、送客→迎娶 120ms），不在奶白空檔提早換。
//   3. 首屏渲染不阻塞：首繪後再依原順序載入下方四支腳本並待首屏封面就緒後才啟動首段影片；捲動僅讀 scrollY 不觸發強制排版。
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
  const FADE_MS = 160
  const DIP_LONG_OUT_MS = 500
  const DIP_LONG_IN_MS = 700
  const DIP_LONG_SYNC_MS = 120
  const DIP_SHORT_OUT_MS = 300
  const DIP_SHORT_IN_MS = 450
  const DIP_SHORT_SYNC_MS = 50
  const isLongDipPair = (fromId, toId) => fromId === 'bye' && toId === 'door'
  const useDip = () => true
  const useMobileMedia = innerWidth <= 960 || Boolean(navigator.connection && navigator.connection.saveData)
  const mediaSuffix = useMobileMedia ? '-m.mp4' : '.mp4'
  const tracks = [
    [.62, .61, .60, .58, .56, .55, .53, .515, .51, .505, .505],
    [.57, .50, .43, .44, .45, .46, .46, .46, .47, .48, .49],
    [.648, .63, .58, .516, .435, .35, .34, .46, .46, .43, .42],
    [.65, .64, .63, .60, .57, .54, .52, .51, .51, .51, .51]
  ]
  const titleSpan = [[3.9, 8.3], [0, 4.6], [0, 3.35], [0, 3.35]]
  const chapters = [...film.querySelectorAll('article')].map((el, i) => ({
    el, id: el.id, index: i, img: el.querySelector('img'),
    track: tracks[i] || tracks[0],
    panDurMs: (i < 2 ? 10 : 9.875) * 1000,
    panOffsetMs: (i === 3 ? 2.5 : 0) * 1000,
    video: null, anim: null, shown: false, starting: false,
    vis: '', z: '', op: -1, fading: false, titleOn: null
  }))
  if (!chapters.length) return

  let width = 0, height = 0, screenW = 0, screenH = 0, panMode = false, mastH = 72, mastFixed = true
  let roadBottom = 900, filmTop = 72, filmHeight = 700
  let active = 0, outgoing = -1, dipStage = '', dipWaiting = false, dipSynced = true, dipLong = false
  let dipOutMs = DIP_SHORT_OUT_MS, dipInMs = DIP_SHORT_IN_MS, dipSyncMs = DIP_SHORT_SYNC_MS
  let fadeMs = 0, laps = 0
  let held = false, inView = true, frame = 0, lastMs = 0, lastScrollMs = -1e4
  let openingOn = null, mastSolid = null, booted = false, firstReady = false

  const canRun = () => road.classList.contains('live') && !held && !document.hidden && inView
  const request = () => { if (!frame && road.classList.contains('live')) frame = requestAnimationFrame(tick) }
  const pauseAll = () => {
    for (const c of chapters) {
      if (c.video && !c.video.paused) c.video.pause()
      if (c.anim && c.anim.playState === 'running') c.anim.pause()
    }
  }

  function syncMast() {
    if (!mast) return
    const live = road.classList.contains('live')
    const solid = !live || (roadBottom - scrollY) <= mastH + 2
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
    const frames = scene.track.map((cx, k) => ({ transform: shiftAt(cx), offset: k / 10 }))
    const anim = v.animate(frames, { duration: scene.panDurMs, easing: 'linear', fill: 'forwards' })
    anim.pause()
    const t = scene.shown ? v.currentTime : 0
    anim.currentTime = Math.min(scene.panDurMs, t * 1000 + scene.panOffsetMs)
    scene.anim = anim
  }

  function syncPan(scene, shouldPlay) {
    const anim = scene.anim
    if (!panMode || !anim) return
    const v = scene.video
    const t = v && scene.shown ? v.currentTime : 0
    const wantMs = Math.min(scene.panDurMs, t * 1000 + scene.panOffsetMs)
    const live = shouldPlay && v && scene.shown && !v.paused && !v.ended && !v.seeking && v.readyState >= 2
    if (live) {
      if (anim.playState !== 'running') {
        anim.currentTime = wantMs
        anim.play()
      } else {
        const curMs = typeof anim.currentTime === 'number' ? anim.currentTime : 0
        if (Math.abs(curMs - wantMs) > 120) anim.currentTime = wantMs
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
      const pt = Math.min(10, (scene.panOffsetMs / scene.panDurMs) * 10)
      const j = Math.min(9, Math.floor(pt))
      const cx0 = scene.track[j] + (scene.track[j + 1] - scene.track[j]) * (pt - j)
      if (scene.img) scene.img.style.transform = shiftAt(cx0)
      if (scene.video) {
        scene.video.style.transform = ''
        buildPanAnim(scene)
      }
    }
  }

  function prepare(scene) {
    if (scene.video) {
      // 預先回捲上一輪播完的片段至第一格，避免轉場當格才觸發關鍵影格解碼
      if (scene.index !== active && scene.index !== outgoing && scene.video.paused && !scene.video.seeking && scene.video.currentTime > 0.05) {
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
      v.addEventListener(ev, request)
    }
    const anchor = scene.img ? (scene.img.closest('picture') || scene.img) : null
    if (anchor) anchor.after(v)
    else scene.el.prepend(v)
    applyBox(scene)
    v.src = 'media/' + scene.id + mediaSuffix
    return v
  }

  function canPreloadNext(scene) {
    const v = scene.video
    if (!scene.shown || !v || v.seeking || !Number.isFinite(v.duration) || v.duration <= 0) return false
    if (performance.now() - lastScrollMs < 180) return false
    const left = v.duration - v.currentTime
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
    const v = scene.video
    return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && !v.seeking && v.currentTime <= 0.05)
  }

  function showVideo(scene) {
    const v = scene.video
    if (scene.shown || !v || v.readyState < 2 || !v.videoWidth || v.seeking) return
    scene.shown = true
    v.style.opacity = '1'
    if (scene.img) scene.img.style.visibility = 'hidden'
    scene.el.classList.add('has-video')
    if (panMode && !scene.anim) buildPanAnim(scene)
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
      activeOp = dipWaiting ? 0 : (dipLong ? 1 - softCurve(fadeMs / dipOutMs) : dipOutShort(fadeMs / dipOutMs))
    } else if (dipStage === 'in') {
      activeOp = dipLong ? softCurve(fadeMs / dipInMs) : dipInShort(fadeMs / dipInMs)
    } else if (outgoing >= 0) {
      activeOp = softCurve(fadeMs / FADE_MS)
    }
    for (let i = 0; i < chapters.length; i++) {
      const c = chapters[i]
      const on = i === active, out = !dipStage && i === outgoing
      const vis = on || out ? 'visible' : 'hidden'
      const z = on ? (outgoing >= 0 ? '2' : '1') : out ? '1' : '0'
      const op = on ? activeOp : out ? 1 : 0
      const fading = (Boolean(dipStage) && on) || out || (outgoing >= 0 && on)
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
      scene.anim.currentTime = scene.panOffsetMs
    }
    if (scene.video && !scene.video.paused) scene.video.pause()
  }

  function finishFade() {
    if (outgoing < 0) return
    parkScene(chapters[outgoing])
    outgoing = -1
    fadeMs = 0
    paintLayers()
  }

  function startDipOut(nextIdx) {
    const cur = chapters[active], next = chapters[nextIdx], nv = prepare(next)
    if (nv.currentTime > 0.05 && !nv.seeking) { nv.currentTime = 0 }
    if (isFrameReady(next)) showVideo(next)
    if (!cur.video?.ended && (nv.seeking || nv.readyState < 3 || !nv.videoWidth)) return
    dipLong = isLongDipPair(cur.id, next.id)
    dipOutMs = dipLong ? DIP_LONG_OUT_MS : DIP_SHORT_OUT_MS
    dipInMs = dipLong ? DIP_LONG_IN_MS : DIP_SHORT_IN_MS
    dipSyncMs = dipLong ? DIP_LONG_SYNC_MS : DIP_SHORT_SYNC_MS
    dipStage = 'out'
    dipWaiting = false
    fadeMs = 0
    paintLayers()
    request()
  }

  // 下一段已停在第一格就緒時，淡出一完立刻進入淡入並同步觸發 play()，不在奶白底等 play()；沒備好才等
  function enterDipIn(nextIdx, carryMs = 0) {
    const next = chapters[nextIdx], nv = prepare(next)
    if (nv.currentTime > 0.05 && !nv.seeking) { nv.currentTime = 0; return false }
    if (!isFrameReady(next)) return false
    showVideo(next)
    parkScene(chapters[active])
    active = nextIdx
    dipStage = 'in'
    dipWaiting = false
    dipSynced = false
    fadeMs = Math.max(0, carryMs)
    if (active === 0) laps++
    if (next.anim) next.anim.currentTime = next.panOffsetMs
    if (canRun()) tryPlay(next)
    if (!dipSynced && fadeMs >= dipSyncMs) {
      dipSynced = true
      syncScene()
    }
    place(next, active, canRun())
    paintLayers()
    request()
    return true
  }

  function startFade(nextIdx) {
    const next = chapters[nextIdx], nv = prepare(next)
    if (nv.currentTime > 0.05 && !nv.seeking) { nv.currentTime = 0; return }
    if (!isFrameReady(next) || nv.readyState < 3) return
    showVideo(next)
    outgoing = active
    active = nextIdx
    fadeMs = 0
    if (active === 0) laps++
    if (next.anim) next.anim.currentTime = next.panOffsetMs
    syncScene()
    if (canRun()) tryPlay(next)
    place(next, active, canRun())
    paintLayers()
    request()
  }

  function tryPlay(scene) {
    const v = prepare(scene)
    if (!v.paused || v.ended || scene.starting) return
    scene.starting = true
    v.play().then(() => {
      scene.starting = false
      if (!canRun()) { v.pause(); return }
      showVideo(scene)
      request()
    }, () => {
      scene.starting = false
      if (canRun()) hold(true)
    })
  }

  function hold(on) {
    held = on
    setButton(on)
    lastMs = 0
    if (on) { pauseAll(); return }
    if (canRun()) {
      if (dipWaiting) enterDipIn((active + 1) % chapters.length, 0)
      else tryPlay(chapters[active])
      if (outgoing >= 0) tryPlay(chapters[outgoing])
      request()
    }
  }

  function tick(ms) {
    frame = 0
    const dt = lastMs ? Math.min(50, ms - lastMs) : 16
    lastMs = ms
    if (!road.classList.contains('live')) return
    const run = canRun(), cur = chapters[active], nextIdx = (active + 1) % chapters.length
    if (!firstReady && active === 0) return
    const v = prepare(cur)
    if (chapters.length > 1 && !dipStage && outgoing < 0 && canPreloadNext(cur)) {
      prepare(chapters[nextIdx])
    }
    // 預載好的下一段在透明隱藏層就先備妥第一格（隱藏其封面），確保淡出結束能零延遲切入
    if (chapters.length > 1 && cur.shown && !held) {
      const nxt = chapters[nextIdx]
      if (nxt.video && !nxt.shown && isFrameReady(nxt)) showVideo(nxt)
    }
    if (run) {
      if (!dipWaiting && v.paused && !v.ended && v.readyState >= 2) tryPlay(cur)
      if (!v.paused) showVideo(cur)
      if (dipStage === 'out') {
        if (dipWaiting) {
          enterDipIn(nextIdx, 0)
        } else if ((!v.paused && v.readyState >= 2 && !v.seeking) || v.ended) {
          fadeMs += dt
          if (fadeMs >= dipOutMs) {
            const over = Math.min(dt, fadeMs - dipOutMs)
            if (!enterDipIn(nextIdx, over)) {
              dipWaiting = true
              parkScene(cur)
            }
          }
        }
      } else if (dipStage === 'in') {
        if (cur.shown && v.readyState >= 2 && !v.seeking) {
          fadeMs += dt
          if (!dipSynced && fadeMs >= dipSyncMs) {
            dipSynced = true
            syncScene()
          }
          if (fadeMs >= dipInMs) {
            if (!dipSynced) { dipSynced = true; syncScene() }
            dipStage = ''
            fadeMs = 0
          }
        }
      } else if (outgoing >= 0) {
        const ov = chapters[outgoing].video
        if (ov && ov.paused && !ov.ended) ov.play().catch(() => {})
        if (cur.shown && v.readyState >= 2 && !v.seeking) {
          fadeMs += dt
          if (fadeMs >= FADE_MS) finishFade()
        }
      } else if (chapters.length > 1 && Number.isFinite(v.duration) && v.duration > 0) {
        const nextId = chapters[nextIdx].id
        if (useDip(cur.id, nextId)) {
          const needOut = isLongDipPair(cur.id, nextId) ? DIP_LONG_OUT_MS : DIP_SHORT_OUT_MS
          if (v.ended || v.duration - v.currentTime <= needOut / 1000) startDipOut(nextIdx)
        } else if (v.ended || v.duration - v.currentTime <= FADE_MS / 1000) {
          startFade(nextIdx)
        }
      }
    } else {
      pauseAll()
    }
    if (outgoing >= 0) place(chapters[outgoing], outgoing, run)
    place(chapters[active], active, run)
    paintLayers()
    if (run) request()
  }

  function cacheGeometry() {
    mastH = mast ? (mast.offsetHeight || 72) : 72
    mastFixed = Boolean(mast && getComputedStyle(mast).position === 'fixed')
    const sy = scrollY
    roadBottom = road.getBoundingClientRect().bottom + sy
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
    cacheGeometry()
    syncMast()
    checkView()
    if (!road.classList.contains('live')) return
    width = film.clientWidth || stage.clientWidth
    height = film.clientHeight || stage.clientHeight
    if (!width || !height) return
    screenW = Math.max(width, height * 16 / 9)
    screenH = screenW * 9 / 16
    panMode = (screenW - width) > 0.5
    for (const c of chapters) applyBox(c)
    const run = canRun()
    if (outgoing >= 0) place(chapters[outgoing], outgoing, run)
    place(chapters[active], active, run)
    paintLayers()
    request()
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
    if (!img || (img.complete && img.naturalWidth > 0)) {
      startFirstVideo()
      return
    }
    const done = () => startFirstVideo()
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
      outgoing = -1; dipStage = ''; dipWaiting = false; dipSynced = true; fadeMs = 0; openingOn = null; firstReady = false
      delete stage.dataset.scene
      stage.classList.remove('daylight')
      opening?.classList.remove('is-visible')
      dots.forEach(d => d.classList.remove('passed', 'current'))
      for (const c of chapters) {
        if (c.anim) { c.anim.cancel(); c.anim = null }
        c.video?.remove(); c.video = null; c.shown = false; c.starting = false
        c.vis = ''; c.z = ''; c.op = -1; c.fading = false; c.titleOn = null
        c.el.classList.remove('is-current', 'is-fading', 'has-video', 'show-title')
        c.el.removeAttribute('style'); c.img?.removeAttribute('style')
      }
      cacheGeometry()
      syncMast()
      return
    }
    setButton(held)
    syncScene()
    measure()
    scheduleFirstVideo()
  }

  if (toggle) toggle.addEventListener('click', () => hold(!held))
  document.addEventListener('visibilitychange', () => { lastMs = 0; canRun() ? request() : pauseAll() })
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(() => {
      if (!booted) return
      const was = inView
      checkView()
      if (inView !== was) lastMs = 0
      canRun() ? request() : pauseAll()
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
      lastMs = 0
      canRun() ? request() : pauseAll()
    }
  }, { passive: true })
  addEventListener('pageshow', () => { lastMs = 0; if (booted) measure() })
  window.__film = {
    get scene() { return chapters[active].id },
    get index() { return active },
    get laps() { return laps },
    get held() { return held },
    get fading() { return outgoing >= 0 || Boolean(dipStage) },
    get dipStage() { return dipStage },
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
    requestAnimationFrame(() => setTimeout(bootAfterPaint, 0))
    setTimeout(bootAfterPaint, 120)
  }
})()
