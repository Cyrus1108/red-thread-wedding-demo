'use strict'

const DAY_SERVICE = '當天統籌'
const DAY_ONLY_LINE = '只要當天統籌可以嗎？'
const CLOSING_LINE = '再麻煩你了，謝謝！'
const CANONICAL_SERVICES = [
  '婚禮籌備',
  '婚禮預算',
  '喜酒安排',
  '專車接送',
  '造型與禮服',
  '當天統籌',
  '婚禮主持'
]

function pad2(n) {
  return String(n).padStart(2, '0')
}

function getTodayParts(now = new Date()) {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate()
  }
}

function monthKey(year, month) {
  return year + '-' + pad2(month)
}

function dateKey(year, month, day) {
  return year + '-' + pad2(month) + '-' + pad2(day)
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate()
}

function firstWeekday(year, month) {
  return new Date(year, month - 1, 1).getDay()
}

function buildMonthWindow(today, count = 18) {
  const list = []
  let y = today.year
  let m = today.month
  for (let i = 0; i < count; i++) {
    list.push({ year: y, month: m, key: monthKey(y, m) })
    m++
    if (m > 12) { m = 1; y++ }
  }
  return list
}

function validateWhen(mode, value, today) {
  if (!value) return { ok: true, reason: null }
  const todayMonth = monthKey(today.year, today.month)
  const todayDate = dateKey(today.year, today.month, today.day)

  if (mode === 'month') {
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) return { ok: false, reason: 'format' }
    if (value < todayMonth) return { ok: false, reason: 'past' }
    return { ok: true, reason: null }
  }

  if (mode === 'date') {
    if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false, reason: 'format' }
    const d = new Date(value + 'T00:00:00Z')
    if (!Number.isFinite(d.getTime()) || !d.toISOString().startsWith(value)) {
      return { ok: false, reason: 'format' }
    }
    if (value < todayDate) return { ok: false, reason: 'past' }
    return { ok: true, reason: null }
  }

  return { ok: true, reason: null }
}

function formatDateLine(mode, when) {
  if (mode === 'open') return '日子還在挑，想先了解一下。'
  if (!when) return ''
  const [year, month, day] = when.split('-')
  const ym = year + ' 年 ' + Number(month) + ' 月'
  return day
    ? '我們的日子是 ' + ym + ' ' + Number(day) + ' 日。'
    : '大概在 ' + ym + '，日子還沒定。'
}

function formatCityLine(undecided, city) {
  if (undecided) return '地點還沒決定。'
  if (city) return '會在' + city + '辦。'
  return ''
}

function composeLines(greeting, { mode, when, city, undecided, services, extras }) {
  const entries = [{ key: 'greeting', text: greeting }]

  const dateLine = formatDateLine(mode, when)
  if (dateLine) entries.push({ key: 'date', text: dateLine })

  const cityLine = formatCityLine(undecided, city)
  if (cityLine) entries.push({ key: 'city', text: cityLine })

  if (services && services.length > 0) {
    if (services.length === 1 && services[0] === DAY_SERVICE) {
      entries.push({ key: 'services', text: DAY_ONLY_LINE })
    } else {
      entries.push({
        key: 'services',
        text: '想交給你們的有：' + services.join('、') + '。'
      })
    }
  }

  for (const line of extras) {
    if (line === DAY_ONLY_LINE) continue
    entries.push({ key: 'extra:' + line, text: line })
  }

  if (entries.length > 1) {
    entries.push({ key: 'closing', text: CLOSING_LINE })
  }

  return entries
}

function insertBeforeClosing(text, newLines) {
  const block = newLines.filter(Boolean).join('\n')
  if (!block) return text
  const idx = text.lastIndexOf(CLOSING_LINE)
  if (idx >= 0) {
    const before = text.slice(0, idx).replace(/\n+$/, '')
    const after = text.slice(idx)
    return (before ? before + '\n' : '') + block + '\n' + after
  }
  return text + (text && !text.endsWith('\n') ? '\n' : '') + block
}

function draftState(greeting) {
  let autoEntries = [{ key: 'greeting', text: greeting }]
  let auto = greeting
  let value = greeting
  let edited = false
  let stale = false
  let previous = null
  let wasStale = false

  return {
    choose(selection) {
      const prevEntries = autoEntries
      const nextEntries = composeLines(greeting, selection)
      const next = nextEntries.map(e => e.text).join('\n')
      if (next !== auto) {
        if (edited) stale = true
        if (previous !== null) wasStale = true
      }
      autoEntries = nextEntries
      auto = next
      if (!edited) value = auto
      return { prevEntries, nextEntries, changed: !edited && next !== prevEntries.map(e => e.text).join('\n') }
    },
    edit(text) {
      value = text
      edited = true
      stale = false
      previous = null
    },
    mergeChoices(nextText) {
      previous = value
      wasStale = stale
      value = nextText
      edited = true
      stale = false
    },
    append(line) {
      previous = value
      wasStale = stale
      value = insertBeforeClosing(value, [line])
    },
    regenerate() {
      previous = value
      wasStale = true
      value = auto
      edited = false
      stale = false
    },
    undo() {
      if (previous === null) return
      value = previous
      previous = null
      edited = true
      stale = wasStale
    },
    reset() {
      previous = null
      edited = false
      stale = false
    },
    restore(saved) {
      value = saved.value
      edited = saved.edited
      stale = saved.stale
      previous = saved.previous ?? null
      wasStale = !!saved.wasStale
    },
    read() {
      return { value, edited, stale, previous, wasStale, autoEntries }
    }
  }
}

async function copyText(text, clipboard) {
  try {
    if (!clipboard || typeof clipboard.writeText !== 'function') return false
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function mountInquiry() {
  const root = document.querySelector('#ask')
  if (!root) return

  document.documentElement.classList.add('js')

  const el = selector => document.querySelector(selector)
  const hook = key => document.querySelector('[data-test="' + key + '"]')
  const buttons = group => [...root.querySelectorAll(group + ' button')]

  const dates = buttons('.dates')
  const cities = buttons('.cities')
  const questions = [...buttons('#extras'), ...buttons('.range')]
  const askDayBtn = el('#ask-day')
  const extraQuestions = questions.filter(b => b !== askDayBtn)

  const selectedServicesList = el('#selected-services-list')
  const draftToast = el('#draft-toast')

  const picker = el('#picker')
  const monthPicker = el('#month-picker')
  const dayPicker = el('#day-picker')
  const calPrev = el('#cal-prev')
  const calMonthBtn = el('#cal-month-btn')
  const calNext = el('#cal-next')
  const calGrid = el('#cal-grid')
  const pickerSummary = el('#picker-summary')
  const clearBtn = el('#clear')
  const errorEl = el('#error')

  const other = el('#other')
  const placeLabel = el('#place')

  const message = el('#message')
  const arrival = el('#arrival')
  const context = el('#context')
  const back = el('#return-faq')
  const append = el('#append')
  const draftBox = el('#draft-box')
  const draftMirror = el('#draft-mirror')
  const draft = hook('draft')
  const copy = hook('copy')
  const status = hook('copy-status')
  const editWrap = el('#editing')
  const editNote = el('#edit-note')
  const addPendingBtn = el('#add-pending')
  const regen = hook('regenerate')
  const undo = el('#undo')
  const reset = el('#reset')
  const revise = el('#revise')
  const skip = el('#skip')

  const faqLinks = [...document.querySelectorAll('#faq details > a')]
  const sourceLink = id => faqLinks.find(a => a.parentElement.id === id)
  const extraLabelByLine = new Map(extraQuestions.map(b => [b.dataset.line, b.textContent.trim()]))

  const defaultCopyLabel = copy.textContent
  const state = draftState(draft.defaultValue)

  const today = getTodayParts()
  const todayDateStr = dateKey(today.year, today.month, today.day)
  const monthWindow = buildMonthWindow(today, 18)
  const monthKeys = monthWindow.map(m => m.key)

  const extras = new Set()
  let services = []
  let mode = null
  let selectedMonth = '' // 'YYYY-MM'
  let selectedDate = ''  // 'YYYY-MM-DD'
  let viewingMonth = ''  // 'YYYY-MM'
  let monthGridOpen = true
  let pick = null
  let origin = null
  let offer = false
  let version = 0
  let restoring = false
  let animTimer = null

  // Snapshot of selection when user manually edited draft (or last applied 「只加這一項」)
  let editedSnapshot = null
  let previousSnapshot = null

  // Mobile toast visibility tracking
  let messageInView = false
  let askInView = false

  other.value = ''

  const entryKey = 'ohiWeddingInquiryV12'
  const page = location.pathname

  function reduceMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  }

  // Local, unconnected preview. No form action, external URL, or real contact field.
  const purpose = el('#purpose'), reply = el('#reply'), result = el('#form-result')
  const sample = () => ({ LINE: '@demo-only', Email: 'demo@example.invalid' })[reply.value]
  function clearPreview() {
    result.replaceChildren()
    el('#example-contact').textContent = sample() ? '聯絡範例　' + sample() : ''
  }
  for (const field of [purpose, reply]) field.addEventListener('change', () => {
    clearPreview()
    reset.hidden = !hasChanges()
  })
  el('#check-form').addEventListener('click', () => {
    clearPreview()
    if (!purpose.reportValidity() || !reply.reportValidity()) return
    const choice = selector => el(selector + ' [aria-pressed="true"]')?.textContent.trim() || '尚未確定'
    const fields = [
      ['詢問主題',purpose.value], ['回覆方式',reply.value + ' · ' + sample()],
      ['服務',services.join('、') || '尚未確定'], ['婚期',currentRawWhen() || '尚未確定'],
      ['地點',currentCityName() || '尚未確定'], ['人數',choice('#guest')], ['預算',choice('#budget')],
      ['補充問題',buttons('#extras').filter(b=>b!==askDayBtn && extras.has(b.dataset.line)).map(b=>b.textContent).join('、') || '無'],
      ['詢問草稿',draft.value.trim() || '未填']
    ]
    const lead = document.createElement('strong')
    lead.textContent = '僅供核對，未送出、未預約。'
    result.append(lead)
    if (state.read().edited) result.append(' 手寫草稿已保留，請確認與選項一致。')
    const list = document.createElement('dl')
    for (const [name,value] of fields) {
      const term = document.createElement('dt'), line = document.createElement('dd')
      term.textContent = name
      line.textContent = value
      list.append(term,line)
    }
    result.append(list)
    result.scrollIntoView({ block: 'nearest' })
  })

  function currentRawWhen() {
    const rawWhen = mode === 'date' ? selectedDate : mode === 'month' ? selectedMonth : ''
    const check = validateWhen(mode, rawWhen, today)
    return check.ok ? rawWhen : ''
  }

  function currentCityName() {
    return pick === 'other' ? other.value.trim() : (pick === 'undecided' ? '' : (pick || ''))
  }

  function captureSnapshot() {
    const rawWhen = currentRawWhen()
    const cityName = currentCityName()
    return {
      dateLine: formatDateLine(mode, rawWhen),
      dateLabel: mode === 'open' ? '日期（還在挑）' : rawWhen ? '日期' : '',
      cityLine: formatCityLine(pick === 'undecided', cityName),
      cityLabel: pick === 'undecided' ? '地點還沒決定' : cityName || '',
      services: [...services],
      extras: [...extras]
    }
  }

  function cloneSnapshot(snap) {
    if (!snap) return null
    return {
      dateLine: snap.dateLine || '',
      dateLabel: snap.dateLabel || '',
      cityLine: snap.cityLine || '',
      cityLabel: snap.cityLabel || '',
      services: Array.isArray(snap.services) ? [...snap.services] : [],
      extras: Array.isArray(snap.extras) ? [...snap.extras] : []
    }
  }

  // Only replace complete, unique lines the visitor has left intact.
  // If a prior choice was edited in place, never guess which words to remove.
  function planMerge(value, servicesOnly = false) {
    if (!editedSnapshot) return null
    const current = servicesOnly ? { ...editedSnapshot, services } : captureSnapshot()
    const lines = value.split('\n')
    const toAdd = []
    const fields = snap => {
      const map = new Map([['date', snap.dateLine], ['city', snap.cityLine]])
      const svc = composeLines('', { services: snap.services, extras: [] }).find(item => item.key === 'services')
      map.set('services', svc?.text || '')
      for (const line of snap.extras) {
        const option = extraQuestions.find(button => button.dataset.line === line)
        map.set(option?.closest('.range')?.id || 'extra:' + line, line)
      }
      return map
    }
    const old = fields(editedSnapshot), next = fields(current)
    let replace = false
    for (const [key,prior] of old) {
      if (!prior || prior === next.get(key)) continue
      replace = true
      const index = lines.indexOf(prior)
      if (index < 0 || index !== lines.lastIndexOf(prior)) return null
      const revised = next.get(key)
      if (!revised || lines.includes(revised)) lines.splice(index, 1)
      else lines[index] = revised
    }
    for (const [key,line] of next) {
      if (line && !old.get(key) && !lines.includes(line)) toAdd.push(line)
    }
    const kept = lines.join('\n')
    return { replace, value: toAdd.length ? insertBeforeClosing(kept, toAdd) : kept }
  }

  function computePendingDiff(currentDraft) {
    if (!editedSnapshot) return { addedLabels: [], addedLines: [], removedLabels: [] }
    const cur = captureSnapshot()
    const addedLabels = []
    const addedLines = []
    const removedLabels = []

    // Date diff
    if (cur.dateLine !== editedSnapshot.dateLine) {
      if (cur.dateLine) {
        addedLabels.push('日期')
        addedLines.push(cur.dateLine)
      } else if (editedSnapshot.dateLine) {
        removedLabels.push('日期')
      }
    }

    // City diff
    if (cur.cityLine !== editedSnapshot.cityLine) {
      if (cur.cityLine) {
        addedLabels.push(cur.cityLabel || '地點')
        addedLines.push(cur.cityLine)
      } else if (editedSnapshot.cityLine) {
        removedLabels.push(editedSnapshot.cityLabel || '地點')
      }
    }

    // Services diff (canonical order)
    const prevSvcSet = new Set(editedSnapshot.services)
    const curSvcSet = new Set(cur.services)
    const addedServices = cur.services.filter(s => !prevSvcSet.has(s))
    const removedServices = editedSnapshot.services.filter(s => !curSvcSet.has(s))

    if (addedServices.length > 0) {
      addedLabels.push(...addedServices)
      const hasExistingServiceText =
        currentDraft.includes(DAY_ONLY_LINE) ||
        currentDraft.includes('想交給你們的有：') ||
        currentDraft.includes('另外也想加上：')

      if (hasExistingServiceText) {
        addedLines.push('另外也想加上：' + addedServices.join('、') + '。')
      } else if (addedServices.length === 1 && addedServices[0] === DAY_SERVICE && cur.services.length === 1) {
        addedLines.push(DAY_ONLY_LINE)
      } else {
        addedLines.push('想交給你們的有：' + addedServices.join('、') + '。')
      }
    }
    if (removedServices.length > 0) {
      removedLabels.push(...removedServices)
    }

    // Extras diff
    const prevExtraSet = new Set(editedSnapshot.extras)
    const curExtraSet = new Set(cur.extras)
    for (const line of cur.extras) {
      if (!prevExtraSet.has(line)) {
        addedLabels.push(extraLabelByLine.get(line) || line)
        addedLines.push(line)
      }
    }
    for (const line of editedSnapshot.extras) {
      if (!curExtraSet.has(line)) {
        removedLabels.push(extraLabelByLine.get(line) || line)
      }
    }

    return { addedLabels, addedLines, removedLabels }
  }

  function renderSelectedServices() {
    if (!selectedServicesList) return
    if (services.length === 0) {
      selectedServicesList.hidden = true
      selectedServicesList.textContent = ''
      return
    }
    selectedServicesList.hidden = false
    selectedServicesList.textContent = ''
    const label = document.createElement('span')
    label.className = 'ask-services-label'
    label.textContent = '已選服務'
    selectedServicesList.appendChild(label)

    for (const name of services) {
      const tag = document.createElement('span')
      tag.className = 'ask-service-tag'
      tag.textContent = name
      selectedServicesList.appendChild(tag)
    }
  }

  function hideToast() {
    if (!draftToast) return
    draftToast.hidden = true
    draftToast.textContent = ''
  }

  function showToast(text) {
    if (!draftToast || !text) return
    if (window.innerWidth >= 900 || messageInView || !askInView) {
      hideToast()
      return
    }
    draftToast.textContent = ''
    const msgSpan = document.createElement('span')
    msgSpan.className = 'draft-toast-text'
    msgSpan.textContent = text
    const goSpan = document.createElement('span')
    goSpan.className = 'draft-toast-go'
    goSpan.textContent = '看喜帖'
    draftToast.appendChild(msgSpan)
    draftToast.appendChild(goSpan)
    draftToast.hidden = false
  }

  function stopLineAnimation() {
    if (animTimer !== null) {
      clearTimeout(animTimer)
      animTimer = null
    }
    draftBox.classList.remove('is-animating')
    draftMirror.textContent = ''
    delete draftMirror.dataset.animatedLines
  }

  function animateChangedLines(prevEntries, nextEntries) {
    stopLineAnimation()
    if (!nextEntries || !nextEntries.length) return []

    const prevMap = new Map()
    for (const entry of prevEntries || []) prevMap.set(entry.key, entry.text)

    const changedTexts = []
    const frag = document.createDocumentFragment()

    for (const entry of nextEntries) {
      const span = document.createElement('span')
      const isChanged = !prevMap.has(entry.key) || prevMap.get(entry.key) !== entry.text
      span.className = isChanged ? 'draft-line draft-line-changed' : 'draft-line'
      span.textContent = entry.text
      if (isChanged && entry.key !== 'closing') changedTexts.push(entry.text)
      frag.appendChild(span)
    }

    if (changedTexts.length === 0) return []

    draftMirror.dataset.animatedLines = changedTexts.join('|')

    if (reduceMotion()) return changedTexts

    draftMirror.textContent = ''
    draftMirror.appendChild(frag)
    draftMirror.scrollTop = draft.scrollTop
    draftBox.classList.add('is-animating')

    animTimer = setTimeout(() => {
      stopLineAnimation()
    }, 240)

    return changedTexts
  }

  function saveEntry() {
    if (restoring) return
    try {
      const { autoEntries, ...serializable } = state.read()
      history.replaceState({
        ...history.state,
        [entryKey]: {
          page,
          mode,
          selectedMonth,
          selectedDate,
          viewingMonth,
          monthGridOpen,
          pick,
          other: other.value,
          extras: [...extras],
          services: [...services],
          editedSnapshot: cloneSnapshot(editedSnapshot),
          ...serializable
        }
      }, '')
    } catch {
      /* History support and entry size limits vary; live editing still works. */
    }
  }

  function restoreEntry(saved) {
    if (!saved || saved.page !== page ||
        ![null, 'date', 'month', 'open'].includes(saved.mode) ||
        !(saved.pick === null || cities.some(b => b.value === saved.pick)) ||
        !['selectedMonth', 'selectedDate', 'other', 'value'].every(k => typeof saved[k] === 'string') ||
        (saved.previous != null && typeof saved.previous !== 'string') ||
        typeof saved.edited !== 'boolean' || typeof saved.stale !== 'boolean' ||
        !Array.isArray(saved.extras) ||
        !saved.extras.every(x => questions.some(b => b.dataset.line === x)) ||
        (saved.services != null && (!Array.isArray(saved.services) || !saved.services.every(x => typeof x === 'string')))) {
      return false
    }

    restoring = true
    mode = saved.mode
    selectedMonth = saved.selectedMonth
    selectedDate = saved.selectedDate
    viewingMonth = typeof saved.viewingMonth === 'string' ? saved.viewingMonth : selectedMonth
    monthGridOpen = typeof saved.monthGridOpen === 'boolean' ? saved.monthGridOpen : !(mode === 'date' && viewingMonth)
    pick = saved.pick
    other.value = saved.other
    extras.clear()
    saved.extras.forEach(x => { if (x !== DAY_ONLY_LINE) extras.add(x) })
    services = Array.isArray(saved.services) ? [...saved.services] : []
    editedSnapshot = saved.editedSnapshot ? cloneSnapshot(saved.editedSnapshot) : (saved.edited ? captureSnapshot() : null)

    state.reset()
    update(false)
    state.restore(saved)
    render(false)
    restoring = false
    return true
  }

  function resize() {
    draft.style.height = 'auto'
    draft.style.height = (draft.scrollHeight + draft.offsetHeight - draft.clientHeight) + 'px'
  }

  function clearFeedback() {
    copy.textContent = defaultCopyLabel
    copy.classList.remove('copied')
    status.textContent = ''
  }

  function hasChanges() {
    const { edited, previous } = state.read()
    return !!(purpose.value || reply.value || edited || previous !== null || mode || selectedMonth || selectedDate || pick || other.value || extras.size || services.length)
  }

  function containsQuestion(value, line) {
    const compact = text => text.replace(/[\s？?。！!，,]/g, '')
    return compact(value).includes(compact(line))
  }

  function describeDraft() {
    const { value, edited } = state.read()
    const option = origin && document.getElementById(origin.dataset.question)
    const isDayQuestion = option === askDayBtn
    const line = option?.dataset.line
    const present = line && (containsQuestion(value, line) || (isDayQuestion && value.includes(DAY_SERVICE)))

    back.hidden = !origin
    if (origin) {
      back.hash = origin.parentElement.id
      const sum = origin.parentElement.querySelector('summary')?.textContent || ''
      back.setAttribute('aria-label', '回到剛才的問答：' + sum)
    }

    context.hidden = !origin
    const subject = option?.textContent || '婚期未定'
    const info = !line
      ? '不必先選日期。'
      : present
        ? '草稿裡已有這一題。'
        : edited
          ? '這一題還沒加入。'
          : '這一題未加入草稿。'
    const description = origin ? subject + ' · ' + info : ''
    if (context.textContent !== description) context.textContent = description

    append.hidden = !(offer && line && !present && edited)
    if (!append.hidden) append.textContent = isDayQuestion ? '＋ 加入當天統籌' : '＋ 只加這句：' + line
  }

  // ==================== CUSTOM MONTH GRID ====================
  function buildMonthPicker() {
    monthPicker.textContent = ''
    const byYear = new Map()
    for (const item of monthWindow) {
      if (!byYear.has(item.year)) byYear.set(item.year, [])
      byYear.get(item.year).push(item)
    }

    for (const [year, items] of byYear) {
      const group = document.createElement('div')
      group.className = 'month-group'

      const heading = document.createElement('p')
      heading.className = 'month-year'
      heading.textContent = year + ' 年'
      group.appendChild(heading)

      const grid = document.createElement('div')
      grid.className = 'month-grid'
      grid.setAttribute('role', 'group')
      grid.setAttribute('aria-label', year + ' 年月份')

      for (const item of items) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'month-cell'
        btn.dataset.month = item.key
        btn.textContent = item.month + '月'
        btn.setAttribute('aria-label', year + ' 年 ' + item.month + ' 月')
        btn.setAttribute('aria-pressed', 'false')
        btn.tabIndex = -1
        btn.addEventListener('click', () => onPickMonth(item.key))
        grid.appendChild(btn)
      }

      group.appendChild(grid)
      monthPicker.appendChild(group)
    }
  }

  function monthButtons() {
    return [...monthPicker.querySelectorAll('.month-cell')]
  }

  function syncMonthPickerState() {
    const btns = monthButtons()
    const activeKey = (selectedMonth && monthKeys.includes(selectedMonth)) ? selectedMonth : monthKeys[0]
    for (const btn of btns) {
      const isSelected = btn.dataset.month === selectedMonth
      btn.setAttribute('aria-pressed', String(isSelected))
      btn.tabIndex = btn.dataset.month === activeKey ? 0 : -1
    }
  }

  function focusMonthButton(btn) {
    if (!btn) return
    for (const b of monthButtons()) b.tabIndex = b === btn ? 0 : -1
    btn.focus({ preventScroll: true })
  }

  function findVerticalNeighbor(buttonsList, current, dir) {
    const curRect = current.getBoundingClientRect()
    const curCx = curRect.left + curRect.width / 2
    const candidates = buttonsList
      .map(b => ({ b, r: b.getBoundingClientRect() }))
      .filter(({ r }) => dir > 0 ? r.top > curRect.bottom - 2 : r.bottom < curRect.top + 2)
    if (!candidates.length) return null

    const rowY = dir > 0
      ? Math.min(...candidates.map(c => c.r.top))
      : Math.max(...candidates.map(c => c.r.top))
    const sameRow = candidates.filter(c => Math.abs(c.r.top - rowY) < 10)
    sameRow.sort((a, b) =>
      Math.abs((a.r.left + a.r.width / 2) - curCx) - Math.abs((b.r.left + b.r.width / 2) - curCx)
    )
    return sameRow[0]?.b || null
  }

  monthPicker.addEventListener('keydown', event => {
    const target = event.target.closest('.month-cell')
    if (!target) return
    const btns = monthButtons()
    const idx = btns.indexOf(target)
    if (idx < 0) return

    let next = null
    if (event.key === 'ArrowRight') next = btns[Math.min(btns.length - 1, idx + 1)]
    else if (event.key === 'ArrowLeft') next = btns[Math.max(0, idx - 1)]
    else if (event.key === 'ArrowDown') next = findVerticalNeighbor(btns, target, 1)
    else if (event.key === 'ArrowUp') next = findVerticalNeighbor(btns, target, -1)
    else if (event.key === 'Home') next = btns[0]
    else if (event.key === 'End') next = btns[btns.length - 1]
    else return

    event.preventDefault()
    if (next) focusMonthButton(next)
  })

  // ==================== CUSTOM DAY CALENDAR ====================
  function renderDayCalendar(ym, focusDayKey = null) {
    const [yStr, mStr] = ym.split('-')
    const year = Number(yStr)
    const month = Number(mStr)
    const idx = monthKeys.indexOf(ym)

    calMonthBtn.textContent = year + ' 年 ' + month + ' 月'
    calPrev.disabled = idx <= 0
    calNext.disabled = idx < 0 || idx >= monthKeys.length - 1

    calGrid.textContent = ''
    const total = daysInMonth(year, month)
    const lead = firstWeekday(year, month)

    for (let i = 0; i < lead; i++) {
      const pad = document.createElement('span')
      pad.className = 'cal-pad'
      pad.setAttribute('aria-hidden', 'true')
      calGrid.appendChild(pad)
    }

    const enabledButtons = []
    let targetBtn = null

    for (let d = 1; d <= total; d++) {
      const key = dateKey(year, month, d)
      const isPast = key < todayDateStr
      const isSelected = key === selectedDate
      const isToday = key === todayDateStr

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'cal-day'
      btn.dataset.date = key
      btn.textContent = String(d)
      btn.setAttribute('aria-label', year + ' 年 ' + month + ' 月 ' + d + ' 日')
      btn.setAttribute('aria-pressed', String(isSelected))
      btn.tabIndex = -1

      if (isToday) btn.classList.add('is-today')
      if (isPast) {
        btn.disabled = true
        btn.classList.add('is-past')
        btn.setAttribute('aria-disabled', 'true')
      } else {
        enabledButtons.push(btn)
        btn.addEventListener('click', () => onPickDay(key))
      }

      if (focusDayKey && key === focusDayKey && !isPast) targetBtn = btn
      calGrid.appendChild(btn)
    }

    if (!targetBtn) {
      targetBtn = enabledButtons.find(b => b.dataset.date === selectedDate)
        || enabledButtons.find(b => b.dataset.date === todayDateStr)
        || enabledButtons[0]
        || null
    }

    if (targetBtn) targetBtn.tabIndex = 0
    return targetBtn
  }

  function enabledDayButtons() {
    return [...calGrid.querySelectorAll('.cal-day:not(:disabled)')]
  }

  function focusDayButton(btn) {
    if (!btn || btn.disabled) return
    for (const b of calGrid.querySelectorAll('.cal-day')) b.tabIndex = b === btn ? 0 : -1
    btn.focus({ preventScroll: true })
  }

  function shiftCalendarMonth(delta, pickEdge = null) {
    const idx = monthKeys.indexOf(viewingMonth)
    if (idx < 0) return null
    const nextIdx = idx + delta
    if (nextIdx < 0 || nextIdx >= monthKeys.length) return null
    viewingMonth = monthKeys[nextIdx]
    const btn = renderDayCalendar(viewingMonth)
    if (pickEdge === 'first') {
      const first = enabledDayButtons()[0]
      if (first) { focusDayButton(first); return first }
    } else if (pickEdge === 'last') {
      const list = enabledDayButtons()
      const last = list[list.length - 1]
      if (last) { focusDayButton(last); return last }
    }
    return btn
  }

  calGrid.addEventListener('keydown', event => {
    const target = event.target.closest('.cal-day')
    if (!target || target.disabled) return
    const allDays = [...calGrid.querySelectorAll('.cal-day')]
    const curIndex = allDays.indexOf(target)
    if (curIndex < 0) return

    const stepMap = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }

    if (event.key in stepMap) {
      event.preventDefault()
      const delta = stepMap[event.key]
      const nextIndex = curIndex + delta

      if (nextIndex >= 0 && nextIndex < allDays.length) {
        const candidate = allDays[nextIndex]
        if (!candidate.disabled) {
          focusDayButton(candidate)
        } else if (delta < 0) {
          const first = enabledDayButtons()[0]
          if (first) focusDayButton(first)
        }
        return
      }

      if (nextIndex >= allDays.length) {
        const overflow = nextIndex - allDays.length
        const idx = monthKeys.indexOf(viewingMonth)
        if (idx >= 0 && idx + 1 < monthKeys.length) {
          viewingMonth = monthKeys[idx + 1]
          renderDayCalendar(viewingMonth)
          const nextAll = [...calGrid.querySelectorAll('.cal-day')]
          const dest = nextAll[Math.min(overflow, nextAll.length - 1)]
          if (dest && !dest.disabled) focusDayButton(dest)
          else focusDayButton(enabledDayButtons()[0])
        }
      } else if (nextIndex < 0) {
        const idx = monthKeys.indexOf(viewingMonth)
        if (idx > 0) {
          viewingMonth = monthKeys[idx - 1]
          renderDayCalendar(viewingMonth)
          const prevAll = [...calGrid.querySelectorAll('.cal-day')]
          const dest = prevAll[Math.max(0, prevAll.length + nextIndex)]
          if (dest && !dest.disabled) focusDayButton(dest)
          else focusDayButton(enabledDayButtons()[0])
        }
      }
      return
    }

    if (event.key === 'Home') {
      event.preventDefault()
      const first = enabledDayButtons()[0]
      if (first) focusDayButton(first)
    } else if (event.key === 'End') {
      event.preventDefault()
      const list = enabledDayButtons()
      if (list.length) focusDayButton(list[list.length - 1])
    } else if (event.key === 'PageUp') {
      event.preventDefault()
      const b = shiftCalendarMonth(-1)
      if (b) focusDayButton(b)
    } else if (event.key === 'PageDown') {
      event.preventDefault()
      const b = shiftCalendarMonth(1)
      if (b) focusDayButton(b)
    }
  })

  calPrev.addEventListener('click', () => shiftCalendarMonth(-1))
  calNext.addEventListener('click', () => shiftCalendarMonth(1))

  calMonthBtn.addEventListener('click', () => {
    monthGridOpen = true
    updatePickerUI()
    const btn = monthButtons().find(b => b.dataset.month === (viewingMonth || selectedMonth)) || monthButtons()[0]
    if (btn) focusMonthButton(btn)
  })

  function onPickMonth(ym) {
    selectedMonth = ym
    if (mode === 'date') {
      viewingMonth = ym
      monthGridOpen = false
      if (selectedDate && !selectedDate.startsWith(ym + '-')) {
        selectedDate = ''
      }
      update(true, { fromChoice: true })
      const focusTarget = renderDayCalendar(viewingMonth)
      if (focusTarget) focusDayButton(focusTarget)
    } else {
      update(true, { fromChoice: true })
    }
  }

  function onPickDay(dKey) {
    selectedDate = dKey
    selectedMonth = dKey.slice(0, 7)
    viewingMonth = selectedMonth
    update(true, { fromChoice: true })
  }

  function updatePickerUI() {
    const active = mode === 'date' || mode === 'month'
    picker.hidden = !active
    if (!active) {
      monthPicker.hidden = true
      dayPicker.hidden = true
      pickerSummary.hidden = true
      clearBtn.hidden = true
      return
    }

    if (mode === 'month') {
      monthPicker.hidden = false
      dayPicker.hidden = true
      syncMonthPickerState()
    } else {
      if (monthGridOpen || !viewingMonth || !monthKeys.includes(viewingMonth)) {
        monthPicker.hidden = false
        dayPicker.hidden = true
        syncMonthPickerState()
      } else {
        monthPicker.hidden = true
        dayPicker.hidden = false
        renderDayCalendar(viewingMonth)
      }
    }

    let summaryText = ''
    if (mode === 'date' && selectedDate) {
      const [y, m, d] = selectedDate.split('-')
      summaryText = '已選：' + y + ' 年 ' + Number(m) + ' 月 ' + Number(d) + ' 日'
    } else if (mode === 'month' && selectedMonth) {
      const [y, m] = selectedMonth.split('-')
      summaryText = '已選：' + y + ' 年 ' + Number(m) + ' 月'
    }

    pickerSummary.hidden = !summaryText
    pickerSummary.textContent = summaryText
    clearBtn.hidden = !(selectedDate || selectedMonth)
  }

  // ==================== RENDER & UPDATE ====================
  function render(shouldAnimate = false, diffInfo = null, meta = {}) {
    version++
    clearPreview()
    describeDraft()
    renderSelectedServices()

    const { value, edited, stale, previous } = state.read()
    const textChanged = draft.value !== value
    if (textChanged) draft.value = value

    draft.setAttribute(
      'aria-describedby',
      edited ? 'edit-note copy-note' : 'copy-note'
    )

    const pending = edited ? computePendingDiff(value) : { addedLabels: [], addedLines: [], removedLabels: [] }
    const hasPendingAdds = pending.addedLines.length > 0
    const hasPendingRemovals = pending.removedLabels.length > 0
    const hasAnyPending = hasPendingAdds || hasPendingRemovals || stale

    editWrap.hidden = !edited
    let hint = '已保留你寫的內容。'
    if (edited) {
      if (hasPendingAdds && !hasPendingRemovals) {
        hint = pending.addedLabels.join('、') + '還沒寫進訊息。'
      } else if (!hasPendingAdds && hasPendingRemovals) {
        hint = '已取消' + pending.removedLabels.join('、') + '，手寫的內容沒有更動。'
      } else if (hasPendingAdds && hasPendingRemovals) {
        hint = pending.addedLabels.join('、') + '還沒寫進訊息，已取消的項目沒有更動原文。'
      } else if (stale) {
        hint = '已保留你的文字，新選項尚未套用。'
      }
    }
    const merge = edited && (hasPendingAdds || hasPendingRemovals) ? planMerge(value) : null
    if (edited && (hasPendingAdds || hasPendingRemovals) && !merge) {
      hint = '原句已改過，請自行核對新舊選項。照選項重寫會取代手寫文字，可還原。'
    } else if (merge?.replace) {
      hint = '選項有變動。更新會替換或移除舊選項的整行文字，保留手寫內容。'
    }
    if (editNote.textContent !== hint) editNote.textContent = hint
    if (addPendingBtn) {
      addPendingBtn.hidden = !merge || merge.value === value
      addPendingBtn.textContent = merge?.replace ? '更新選項，保留手寫' : '加到草稿'
    }
    regen.hidden = !(edited && hasAnyPending)
    undo.hidden = previous === null
    reset.hidden = !hasChanges()

    clearFeedback()

    const invalid = !edited && !errorEl.hidden
    copy.disabled = !value.trim() || invalid

    resize()

    let changedTexts = []
    if (shouldAnimate && diffInfo && diffInfo.changed) {
      changedTexts = animateChangedLines(diffInfo.prevEntries, diffInfo.nextEntries)
    } else if (!shouldAnimate) {
      stopLineAnimation()
    }

    // Mobile bottom toast when user clicks an option in #ask while #message is off-screen
    if (meta.fromChoice) {
      if (edited) {
        if (hasPendingAdds) {
          showToast(pending.addedLabels.join('、') + '還沒寫進訊息')
        } else if (hasPendingRemovals) {
          showToast('已取消' + pending.removedLabels.join('、') + '，原文未改')
        }
      } else if (changedTexts.length > 0) {
        showToast('已寫入：' + changedTexts[changedTexts.length - 1])
      } else if (meta.removedToast) {
        showToast(meta.removedToast)
      }
    }

    saveEntry()
  }

  function update(shouldAnimate = false, meta = {}) {
    const rawWhen = mode === 'date' ? selectedDate : mode === 'month' ? selectedMonth : ''
    const check = validateWhen(mode, rawWhen, today)
    const invalid = !check.ok

    errorEl.hidden = !invalid
    if (invalid) {
      errorEl.textContent = check.reason === 'past'
        ? '過去的日子不能選，請重新選擇。'
        : '這個日期好像不太對，再看一下？'
    }

    updatePickerUI()
    placeLabel.hidden = pick !== 'other'

    const press = (b, on) => b.setAttribute('aria-pressed', String(on))
    dates.forEach(b => press(b, b.value === mode))
    cities.forEach(b => press(b, b.value === pick))
    if (askDayBtn) press(askDayBtn, services.includes(DAY_SERVICE))
    extraQuestions.forEach(b => press(b, extras.has(b.dataset.line)))

    const diffInfo = state.choose({
      mode,
      when: invalid ? '' : rawWhen,
      undecided: pick === 'undecided',
      city: pick === 'other' ? other.value.trim() : pick,
      services,
      extras
    })

    render(shouldAnimate, diffInfo, meta)
  }

  // Unified toggle for 當天統籌 (syncs both champagne tower & #ask-day)
  function toggleDayService(wantChecked, meta = {}) {
    const beforeHas = services.includes(DAY_SERVICE)
    const next = typeof wantChecked === 'boolean' ? wantChecked : !beforeHas
    if (beforeHas === next) return

    const beforeLen = services.length
    document.dispatchEvent(new CustomEvent('v12:service-toggle', {
      detail: { name: DAY_SERVICE, checked: next }
    }))

    // If tower.js handled it synchronously, services already updated via v12:services listener.
    // Fallback if tower.js is absent:
    if (services.includes(DAY_SERVICE) === beforeHas && services.length === beforeLen) {
      const set = new Set(services)
      if (next) set.add(DAY_SERVICE)
      else set.delete(DAY_SERVICE)
      services = CANONICAL_SERVICES.filter(n => set.has(n))
      update(true, meta)
    } else if (meta.fromChoice) {
      // Tower already called update(true) via v12:services; trigger mobile toast if needed
      const { edited, value } = state.read()
      if (edited) {
        const pending = computePendingDiff(value)
        if (pending.addedLabels.length) showToast(pending.addedLabels.join('、') + '還沒寫進訊息')
        else if (pending.removedLabels.length) showToast('已取消' + pending.removedLabels.join('、') + '，原文未改')
      } else {
        if (next) {
          const line = services.length === 1 && services[0] === DAY_SERVICE
            ? DAY_ONLY_LINE
            : '想交給你們的有：' + services.join('、') + '。'
          showToast('已寫入：' + line)
        } else {
          showToast('已取消當天統籌')
        }
      }
    }
  }

  // ==================== EVENT LISTENERS ====================
  dates.forEach((b, i) => {
    b.value = ['date', 'month', 'open'][i]
    b.addEventListener('click', () => {
      const wasSame = mode === b.value
      if (wasSame) {
        mode = null
      } else {
        mode = b.value
        if (mode === 'date') monthGridOpen = true
      }
      update(true, { fromChoice: true, removedToast: wasSame ? '已取消日期選項' : '' })
    })
  })

  cities.forEach(b => {
    b.value = b === cities.at(-1) ? 'other' : b === cities.at(-2) ? 'undecided' : b.textContent
    b.addEventListener('click', () => {
      const wasSame = pick === b.value
      pick = wasSame ? null : b.value
      update(true, { fromChoice: true, removedToast: wasSame ? '已取消地點' : '' })
      if (pick === 'other') other.focus({ preventScroll: true })
    })
  })

  other.addEventListener('input', () => update(false))

  clearBtn.addEventListener('click', () => {
    selectedDate = ''
    selectedMonth = ''
    viewingMonth = ''
    monthGridOpen = true
    update(true, { fromChoice: true, removedToast: '已清除日期' })
  })

  if (askDayBtn) {
    askDayBtn.addEventListener('click', () => {
      toggleDayService(!services.includes(DAY_SERVICE), { fromChoice: true })
    })
  }

  extraQuestions.forEach(b => {
    b.addEventListener('click', () => {
      const removing = extras.has(b.dataset.line)
      // A range is single-select. Keep the existing edited-draft reconciliation.
      b.closest('.range')?.querySelectorAll('button').forEach(sibling => extras.delete(sibling.dataset.line))
      if (removing) extras.delete(b.dataset.line)
      else extras.add(b.dataset.line)
      update(true, { fromChoice: true, removedToast: removing ? '已取消' + b.textContent.trim() : '' })
    })
  })

  // Listen to v12:services event from tower.js
  document.addEventListener('v12:services', event => {
    const nextItems = Array.isArray(event?.detail?.items)
      ? event.detail.items.filter(x => typeof x === 'string')
      : []
    if (nextItems.length === services.length && nextItems.every((x, i) => x === services[i])) return
    services = nextItems
    update(true)
  })

  // Draft editing & recovery
  draft.addEventListener('pointerdown', stopLineAnimation)
  draft.addEventListener('focus', stopLineAnimation)
  draft.addEventListener('input', () => {
    stopLineAnimation()
    offer = false
    if (!state.read().edited) {
      editedSnapshot = captureSnapshot()
    } else if (!editedSnapshot) {
      editedSnapshot = captureSnapshot()
    }
    previousSnapshot = null
    state.edit(draft.value)
    render(false)
  })

  if (addPendingBtn) {
    addPendingBtn.addEventListener('click', () => {
      const { value, edited } = state.read()
      if (!edited) return
      const merge = planMerge(value)
      if (!merge || merge.value === value) return
      previousSnapshot = cloneSnapshot(editedSnapshot)
      state.mergeChoices(merge.value)
      editedSnapshot = captureSnapshot()
      render(false)
      draft.focus({ preventScroll: true })
      status.textContent = '已更新選項，手寫內容保留。'
    })
  }

  regen.addEventListener('click', () => {
    const prevLines = draft.value.split('\n').map((t, i) => ({ key: 'manual:' + i, text: t }))
    previousSnapshot = cloneSnapshot(editedSnapshot)
    editedSnapshot = null
    state.regenerate()
    render(true, { prevEntries: prevLines, nextEntries: state.read().autoEntries, changed: true })
    draft.focus({ preventScroll: true })
  })

  undo.addEventListener('click', () => {
    stopLineAnimation()
    offer = true
    state.undo()
    if (previousSnapshot) {
      editedSnapshot = cloneSnapshot(previousSnapshot)
      previousSnapshot = null
    } else if (!editedSnapshot) {
      editedSnapshot = captureSnapshot()
    }
    render(false)
    draft.focus({ preventScroll: true })
  })

  reset.addEventListener('click', () => {
    if (!window.confirm('清除表單的選項和草稿，重新填寫嗎？')) return
    purpose.value = reply.value = ''
    el('#handoff').open = false
    mode = null
    selectedDate = ''
    selectedMonth = ''
    viewingMonth = ''
    monthGridOpen = true
    pick = null
    other.value = ''
    extras.clear()
    origin = null
    editedSnapshot = null
    previousSnapshot = null
    state.reset()
    document.dispatchEvent(new CustomEvent('v12:service-toggle', { detail: { clearAll: true } }))
    services = []
    update(false)
    hideToast()
    dates[0].focus({ preventScroll: true })
    status.textContent = '已清除選項和草稿。'
  })

  copy.addEventListener('click', async () => {
    stopLineAnimation()
    const ticket = ++version
    clearFeedback()
    const ok = await copyText(draft.value, navigator.clipboard)
    if (ticket !== version) return
    if (ok) {
      copy.classList.add('copied')
      copy.textContent = '已複製，尚未送出'
    } else {
      status.textContent = '無法自動複製，已全選，請按 Ctrl / ⌘ + C 或長按複製。'
      draft.focus({ preventScroll: true })
      draft.select()
      status.scrollIntoView({ block: 'nearest' })
    }
  })

  if (draftToast) {
    draftToast.addEventListener('click', () => {
      hideToast()
      showMessage()
    })
  }

  // Navigation helpers
  function showMessage() {
    hideToast()
    arrival.focus({ preventScroll: true })
    message.scrollIntoView({ block: 'start', behavior: 'instant' })
  }

  function returnTo(link) {
    link.parentElement.open = true
    link.focus({ preventScroll: true })
    const panel = link.parentElement
    const target = panel.offsetHeight < innerHeight - 24 ? panel : link
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  }

  const plain = event => !(event.defaultPrevented || event.ctrlKey || event.metaKey ||
    event.shiftKey || event.altKey || event.button)

  for (const link of faqLinks) {
    const panel = link.parentElement
    panel.querySelector('summary')?.addEventListener('click', () => {
      if (panel.open) return
      requestAnimationFrame(() => {
        const rect = panel.getBoundingClientRect()
        if (panel.open && rect.height + 16 < innerHeight && rect.bottom > innerHeight) {
          panel.scrollIntoView({
            block: 'nearest',
            behavior: reduceMotion() ? 'instant' : 'smooth'
          })
        }
      })
    })

    link.addEventListener('click', event => {
      if (!plain(event)) return
      event.preventDefault()
      const id = link.parentElement.id
      try {
        history.replaceState({ ...history.state, returnToFAQ: id }, '')
        history.pushState({ fromFAQ: id }, '', '#message')
      } catch { /* Visible return link still works without history writes. */ }

      origin = link
      offer = true
      const option = document.getElementById(link.dataset.question)
      if (option && !state.read().edited) {
        if (option === askDayBtn) {
          if (services.includes(DAY_SERVICE)) update(false)
          else toggleDayService(true)
        } else {
          extras.add(option.dataset.line)
          update(true)
        }
      } else {
        update(true)
      }
      showMessage()
    })
  }

  revise.addEventListener('click', event => {
    if (!plain(event)) return
    event.preventDefault()
    el('#ask-title').focus({ preventScroll: true })
    root.scrollIntoView({ block: 'start', behavior: 'instant' })
  })

  skip.addEventListener('click', event => {
    if (!plain(event)) return
    event.preventDefault()
    showMessage()
  })

  back.addEventListener('click', event => {
    if (!plain(event)) return
    event.preventDefault()
    if (history.state?.fromFAQ === origin.parentElement.id) history.back()
    else returnTo(origin)
  })

  append.addEventListener('click', () => {
    const option = document.getElementById(origin?.dataset.question)
    if (!option || containsQuestion(state.read().value, option.dataset.line)) return
    previousSnapshot = cloneSnapshot(editedSnapshot)
    if (option === askDayBtn) {
      if (!services.includes(DAY_SERVICE)) toggleDayService(true)
      const merge = planMerge(state.read().value, true)
      if (!merge || merge.value === state.read().value) {
        offer = false
        render(false)
        status.textContent = '已選當天統籌，請自行核對手寫內容。'
        return
      }
      state.mergeChoices(merge.value)
      editedSnapshot.services = [...services]
    } else {
      state.append(option.dataset.line)
    }
    render(false)
    draft.focus({ preventScroll: true })
    draft.setSelectionRange(draft.value.length, draft.value.length)
    draft.scrollTop = draft.scrollHeight
    status.textContent = '已加進訊息，原文保留。'
  })

  // Observe #message and #ask visibility for mobile bottom toast
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(entries => {
      messageInView = !!entries[0]?.isIntersecting
      if (messageInView) hideToast()
    }, { threshold: 0.12 }).observe(message)

    new IntersectionObserver(entries => {
      askInView = !!entries[0]?.isIntersecting
      if (!askInView) hideToast()
    }, { threshold: 0.05 }).observe(root)
  }

  // Viewport focus reveal
  const viewport = window.visualViewport
  function reveal() {
    const active = document.activeElement
    if (![other, draft].includes(active)) return
    const rect = active.getBoundingClientRect()
    const top = (viewport?.offsetTop || 0) + 8
    const bottom = Math.min(
      window.innerHeight,
      (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight)
    ) - 8
    if (bottom <= top || rect.height === 0) return
    if (rect.top <= top && rect.bottom >= bottom) return
    const delta = rect.top < top ? rect.top - top : rect.bottom > bottom ? rect.bottom - bottom : 0
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' })
  }

  viewport?.addEventListener('resize', reveal)
  document.addEventListener('focusin', reveal)
  window.addEventListener('resize', () => {
    resize()
    reveal()
    if (window.innerWidth >= 900) hideToast()
  })
  window.addEventListener('pageshow', resize)

  window.addEventListener('popstate', e => {
    const returning = origin && sourceLink(e.state?.returnToFAQ)
    origin = sourceLink(e.state?.fromFAQ)
    offer = true
    render(false)
    requestAnimationFrame(() => {
      if (returning) returnTo(returning)
      else if (location.hash === '#message') showMessage()
      else if (location.hash === '#ask') el('#ask-title').focus({ preventScroll: true })
    })
  })

  window.__v12InquiryValidate = (m, v) => validateWhen(m, v, today)

  // Initial mount
  buildMonthPicker()
  for (const node of [el('#choices'), skip, revise, copy]) {
    if (node) node.hidden = false
  }

  let saved = null
  try {
    if (performance.getEntriesByType?.('navigation')[0]?.type === 'back_forward') {
      saved = history.state?.[entryKey]
    }
  } catch { /* Fresh visit */ }

  if (saved) {
    origin = sourceLink(history.state?.fromFAQ)
    offer = true
  } else {
    try { history.replaceState({ ...history.state }, '') } catch {}
  }

  if (!restoreEntry(saved)) update(false)
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountInquiry, { once: true })
  } else {
    mountInquiry()
  }
}
