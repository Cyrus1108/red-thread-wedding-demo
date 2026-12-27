'use strict'

/* 紅線囍事 V13r4 — 服務勾選與方案對應（喜宴菜單版）
 * 保留契約：v12:services、v12:service-toggle 雙向事件、#services 錨點、原生 checkbox value、history.state 還原。
 * 已完全移除香檳塔畫布與繪製迴圈。
 */

const CANONICAL_ORDER = [
  '婚禮籌備',
  '婚禮預算',
  '喜酒安排',
  '專車接送',
  '造型與禮服',
  '當天統籌',
  '婚禮主持'
]

const FULL_TRIGGERS = new Set([
  '婚禮籌備',
  '婚禮預算',
  '喜酒安排',
  '專車接送',
  '造型與禮服'
])

const PLAN_LABELS = {
  host: '婚禮主持',
  coord: '統籌與主持',
  full: '全程籌備'
}

function matchWeddingPlan(items) {
  if (!items || items.length === 0) return null
  if (items.some(name => FULL_TRIGGERS.has(name))) return 'full'
  if (items.includes('當天統籌') && items.includes('婚禮主持')) return 'coord'
  if (items.length === 1 && items[0] === '婚禮主持') return 'host'
  // 僅選「當天統籌」時不推薦含主持方案，也不亮任何方案
  return null
}

function isDayOnly(items) {
  return Array.isArray(items) && items.length === 1 && items[0] === '當天統籌'
}

function mountServicesMenu() {
  const root = document.querySelector('#services')
  if (!root) return

  document.documentElement.classList.add('js')

  const inputs = [...root.querySelectorAll('.menu-input[type="checkbox"]')]
  const inputByName = new Map(inputs.map(el => [el.value, el]))
  const plansWrap = root.querySelector('#plans')
  const dayOnlyNote = root.querySelector('#plans-day-only')
  const dayOnlyLink = dayOnlyNote?.querySelector('.menu-day-link')
  const planCards = [...root.querySelectorAll('.menu-plan[data-plan]')]
  const live = root.querySelector('#services-live')
  const matchBar = root.querySelector('#menu-match-bar')
  const matchBarText = matchBar?.querySelector('.menu-match-text')

  const entryKey = 'ohiWeddingServicesV12'
  const page = location.pathname
  let restoring = false

  function selectedItems() {
    const checked = new Set(inputs.filter(el => el.checked).map(el => el.value))
    return CANONICAL_ORDER.filter(name => checked.has(name))
  }

  function saveEntry(items) {
    if (restoring) return
    try {
      history.replaceState({ ...history.state, [entryKey]: { page, items } }, '')
    } catch { /* Restricted history context */ }
  }

  function syncState(emitEvent) {
    const items = selectedItems()
    const matched = matchWeddingPlan(items)
    const dayOnly = isDayOnly(items)

    for (const input of inputs) {
      const row = input.closest('.menu-row')
      if (row) row.classList.toggle('is-checked', input.checked)
    }

    if (plansWrap) plansWrap.classList.toggle('has-match', matched !== null)
    if (dayOnlyNote) dayOnlyNote.hidden = !dayOnly

    for (const card of planCards) {
      const isMatch = card.dataset.plan === matched
      card.classList.toggle('is-recommended', isMatch)
      card.dataset.recommended = String(isMatch)
      const badge = card.querySelector('.menu-plan-badge')
      if (badge) badge.setAttribute('aria-hidden', String(!isMatch))
    }

    // Mobile quick indicator beneath the 7-item list so 390x844 sees the match without scrolling
    if (matchBar && matchBarText) {
      if (dayOnly) {
        matchBar.hidden = false
        matchBarText.textContent = '當天統籌可以單獨問，直接問檔期就好。'
        matchBar.setAttribute('href', '#ask')
      } else if (matched) {
        matchBar.hidden = false
        matchBarText.textContent = '適合你們：' + PLAN_LABELS[matched]
        matchBar.setAttribute('href', '#plan-' + matched)
      } else {
        matchBar.hidden = true
        matchBarText.textContent = ''
      }
    }

    if (live) {
      live.textContent = dayOnly
        ? '已選當天統籌。當天統籌可以單獨問，直接問檔期就好。'
        : matched
          ? '已選 ' + items.length + ' 項，適合你們的方案：' + PLAN_LABELS[matched] + '。'
          : ''
    }

    saveEntry(items)

    if (emitEvent) {
      document.dispatchEvent(new CustomEvent('v12:services', { detail: { items } }))
    }
  }

  for (const input of inputs) {
    input.addEventListener('change', () => syncState(true))
  }

  // Smooth jump from mobile match bar or desktop day-only link to target section
  function bindSmoothJump(link, block) {
    if (!link) return
    link.addEventListener('click', event => {
      const targetId = link.getAttribute('href')
      if (!targetId || !targetId.startsWith('#')) return
      const target = document.querySelector(targetId)
      if (!target) return
      event.preventDefault()
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      target.scrollIntoView({ block, behavior: reduce ? 'instant' : 'smooth' })
    })
  }
  bindSmoothJump(matchBar, 'center')
  bindSmoothJump(dayOnlyLink, 'start')

  // Two-way sync with inquiry.js (e.g. unified 「當天統籌」 button and reset)
  document.addEventListener('v12:service-toggle', event => {
    const detail = event?.detail
    if (!detail) return
    let changed = false
    if (detail.clearAll) {
      for (const input of inputs) {
        if (input.checked) { input.checked = false; changed = true }
      }
    } else if (typeof detail.name === 'string') {
      const input = inputByName.get(detail.name)
      if (input) {
        const next = typeof detail.checked === 'boolean' ? detail.checked : !input.checked
        if (input.checked !== next) {
          input.checked = next
          changed = true
        }
      }
    }
    if (changed) syncState(true)
  })

  // Restore checked items on back/forward navigation
  let saved = null
  try {
    if (performance.getEntriesByType?.('navigation')[0]?.type === 'back_forward') {
      saved = history.state?.[entryKey]
    }
  } catch { /* Fresh visit */ }

  if (saved && saved.page === page && Array.isArray(saved.items) &&
      saved.items.every(x => typeof x === 'string' && inputByName.has(x))) {
    restoring = true
    const set = new Set(saved.items)
    for (const input of inputs) input.checked = set.has(input.value)
    syncState(false)
    restoring = false
  } else {
    syncState(false)
  }

  if (selectedItems().length > 0) {
    queueMicrotask(() => {
      document.dispatchEvent(new CustomEvent('v12:services', {
        detail: { items: selectedItems() }
      }))
    })
  }

  // Read-only diagnostic helper for automated tests
  window.__v13Services = {
    get selected() { return selectedItems() },
    get matchedPlan() { return matchWeddingPlan(selectedItems()) },
    get dayOnly() { return isDayOnly(selectedItems()) }
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountServicesMenu, { once: true })
  } else {
    mountServicesMenu()
  }
}
