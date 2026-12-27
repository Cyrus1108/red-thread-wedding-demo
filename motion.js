/* 進場：標題、清單、方案、問答第一次進畫面時輕輕浮上來，只做一次。
 * 問檔期整段不動。沒有 JS、減少動態、列印時，內容本來就在那裡。
 * 進場和紅線踩同一個拍子，每秒 24 次一起更新，跟影片一樣（white.js 也用 window.beat）。
 * 交給瀏覽器自己跑的話，每一格都要多交一次畫面，第一次往下滑時會把顯示卡塞滿，紅線和捲動跟著頓。
 * 桌機在首屏閒著時先替每一塊備好一層；手機不先備，層多了滑動會掉格。
 */
(() => {
  'use strict'
  const root = document.documentElement
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const waiting = new Set()              // 還沒進場，先透明
  const running = new Map()              // 正在進場：什麼時候開始、還差幾 px
  const done = new Set()                 // 到定位了，等手停下來再收掉那一層
  const RISE = 450, FAR = 10
  const layered = matchMedia('(min-width: 961px)').matches
  window.beat = now => Math.floor(now / 42)
  const clean = el => { for (const name of ['opacity', 'transform', 'willChange']) el.style[name] = '' }
  const drop = () => {
    for (const el of [...waiting, ...running.keys(), ...done]) clean(el)
    waiting.clear(); running.clear(); done.clear(); seen?.disconnect()
  }
  const skip = el => { clean(el); waiting.delete(el); seen.unobserve(el) }
  // 紅線量位置時，要知道元素還差幾 px 才到定位。
  window.riseOffset = el => {
    for (let node = running.size ? el : null; node && node !== document.body; node = node.parentElement) {
      if (running.has(node)) return running.get(node).off
    }
    return 0
  }
  let frame = 0, last = -1, calm = 0
  function step(now) {
    frame = running.size ? requestAnimationFrame(step) : 0
    if (beat(now) === last) return
    last = beat(now)
    for (const [el, rise] of running) {
      const t = Math.min(1, Math.max(0, (now - rise.from) / RISE)), k = 1 - (1 - t) ** 3
      rise.off = FAR * (1 - k)
      if (t < 1) { el.style.opacity = k.toFixed(3); el.style.transform = `translateY(${rise.off.toFixed(2)}px)` } else {
        el.style.opacity = '1'; el.style.transform = 'none'
        running.delete(el); done.add(el); settle()
      }
    }
  }
  function settle() {
    clearTimeout(calm)
    calm = setTimeout(() => { for (const el of done) clean(el); done.clear() }, 400)
  }

  let seen = null
  if (!still.matches && 'IntersectionObserver' in window) {
    seen = new IntersectionObserver(entries => {
      let order = 0
      for (const { target, isIntersecting, boundingClientRect: q } of entries) {
        if (!waiting.has(target) || !isIntersecting) continue
        // 一次跳很遠、已經在畫面上半或已經捲過去的，直接給看。
        if (q.top < innerHeight * .45) { skip(target); continue }
        waiting.delete(target); seen.unobserve(target)
        if (!layered) target.style.willChange = 'opacity, transform'
        target.style.transform = `translateY(${FAR}px)`
        running.set(target, { from: performance.now() + Math.min(order++, 6) * 50, off: FAR })
        if (!frame) frame = requestAnimationFrame(step)
      }
    }, { rootMargin: '99999px 0px -5% 0px' })
    const parts = '.menu-head h2, .menu-head p, .menu-item, .menu-plan, .menu-plans-note, #faq h2, #faq details'
    for (const el of document.querySelectorAll(parts)) {
      if (el.getBoundingClientRect().top < innerHeight) continue
      el.style.opacity = '0'; waiting.add(el); seen.observe(el)
      if (layered) el.style.willChange = 'opacity, transform'
    }
    addEventListener('scroll', () => { if (done.size) settle() }, { passive: true })
    addEventListener('beforeprint', drop)
    still.addEventListener('change', drop)
    // 用鍵盤走到的那一塊，不等動畫。
    addEventListener('focusin', event => { for (const el of [...waiting]) if (el.contains(event.target)) skip(el) })
  }

  // 頁內連結：順順地捲過去，目的地的內容一到就看得到。問檔期裡面的連結維持原樣。
  let after = 0
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href^="#"]')
    if (!link || event.defaultPrevented || link.closest('#ask') || link.dataset.question || link.hash === '#message') return
    const goal = link.hash.length > 1 && document.querySelector(link.hash)
    if (!goal || still.matches) return
    // 目的地和一路上經過的都先放好；還在後面的照常等它進場。
    for (const el of [...waiting]) {
      if (goal.contains(el) || el.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING) skip(el)
    }
    root.style.scrollBehavior = 'smooth'
    clearTimeout(after)
    after = setTimeout(() => { root.style.scrollBehavior = '' }, 1600)
  })
  addEventListener('scrollend', () => { clearTimeout(after); root.style.scrollBehavior = '' })
})()
