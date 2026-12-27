/* 紅線囍事 奶白版：一條細紅線，從影片下緣牽到頁尾，穿過店名收成愛心。
 *
 * 線分五股：首屏、服務（到愛心畫完為止）、問檔期、常見問題、頁尾的店名。每股是一張只包住自己的 SVG，
 * 不疊在影片上；每股再切成約 150px 的小段，長出來時只重畫最前面那一小段。
 * 位置只在版面真的變動時量一次，捲動時只查表，不碰版面。
 */
(() => {
  'use strict'
  const NS = 'http://www.w3.org/2000/svg'
  const STEP = 2.5, FINE = 1, PIECE = 60 // 每點間隔 2.5px，頁尾的彎小，用 1px；每小段 60 點
  const READ = .76                       // 線尖停在畫面的這個高度
  const get = selector => document.querySelector(selector)
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const clamp = (n, a = 0, b = 1) => Math.min(b, Math.max(a, n))
  const glide = t => t < .5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2

  const strands = ['hero', 'serve', 'invite', 'close', 'knot'].map(name => {
    const svg = document.createElementNS(NS, 'svg')
    svg.classList.add('thread')
    svg.setAttribute('aria-hidden', 'true')
    document.body.append(svg)
    return { name, svg, pieces: [], line: null, goal: null, from: null, shown: 0 }
  })
  const main = strands.slice(0, 4), knot = strands[4]
  // 頁尾穿字：線本來在字的後面，走到字前面的那幾段另外畫一層蓋在字上，底下墊一道白，看得出誰在前。
  const front = document.createElementNS(NS, 'svg')
  front.classList.add('thread', 'over')
  front.setAttribute('aria-hidden', 'true')
  document.body.append(front)

  /* ---------- 量版面 ---------- */
  // 進場動畫還沒走完的元素會偏幾個 px，量的時候扣掉。
  const shift = el => window.riseOffset ? window.riseOffset(el) : 0
  const box = target => {
    const el = typeof target === 'string' ? get(target) : target, q = el.getBoundingClientRect()
    const x = q.left + scrollX, y = q.top + scrollY - shift(el)
    return { x, y, w: q.width, h: q.height, r: x + q.width, b: y + q.height, cx: x + q.width / 2, cy: y + q.height / 2 }
  }
  // 每一行字實際佔的位置。
  function lines(...targets) {
    const live = get('#road').classList.contains('live') // 影片播放時段落名是藏起來的；減少動態時排在照片下面
    const range = document.createRange(), found = []
    for (const target of targets) {
      if (!target) continue
      const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const el = node.parentElement
        if (!node.data.trim() || el.closest(live ? '.menu-sr-only, #film' : '.menu-sr-only') || !el.checkVisibility()) continue
        range.selectNodeContents(node)
        const up = scrollY - shift(el)
        for (const q of range.getClientRects()) found.push({ x: q.left, r: q.right, y: q.top + up, b: q.bottom + up })
      }
    }
    return found
  }
  // 店名每個字佔的方格。
  function letters(el) {
    const node = el.firstChild, range = document.createRange(), size = parseFloat(getComputedStyle(el).fontSize)
    return [...node.data].map((_, i) => {
      range.setStart(node, i); range.setEnd(node, i + 1)
      const q = range.getBoundingClientRect(), x = q.left, cy = (q.top + q.bottom) / 2 + scrollY
      return { x, r: x + size, w: size, cx: x + size / 2, y: cy - size / 2, b: cy + size / 2 }
    })
  }
  function ink(...targets) {
    const all = lines(...targets)
    const x = Math.min(...all.map(q => q.x)), y = Math.min(...all.map(q => q.y))
    const r = Math.max(...all.map(q => q.r)), b = Math.max(...all.map(q => q.b))
    return { x, y, r, b, cx: (x + r) / 2, cy: (y + b) / 2 }
  }

  /* ---------- 線的形狀 ---------- */
  // 每個點是 [x, y, 走向, 進把手, 出把手, 離開的走向]。走向：0 往右，90 往下，180 往左，-90 往上。
  // 把手預設是兩點距離的 .39，四分之一圈剛好是圓弧。離開的走向只有愛心的凹口用得到。
  function trace(points, step = STEP) {
    const raw = [], rad = Math.PI / 180
    for (let i = 1; i < points.length; i++) {
      const [ax, ay, on, , out = .39, at = on] = points[i - 1], [bx, by, bt, into = .39] = points[i]
      const gap = Math.hypot(bx - ax, by - ay), n = Math.max(6, Math.ceil(gap / step))
      const cx = ax + Math.cos(at * rad) * gap * out, cy = ay + Math.sin(at * rad) * gap * out
      const dx = bx - Math.cos(bt * rad) * gap * into, dy = by - Math.sin(bt * rad) * gap * into
      for (let k = i > 1 ? 1 : 0; k <= n; k++) {
        const t = k / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
        raw.push([a * ax + b * cx + c * dx + d * bx, a * ay + b * cy + c * dy + d * by])
      }
    }
    let length = 0
    for (let i = 1; i < raw.length; i++) length += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1])
    const line = spread(raw, Math.max(2, Math.ceil(length / step) + 1))
    // 等距取點會把愛心的凹口削平，最近的那一點放回原位。
    for (const [x, y, , , , leave] of points) if (leave !== undefined) {
      let near = 0, least = Infinity
      line.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < least) { least = d; near = i } })
      line[near] = [x, y]
    }
    return line
  }
  // 手上鬆鬆繞過的一圈：斜的橢圓，從右下進、往左、往上、從右上出。
  function oval(x, y, a, b, tilt) {
    const rad = Math.PI / 180, c = Math.cos(tilt * rad), n = Math.sin(tilt * rad), gap = Math.hypot(a, b)
    const wide = .5523 * a / gap, tall = .5523 * b / gap
    return [
      [x - b * n, y + b * c, 180 + tilt, .42, wide],
      [x - a * c, y - a * n, -90 + tilt, tall, tall],
      [x + b * n, y - b * c, tilt, wide, .42]
    ]
  }
  // 一筆畫的愛心，(x, y) 是底尖，size 是寬。從右下進來，先繞左邊、凹口、右邊，回到底尖和進線交叉，往左下出去。
  // flip：左右相反，從左下進、往右下出。uneven：後畫的那一邊小一點，像線自己繞出來的。
  function heart(x, y, size, tilt, uneven = 0, flip = false) {
    const rad = Math.PI / 180, c = Math.cos(tilt * rad), n = Math.sin(tilt * rad)
    return [
      [0, 0, 226, .45, .5],
      [-.5, -.63, -90, .27, .4],
      [-.24, -.9, 2, .4, .4],
      [.01, -.68, 62, .3, .3, -64],
      [.27, -.94, 0, .4, .4],
      [.52, -.66, 90, .4, .27],
      [0, 0, 134, .5, .4]
    ].map(([px, py, turn, into, out, leave], i) => {
      if (i === 4 || i === 5) { px *= 1 - uneven; py *= 1 - uneven * .8 }
      const face = a => (flip ? 180 - a : a) + tilt
      if (flip) px = -px
      return [x + (px * c - py * n) * size, y + (px * n + py * c) * size, face(turn), into, out, leave === undefined ? undefined : face(leave)]
    })
  }
  // 重新取成等距的 n 個點。
  function spread(raw, n) {
    const at = [0]
    for (let i = 1; i < raw.length; i++) at[i] = at[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1])
    const length = at[at.length - 1], line = new Array(n)
    for (let i = 0, j = 1; i < n; i++) {
      const s = length * i / (n - 1)
      while (j < raw.length - 1 && at[j] < s) j++
      const k = clamp((s - at[j - 1]) / (at[j] - at[j - 1] || 1))
      line[i] = [raw[j - 1][0] + (raw[j][0] - raw[j - 1][0]) * k, raw[j - 1][1] + (raw[j][1] - raw[j - 1][1]) * k]
    }
    line.length_ = length
    return line
  }
  const touches = (line, words, room = 5) => {
    let hits = 0
    for (const [x, y] of line) if (words.some(q => x > q.x - room && x < q.r + room && y > q.y - room + 4 && y < q.b + room - 4)) hits++
    return hits
  }
  // 依序挑第一條不碰字的；都碰得到就挑碰得最少的。
  function pick(routes, words) {
    let best = null, least = Infinity
    for (const route of routes) {
      const hits = touches(trace(route), words)
      if (hits < least) { best = route; least = hits }
      if (!hits) break
    }
    return best
  }
  // 一塊空地裡放得下的圈：離字和邊最遠的地方，差不多大時靠近中間。
  function clearing(area, words, most) {
    let best = { x: (area.x + area.r) / 2, y: (area.y + area.b) / 2, r: 0, score: -Infinity }
    const mx = (area.x + area.r) / 2, my = (area.y + area.b) / 2
    for (let y = area.y; y <= area.b; y += 4) for (let x = area.x; x <= area.r; x += 4) {
      let far = Math.min(x - area.x, area.r - x, y - area.y, area.b - y)
      for (const q of words) far = Math.min(far, Math.hypot(Math.max(q.x - x, 0, x - q.r), Math.max(q.y - y, 0, y - q.b)))
      const r = Math.min(most, far * .8), score = r - Math.hypot(x - mx, y - my) * .06
      if (score > best.score) best = { x, y, r, score }
    }
    return best
  }

  let W = 0, end = 0, anchors = null
  function plan() {
    W = document.documentElement.clientWidth
    const film = box('#film'), foot = box('footer')
    end = foot.b
    const services = box('#services'), list = box('.menu-list'), plans = box('.menu-plan-list')
    const ask = box('#ask'), paper = box('#message'), title = box('#faq h2'), faq = box('#faq')
    const questions = box('#faq details'), brand = get('footer .brand')

    // 首屏：從影片下緣垂下來，在標語和段落名之間鬆鬆繞一圈。
    const opening = ink(get('.opening')), nowEl = get('.now')
    const now = box(nowEl.getClientRects().length ? nowEl : '.controls')
    const strip = [...lines(get('#stage')), now, ...[...document.querySelectorAll('.controls > *')].map(box)]
    const top = Math.min(film.b, services.y - 40), low = services.y
    const beside = plans.x > list.r // 服務清單和方案左右並排才是桌機走法
    stacked = !beside; gone = top
    let hero
    if (beside) {
      // 標語和段落名之間偏左的地方，離標語留一段空白。
      // 減少動態時照片下面有說明文字，線改從「送客」照片的下緣、說明右邊的空白垂下來。
      const calm = !get('#road').classList.contains('live')
      const said = calm && ink(get('#bye h2'))
      const from = calm ? box('#bye img').b : top
      const area = calm
        ? { x: said.r + 30, r: Math.min(said.r + 190, box('.credit').x - 90), y: from + 8, b: low - 10 }
        : { x: opening.r + 48, r: opening.r + (now.x - opening.r) * .86, y: top + 8, b: low - 14 }
      const { x, y, r } = clearing(area, strip, calm ? 32 : 44)
      // 出圈後往右，從段落名和服務標題中間的空白過去，不碰標題。
      const name = ink(get('.menu-head h2')), over = [Math.max(name.r + 24, calm ? x + r * 1.8 + 70 : 0), Math.min(low - 2, name.y - 16), 12, .5]
      hero = r < 12 ? [[x, from, 92], over] : [
        [x + r * 1.75, from, 104],
        ...oval(x, y, r * 1.3, r * .74, -17),
        over
      ]
    } else {
      const at = clearing({ x: W * .5, r: W - 6, y: top + 4, b: low - 4 }, strip, 25), { x, y, r } = at
      const loop = [[x, y + r, 180], [x - r, y, -90], [x, y - r, 0]]
      const plain = [[W - 9, top, 90], [W - 9, low, 90]]
      hero = r < 12 ? plain : pick([
        [[x + r + 4, top, 92], ...loop, [W - 10, low, 88]],
        [[W - 14, top, 92], ...loop, [W - 8, low, 90]],
        plain
      ], strip)
    }

    // 服務區：從標題右邊的空白斜斜下來，沿方案外側往下，
    // 到第三張卡下方、問檔期上方的空白繞成一個愛心，再往下走到草稿紙。
    const from = hero[hero.length - 1]
    const three = get('#plan-full'), card = box(three)
    const price = ink(three.querySelector('.menu-plan-price'))
    const note = ink(get('.menu-plans-note'))
    const words = lines(get('#services'), get('.ask-head'))
    const link = get('#skip')
    if (link?.getClientRects().length) words.push(box(link))
    // 只選當天統籌時，清單下方會多一行提示，整塊讓開。
    const hint = get('#plans-day-only')
    if (hint?.getClientRects().length) words.push(box(hint))
    const routes = []
    let after // 愛心畫完之後的路
    if (beside) {
      const gap = W - card.r, out = card.r + Math.min(46, gap * .42)
      after = [[paper.cx, paper.y + 1, 96]]
      for (const size of [104, 92, 80]) for (const right of [.62, .8, 1]) for (const bend of [.62, .5, .74]) {
        // 先在愛心右下方轉彎，再直直穿過底尖往左上進去，底尖才是尖的。
        const x = card.r - size * right, y = card.b + 12 + size * .95
        routes.push([
          [...from.slice(0, 3), .39, bend],
          [out + 4, plans.y + 50, 91, .5],
          [out + 2, card.y - 10, 90],
          [out, card.b + 20, 91],
          [x + size * .5, y + size * .43, 208, .5, .3],
          ...heart(x, y, size, 9, .1)
        ])
      }
    } else {
      const side = plans.r - 7, low = link?.getClientRects().length ? box(link).y : ask.y + 40
      const cards = [...document.querySelectorAll('.menu-plan')].map(box)
      // 價格說明最後一行右邊是空的，愛心可以往上靠；底尖下面留一段給線轉回右緣。
      const left = W - 110, roof = Math.max(card.b, ...lines(get('.menu-plans-note')).filter(q => q.r > left).map(q => q.b))
      const size = clamp((low - roof - 42) / .96, 44, 62), x = W - 34 - size * .52, y = low - 36
      after = [[x + 6, y + 21, 50, .4, .4], [W - 8, low + 34, 90, .5, .39], [W - 8, paper.y - 84, 90], [paper.cx, paper.y + 1, 98]]
      routes.push([
        from,
        [W - 6, list.cy, 90],
        [W - 5, cards[0].y - 14, 92],
        [side, cards[0].cy, 90],
        [W - 5, cards[1].cy, 90],
        [side, price.b, 90],
        [W - 5, y - size * .5, 90],
        [x + size * .42, y + size * .2, 190, .5, .4],
        ...heart(x, y, size, -8, .06)
      ])
    }
    // 問檔期：接到草稿紙的上緣，像把紙吊起來。
    const whole = pick(routes.map(route => [...route, ...after]), words)
    const cut = whole.length - after.length
    const serve = whole.slice(0, cut), invite = whole.slice(cut - 1)

    // 頁尾：線從上面飄下來，順手從店名的字之間穿過去，線尾繞出一個小愛心。
    // 位置用字寬當單位，從「紅」的左緣和字的正中間算起。
    const name = letters(brand), em = name[0].w, mid = (name[0].y + name[0].b) / 2
    const side = questions.x > title.x + 50
    // 從「紅」後面進去，在「線」和「囍」之間繞到前面，升到「囍」上半之後一路緩緩滑下來，從「事」後面出去。
    const put = ([u, v, ...rest]) => [name[0].x + u * em, mid + v * em, ...rest]
    const enter = put(side ? [-.5, -1.5, 86, .42, .42] : [-1.5, -1.4, 46, .4, .4])
    const small = em * .82, tip = put([5.62, .27])
    const weave = [enter, ...[
      [.42, .02, 46, .42, .4],
      [1.42, .66, 6, .42, .36],
      [2.42, .1, -50, .36, .4],
      [3.02, -.35, -15, .4, .4],
      [4.36, .02, 24, .42, .55]
    ].map(put), ...heart(tip[0], tip[1], small, 10, .14, true), [tip[0] + small * .28, tip[1] + small * .27, 38, .39]]
    knot.tie = { y: mid }

    // 常見問題：留在標題那一側，走到頁尾店名的左邊。
    let close
    if (side) {
      const lane = (ink(get('#faq h2')).r + questions.x) / 2
      const base = ink(get('#faq h2')).b, room = foot.y - base
      const r = clamp(room * .15, 28, 60), y = base + room * .4
      const turn = questions.y + 24, soft = (turn - paper.b) * .86 / Math.hypot(paper.cx - lane, turn - paper.b)
      const x = title.x + r * 2.2
      close = [
        [paper.cx, paper.b - 1, 92, .39, soft],
        [lane, turn, 92, soft],
        ...oval(x, y, r * 1.22, r * .8, 24),
        [x + r * 1.42, y + r * 1.15, 94, .39, .5],
        enter
      ]
    } else {
      close = [
        [paper.cx, paper.b - 1, 96],
        [W * .36, (paper.b + title.y) / 2 + 4, 178, .5, .5],
        [9, title.y + 24, 91, .5],
        [10, foot.y - 74, 89],
        enter
      ]
    }
    const goals = [hero, serve, invite, close, weave].map(points => trace(points, points === weave ? FINE : STEP))
    // 經過「線」和「囍」時線在前面，「紅」和「事」在後面。
    knot.over = [name[1], name[2]].map(q => {
      const inside = p => p[0] > q.x - 2 && p[0] < q.r + 2 && p[1] > q.y - 2 && p[1] < q.b + 2
      return [goals[4].findIndex(inside), goals[4].findLastIndex(inside)]
    }).filter(([a]) => a >= 0)

    // 內容往下推的時候，線跟著它旁邊的東西一起走，剩下的差距再慢慢補。
    const marks = [0, film.b, services.y, list.y, list.b, card.y, card.b, ask.y, paper.y, paper.b, faq.y, foot.y - 110, foot.y, foot.b]
    return { goals, marks }
  }
  function carry(line, was, is) {
    const to = is.slice()
    to[11] = clamp(was[11] + is[10] - was[10], is[10], is[12] - 20)
    return line.map(([x, y]) => {
      let i = 1
      while (i < was.length - 1 && was[i] < y) i++
      const span = was[i] - was[i - 1]
      return [x, span > 0 ? to[i - 1] + (to[i] - to[i - 1]) * (y - was[i - 1]) / span : y + to[i] - was[i]]
    })
  }

  /* ---------- 畫 ---------- */
  function frameFor(strand, ...shapes) {
    let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0
    for (const line of shapes) for (const [x, y] of line) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    }
    // 首屏那股從影片下緣開始，不蓋到影片。
    const room = 6
    x0 = Math.max(0, Math.floor(x0 - room)); x1 = Math.min(W, Math.ceil(x1 + room))
    y0 = Math.floor(y0) - (strand.name === 'hero' ? 0 : 4); y1 = Math.min(Math.floor(end), Math.ceil(y1 + room))
    for (const svg of strand === knot ? [knot.svg, front] : [strand.svg]) {
      svg.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`)
      Object.assign(svg.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' })
    }
  }
  const spot = p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)
  function paint(strand, share, all) {
    const { line, pieces, svg } = strand, reach = share * (line.length - 1)
    const count = Math.ceil((line.length - 1) / PIECE)
    while (pieces.length < count) { const path = document.createElementNS(NS, 'path'); svg.append(path); pieces.push({ path, to: 0 }) }
    while (pieces.length > count) pieces.pop().path.remove()
    pieces.forEach((piece, i) => {
      const a = i * PIECE, to = clamp(reach, a, Math.min(a + PIECE, line.length - 1))
      if (!all && Math.abs(piece.to - to) < .02) return
      piece.to = to
      if (to - a < .05) { piece.path.removeAttribute('d'); return }
      const stop = Math.floor(to), rest = to - stop
      let d = 'M' + spot(line[a])
      for (let k = a + 1; k <= stop; k++) d += 'L' + spot(line[k])
      if (rest > .01) d += 'L' + spot([0, 1].map(j => line[stop][j] + (line[stop + 1][j] - line[stop][j]) * rest))
      piece.path.setAttribute('d', d)
    })
    strand.shown = share
  }

  /* ---------- 節奏 ---------- */
  let table = [], starts = [], total = 0, lead = 0
  let stacked = false, moved = -1e4, drawn = 0, gone = 0
  let at = 0, speed = 0, last = 0, frame = 0, morph = 0, tied = 0, begun = false, page = 0, view = 0, rested = 0
  // 讀到哪個高度，線該有多長。繞圈和橫走的地方攤開成一段捲動距離，不會一下子衝完。
  function chart() {
    const cell = 4, steep = 3.4 * cell, n = Math.ceil(end / cell) + 2
    const need = new Float64Array(n)
    let deepest = -Infinity, s = 0
    starts = []; total = 0
    for (const { goal } of main) {
      starts.push(total)
      goal.forEach((p, i) => {
        if (p[1] < deepest) return
        deepest = p[1]
        s = total + goal.length_ * i / (goal.length - 1)
        need[Math.min(n - 1, Math.ceil(p[1] / cell))] = s
      })
      total += goal.length_
    }
    for (let i = 1; i < n; i++) need[i] = Math.max(need[i], need[i - 1])
    const late = need.slice(), early = need.slice()
    for (let i = 1; i < n; i++) late[i] = Math.min(need[i], late[i - 1] + steep)
    for (let i = n - 2; i >= 0; i--) early[i] = Math.max(need[i], early[i + 1] - steep)
    table = late.map((v, i) => (v + early[i]) / 2)
    table.cell = cell
    lead = Math.max(0, need[Math.min(n - 1, Math.ceil((view + 40) / cell))] - lengthAt(view))
  }
  const lengthAt = y => {
    const i = clamp(y / table.cell, 0, table.length - 1.001), k = Math.floor(i)
    return table[k] + (table[k + 1] - table[k]) * (i - k)
  }
  function want(top) {
    // 首屏一開始就畫到底，往下滑時線尖慢慢收到畫面約四分之三的高度；最後一屏再放到底。
    const bottom = Math.max(1, page - view)
    const head = clamp(1 - top / (view * .9)), tail = clamp(1 - (bottom - top) / (view * .8))
    // 靜止的首屏：線要走出畫面下緣，看得出還沒完。這一段多出來的長度，往下滑時慢慢還掉。
    const line = lengthAt(top + view * (READ + (1 - READ) * Math.max(head, tail))) + lead * head
    return bottom - top < 6 ? total : line
  }
  function show(all) {
    main.forEach((strand, i) => paint(strand, clamp((at - starts[i]) / strand.goal.length_), all))
  }
  // 頁尾：自己穿過店名，最後的愛心慢慢停穩。
  const TIE = 2600
  function sew(all) {
    const t = clamp(tied / TIE), share = t < 1 ? 1 - (1 - t) ** 1.9 : 1
    paint(knot, share, all)
    const reach = share * (knot.line.length - 1)
    front.replaceChildren(...knot.over.flatMap(([a, b]) => {
      const to = Math.floor(Math.min(b, reach))
      if (to <= a) return []
      let d = 'M' + spot(knot.line[a])
      for (let k = a + 1; k <= to; k++) d += 'L' + spot(knot.line[k])
      return ['under', 'line'].map(name => {
        const path = document.createElementNS(NS, 'path')
        path.classList.add(name); path.setAttribute('d', d)
        return path
      })
    }))
  }
  // 服務區的愛心畫完時輕輕停一下（約 0.14 秒）再往下走；已經滑過頭就不停。
  const REST = 140
  function pause(goal, top, now) {
    const done = starts[2], tip = main[1].goal[main[1].goal.length - 1][1]
    if (at > done + 1 || goal <= done || rested < 0) return goal
    if (tip < top + view * .2) { rested = -1; return goal }
    if (at < done - 1) return done
    if (!rested) rested = now
    if (now - rested < REST) return done
    rested = -1
    return goal
  }
  const ask = () => { if (!frame && !still.matches) frame = requestAnimationFrame(tick) }
  function tick(now) {
    frame = 0
    const dt = last ? Math.min(.034, (now - last) / 1000) : .016
    last = now
    let busy = false
    if (morph) {
      const t = clamp((now - morph) / 460), k = 1 - (1 - t) ** 3
      for (const strand of strands) {
        if (!strand.from) continue
        strand.line = t < 1 ? strand.goal.map((p, i) => {
          const q = strand.from[i]
          return [q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k]
        }) : strand.goal
        if (strand !== knot) paint(strand, strand.shown, true)
        if (t === 1) strand.from = null
      }
      if (t < 1) busy = true; else morph = 0
    }
    const top = scrollY, aim = Math.max(at, want(top)), goal = pause(aim, top, now)
    // 大跳躍：畫面上方看不到的部分直接補上，畫面裡的照常長出來。
    const above = lengthAt(top - 220)
    if (at < above) at = above
    // 臨界阻尼：起步柔，停手慢慢停，不會衝過頭。
    const calm = begun ? 2 / .17 : 2 / .42, x = calm * dt, fade = 1 / (1 + x + .48 * x * x + .235 * x * x * x)
    const gap = at - goal, push = (speed + calm * gap) * dt
    speed = (speed - calm * push) * fade
    const next = goal + (gap + push) * fade
    if (goal - next < .3 && Math.abs(speed) < 8) { at = goal; speed = 0; begun = true; busy ||= aim > goal } else { at = Math.max(at, next); busy = true }
    if (top > view * .12) begun = true
    // 線每改一次就要多交一次畫面。桌機滑動中和進場踩同一拍，每秒 24 次；
    // 手機約 0.1 秒補一段，免得跟手指搶同一格。停手馬上恢復每格長。
    const due = stacked ? now - drawn > 95 : (window.beat?.(now) !== window.beat?.(drawn))
    if (!busy || now - moved > 90 || due) { show(); drawn = now }
    if (at >= total - 1 && tied < TIE && knot.tie.y + 40 < top + view) { tied += dt * 1000; sew(); busy = true }
    if (stacked && top < 2 && goal - at < 30) prepare() // 線尖已經在畫面下緣外
    if (busy) ask(); else last = 0
  }
  // 手機停在首屏時，先把畫面外的線畫到「影片剛離開畫面」本來就該有的長度。
  // 手指剛動、影片還在畫面上的那一段就不必更新線；這一筆在畫面下方，看不到它出現。
  function prepare() {
    const ready = Math.min(want(gone), starts[1] + main[1].goal.length_ * .5)
    if (at < ready) { at = ready; speed = 0; show() }
  }

  function layout() {
    const wide = W, { goals, marks } = plan()
    const had = strands[0].goal, smooth = had && wide === W && !still.matches && begun
    // 記住線尖在哪一股的哪裡，版面變了還在同一個地方。
    let k = 0, share = 0
    if (had) { while (k < 3 && at >= starts[k + 1]) k++; share = clamp((at - starts[k]) / main[k].goal.length_) }
    let moved = false
    strands.forEach((strand, i) => {
      const goal = goals[i]
      strand.from = null
      if (smooth && strand.shown) {
        const from = spread(carry(strand.line, anchors, marks), goal.length)
        if (from.some((p, j) => Math.abs(p[0] - goal[j][0]) + Math.abs(p[1] - goal[j][1]) > 1)) { strand.from = from; moved = true }
      }
      strand.goal = goal
      strand.line = strand.from || goal
      frameFor(strand, strand.line, goal)
    })
    anchors = marks
    page = document.documentElement.scrollHeight; view = innerHeight
    chart()
    if (had) at = starts[k] + share * main[k].goal.length_
    if (still.matches) { at = total; tied = TIE }
    morph = moved ? performance.now() : 0
    show(true)
    // 店名跟著頁尾走，不需要補間。
    knot.from = null; knot.line = knot.goal; if (tied) sew(true)
    ask()
  }

  /* ---------- 什麼時候動 ---------- */
  layout()
  // 尺寸變動的同一格就重算，線不會慢一格。
  let size = ''
  const sizes = new ResizeObserver(() => {
    const now = [document.documentElement.clientWidth, innerHeight, ...parts.map(el => el.offsetTop + ' ' + el.offsetHeight)].join()
    if (now !== size) { size = now; layout() }
  })
  const parts = ['#stage', '#film', '.opening', '.now', '#services', '.menu-list', '.menu-plan-list', '#plan-host', '#plan-coord', '#ask', '#message', '#faq', 'footer'].map(get).filter(Boolean)
  for (const el of parts) sizes.observe(el)
  addEventListener('resize', () => { if (innerHeight !== view) { view = innerHeight; page = document.documentElement.scrollHeight; ask() } })
  addEventListener('scroll', () => { moved = performance.now(); ask() }, { passive: true })
  still.addEventListener('change', layout)
  addEventListener('beforeprint', () => { at = total; tied = TIE; show(true); sew(true) })
  window.__thread = {
    get at() { return at }, get total() { return total }, get tied() { return tied / TIE }, get morphing() { return !!morph },
    get tip() { let k = 0; while (k < 3 && at >= starts[k + 1]) k++; const l = main[k].line; return l[Math.round(clamp((at - starts[k]) / main[k].goal.length_) * (l.length - 1))] },
    lines: () => strands.map(s => s.goal)
  }
})()
