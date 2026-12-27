// Turning notebook pages (src/book.ts): what a drag shows, where it goes on release, and when the wheel turns.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-book-')), 'book.cjs')
esbuild.buildSync({ stdin: { contents: "export * from './src/book'; export * from './src/geometry'", resolveDir: root, loader: 'ts' }, bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const { DEFAULT_BOARD, PAPERS, PAPER_KINDS, bookView, clampViewport, createWheelTurner, isPaper, clampStrip, landing, pageZooms, paperKind, paperSize, startSwipe, stripHead, stripMain, stripPages, stripView, swipeEnd, swipeTo } = require(outfile)

const a4 = bookView({ ...DEFAULT_BOARD, paper: 'A4', flow: 'h', pageFirst: -2, pageLast: 5 })
const pads = { top: 60, right: 8, bottom: 100, left: 8 }
const phone = { width: 390, height: 844 }
const all = { prev: true, next: true, pullable: false }
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`)
const fit = pageZooms(a4, phone, pads).width
const at = landing(a4, phone, pads, fit)
const drag = (from, dx, dy, has = all, s = a4, view = phone) => {
  let w = startSwipe(s, view, pads, pageZooms(s, view, pads).page, from)
  let r
  for (const k of [0.1, 0.4, 1]) { r = swipeTo(s, view, pads, w, dx * k, dy * k, has); w = r.swipe }
  return r
}

test('a notebook page ignores the flow and page count its file may carry', () => {
  assert.deepEqual([a4.flow, a4.pageFirst, a4.pageLast], ['v', 0, 0])
})

test('a page lands centred, and a zoomed one lands on the side it came from', () => {
  assert.equal(clampViewport(a4, { ...phone, ...at }, null, { pads }), null)
  near((at.scrollX + 397) * at.zoom, 195, 0.5)
  const big = 1.5
  near(landing(a4, phone, pads, big, 'left').scrollX * big, 8, 0.5)
  near((landing(a4, phone, pads, big, 'right').scrollX + 794) * big, 390 - 8, 0.5)
  near((landing(a4, phone, pads, big, 'left', true).scrollY + 1123) * big, 844 - 100, 0.5)
})

test('a sideways drag keeps the page level and shows the neighbour by as much as the finger moved', () => {
  const r = drag(at, -120, 30)
  assert.equal(r.swipe.axis, 'x')
  near(r.off, -120)
  near(r.camera.scrollY, at.scrollY)
  near((r.camera.scrollX - at.scrollX) * fit, -120)
})

test('an up-and-down drag never moves the page sideways', () => {
  const r = drag(at, 30, -200)
  assert.equal(r.swipe.axis, 'y')
  assert.equal(r.off, 0)
  near(r.camera.scrollX, at.scrollX)
})

test('the first and last page push back', () => {
  near(drag(at, 100, 0, { prev: false, next: true, pullable: false }).off, 30)
  near(drag(at, -100, 0, { prev: true, next: false, pullable: false }).off, -30)
  near(drag(at, -100, 0, { prev: true, next: false, pullable: true }).off, -75)
})

test('a zoomed page pans first; only a drag that starts at its edge goes on to the next page', () => {
  const zoom = 1.5
  const left = landing(a4, phone, pads, zoom, 'left')
  const across = drag(left, -2000, 0)
  assert.equal(across.off, 0)
  near((across.camera.scrollX + 794) * zoom, 390 - 8, 0.5)
  const edge = landing(a4, phone, pads, zoom, 'right')
  assert.equal(drag(edge, -40, 0).off, 0)
  near(drag(edge, -146, 0).off, -100, 0.5)
})

test('release: far enough or flung turns, a fling never adds a page', () => {
  assert.equal(swipeEnd(-100, 0, 390, all), 1)
  assert.equal(swipeEnd(100, 0, 390, all), -1)
  assert.equal(swipeEnd(-40, 0, 390, all), 0)
  assert.equal(swipeEnd(-40, -0.6, 390, all), 1)
  assert.equal(swipeEnd(-40, 0.6, 390, all), 0)
  const last = { prev: true, next: false, pullable: true }
  assert.equal(swipeEnd(-40, -2, 390, last), 0)
  assert.equal(swipeEnd(-100, 0, 390, last), 'add')
  assert.equal(swipeEnd(-100, 0, 390, { ...last, pullable: false }), 0)
  assert.equal(swipeEnd(200, 2, 390, { prev: false, next: true, pullable: false }), 0)
})

test('the wheel reads the page first, then turns; one burst turns one page', () => {
  const turn = createWheelTurner()
  const go = (dy, now, edge) => turn({ dx: 0, dy, now, atTop: edge === 'top', atBottom: edge === 'bottom', fits: true })
  assert.equal(go(100, 0, null), null)
  assert.equal(go(100, 16, 'bottom'), 0)
  assert.equal(go(100, 32, 'bottom'), 0)
  assert.equal(go(100, 48, 'bottom'), 0)
  assert.equal(go(100, 64, 'bottom'), 1)
  assert.equal(go(100, 80, 'top'), 0, 'what is left of the burst does nothing')
  assert.equal(go(100, 400, 'bottom'), 1, 'after a rest one notch is enough')
  assert.equal(go(-100, 900, 'top'), -1)
})

test('a trackpad swipe sideways turns once', () => {
  const turn = createWheelTurner()
  const go = (dx, now, fits = true) => turn({ dx, dy: 1, now, atTop: true, atBottom: false, fits })
  assert.deepEqual([go(30, 0), go(40, 16), go(40, 32), go(40, 48)], [0, 1, 0, 0])
  assert.equal(go(40, 1000, false), null)
})

test('the five papers are told apart, and each has lines an older version can draw', () => {
  for (const k of PAPER_KINDS) assert.equal(paperKind({ ...a4, ...PAPERS[k] }), k)
  assert.equal(paperKind({ ...a4, gridH: 40 }), 'lined')
  assert.ok(PAPERS.dots.gridH && PAPERS.dots.gridV && PAPERS.cornell.gridH)
})

test('a custom size is a paper; nonsense is not', () => {
  assert.deepEqual(paperSize({ ...a4, paper: '820x1140' }), { w: 820, h: 1140 })
  assert.deepEqual(paperSize({ ...a4, paper: '820x1140', landscape: true }), { w: 1140, h: 820 })
  for (const bad of ['1x1', '99999x10', '820', 'A9', '820x', 'toString', null]) assert.equal(isPaper(bad), false, String(bad))
  assert.equal(paperSize({ ...a4, paper: 'A9' }), null)
})

// ── The strip: every page above one another ──
const strip = (papers, current) => stripPages(papers.length, current, { ...a4, ...papers[current] }, (i) => papers[i] && { ...a4, ...papers[i] })
const screen = { width: 1280, height: 820 }
const room = { top: 70, right: 24, bottom: 60, left: 24 }

test('strip: pages share one axis, one gap, and the current page is the origin', () => {
  const pages = strip([{}, { paper: 'A5', landscape: true }, { paper: 'B5' }], 1)
  assert.deepEqual([pages[1].x, pages[1].y], [0, 0])
  for (const p of pages) near(p.x + p.w / 2, pages[1].w / 2)
  for (let i = 1; i < pages.length; i++) near(pages[i].y - pages[i - 1].y - pages[i - 1].h, 48)
})

test('strip: a page whose paper arrives late never moves the current one', () => {
  const late = stripPages(3, 2, a4, () => null)
  const known = stripPages(3, 2, a4, (i) => (i === 0 ? { ...a4, paper: 'A5' } : a4))
  assert.deepEqual([late[2], late[1]], [known[2], known[1]])
  assert.notEqual(late[0].y, known[0].y)
})

test('strip: the page that fills most of the screen wins, a tie stays put', () => {
  const pages = strip([{}, {}, {}], 0)
  const main = (scrollY) => stripMain(pages, screen, room, { scrollX: 0, scrollY, zoom: 1 }, 0)
  assert.deepEqual([main(70), main(-1000)], [0, 1])
  // Two short pages, both wholly on screen
  const small = strip([{ paper: '400x200' }, { paper: '400x200' }], 1)
  assert.deepEqual([0, 1].map((now) => stripMain(small, screen, room, { scrollX: 0, scrollY: 400, zoom: 1 }, now)), [0, 1])
})

test('strip: resting between two pages is allowed, leaving the strip is not', () => {
  const pages = strip([{}, {}, {}], 1)
  const between = { scrollX: (1280 - pages[0].w) / 2, scrollY: -pages[1].h + 300, zoom: 1 }
  assert.deepEqual(clampStrip(pages, screen, room, between), between)
  near(clampStrip(pages, screen, room, { ...between, scrollY: 1e6 }).scrollY, stripHead(pages[0], screen, room, 1))
  const last = pages.at(-1)
  near(last.y + last.h + clampStrip(pages, screen, room, { ...between, scrollY: -1e6 }).scrollY, 820 - 60)
})

test('strip: a page that fits rests where turning rests, first and last alike', () => {
  const pages = strip([{}, {}], 0)
  const zoom = 0.4
  const one = clampViewport(a4, { ...screen, zoom, scrollX: 0, scrollY: 1e6 }, null, { pads: room })
  near(clampStrip(pages, screen, room, { zoom, scrollX: 0, scrollY: 1e6 }).scrollY, one.scrollY)
  near(clampStrip(pages, screen, room, { zoom, scrollX: 0, scrollY: -1e6 }).scrollY + pages[1].y, one.scrollY)
})

test('strip: sideways a page that fits is centred, a wider one reaches both edges', () => {
  const pages = strip([{}, { paper: 'A5' }], 0)
  const x = (scrollX, zoom, across) => clampStrip(pages, screen, room, { scrollX, scrollY: 0, zoom }, 0, across).scrollX
  for (const from of [-1e6, 0, 1e6]) near(x(from, 1), (1280 - pages[0].w) / 2)
  near(x(1e6, 3) * 3, room.left)
  near((x(-1e6, 3) + pages[0].w) * 3, 1280 - room.right)
  // At rest the narrower page has its own edges
  near((x(1e6, 3, 1) + pages[1].x) * 3, room.left)
  near((x(-1e6, 3, 1) + pages[1].x + pages[1].w) * 3, 1280 - room.right)
})

test('strip: zooming out stops at the limit and keeps the middle of the screen', () => {
  const pages = strip([{}, {}, {}], 1)
  const from = { scrollX: 0, scrollY: 1500, zoom: 0.2 }
  const to = clampStrip(pages, screen, room, from, 0.5)
  assert.equal(to.zoom, 0.5)
  near(820 / 2 / 0.2 - from.scrollY, 820 / 2 / 0.5 - to.scrollY)
})

test('strip: the same view, seen from another page and back', () => {
  const papers = [{}, { paper: 'A5', landscape: true }, {}]
  const from = { scrollX: 12.25, scrollY: -987.5, zoom: 0.73 }
  const there = stripView(strip(papers, 0)[2], from)
  const back = stripView(strip(papers, 2)[0], { scrollX: there.x, scrollY: there.y, zoom: there.z })
  near(back.x, from.scrollX, 1e-9)
  near(back.y, from.scrollY, 1e-9)
})
