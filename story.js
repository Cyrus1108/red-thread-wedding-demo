'use strict'
;(() => {
  const switches = document.querySelectorAll('.scenes button')
  const panels = Array.from(switches, button => document.getElementById(button.getAttribute('aria-controls')))
  const titles = ['留一點時間，','慢一點走，']
  const tails = ['給那個不想放開的擁抱。','反正手是牽著的。']
  const heading = document.getElementById('vow-title')
  const stills = document.querySelector('.stills')
  const first = stills.querySelector('picture')
  const template = stills.querySelector('template')
  const second = template.content.querySelector('picture')
  const pictures = [first, second]
  const images = pictures.map(picture => picture.querySelector('img'))
  const status = document.getElementById('scene-status')
  const error = stills.querySelector('.scene-error')
  const retry = error.querySelector('button')
  const state = ['loading', 'idle']
  let active = 0, requested = 0, timer

  function renderImage() {
    const ready = state[active] === 'ready'
    stills.toggleAttribute('data-empty', !ready)
    pictures.forEach((picture, i) => picture.setAttribute('aria-hidden', String(!ready || i !== active)))
    error.hidden = state[active] !== 'failed' && state[active] !== 'retrying'
    retry.setAttribute('aria-disabled', String(state[active] === 'retrying'))
  }
  function switchScene() {
    if (active === requested) return
    // A slow switch can finish after Tab has reached an outgoing link or retry.
    const leaving = panels[active].contains(document.activeElement) || document.activeElement === retry
    active = requested
    switches.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === active))
      panels[i].setAttribute('aria-hidden', String(i !== active))
    })
    heading.replaceChildren(titles[active], document.createElement('br'), tails[active])
    renderImage()
    if (leaving) switches[active].focus()
    const note = state[active] === 'failed' ? '圖片沒有載入。' : ''
    status.textContent = '已切換至' + switches[active].textContent + '。' + note
  }
  function settled(i, ready) {
    const retried = state[i] === 'retrying'
    state[i] = ready ? 'ready' : 'failed'
    if (active !== i) {
      if (requested === i) {
        clearTimeout(timer)
        switchScene()
      }
      return
    }
    const restoreFocus = document.activeElement === retry
    renderImage()
    if (restoreFocus && ready) switches[i].focus()
    // Initial load and unused preloads are silent. A late success needs no second announcement.
    if (retried || (!ready && status.textContent)) {
      status.textContent = switches[i].textContent + (ready ? '圖片已載入。' : '圖片沒有載入。')
    }
  }
  function decode(i) {
    return images[i].decode().then(() => settled(i, true), () => settled(i, false))
  }
  // Preserve native lazy loading, including when the first request finished before this script.
  if (images[0].complete) settled(0, images[0].naturalWidth > 0)
  else {
    renderImage()
    images[0].onload = images[0].onerror = () => {
      images[0].onload = images[0].onerror = null
      settled(0, images[0].naturalWidth > 0)
    }
  }
  function prepare() {
    if (state[1] !== 'idle') return
    state[1] = 'loading'
    observer?.disconnect()
    template.replaceWith(second)
    return decode(1)
  }
  // Wait for the scroll toward the notes, or an earlier pointer/keyboard visit.
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) prepare()
  }) : null
  observer?.observe(document.querySelector('.vow'))
  const controls = document.querySelector('.scenes')
  for (const event of ['pointerenter','focusin','pointerdown']) {
    controls.addEventListener(event, prepare, {once:true})
  }
  switches.forEach((button,i) => button.addEventListener('click', () => {
    if (requested === i) return
    requested = i
    clearTimeout(timer)
    if (active === i) return
    if (i === 1) prepare()
    if (state[i] === 'loading' || state[i] === 'retrying') timer = setTimeout(switchScene, 1200)
    else switchScene()
  }))
  retry.addEventListener('click', () => {
    if (state[active] !== 'failed') return
    state[active] = 'retrying'
    renderImage()
    images[active].loading = 'eager'
    images[active].src = images[active].src
    decode(active)
  })
  const links = document.querySelectorAll('[data-service]')
  links.forEach(link => link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    document.dispatchEvent(new CustomEvent('v12:service-toggle',{detail:{name:link.dataset.service,checked:true}}))
  }))
  document.addEventListener('v12:services', ({ detail }) => {
    links.forEach(link => {
      link.textContent = (detail.items.includes(link.dataset.service) ? '已選' : '選擇') + link.dataset.service
    })
  })
  controls.setAttribute('data-ready', '')
})()
