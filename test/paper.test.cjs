// Paper mode geometry (src/geometry.ts): zoom floor, room for the floating bars, and content that follows its page.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-paper-')), 'geometry.cjs')
esbuild.buildSync({ entryPoints: [path.join(root, 'src/geometry.ts')], bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const { DEFAULT_BOARD, PAGE_GAP, clampViewport, pageIndexAt, pagePullStart, pageRect, pageZooms, paperSize, pullPastEnd, reflowPages } = require(outfile)

const a4 = { ...DEFAULT_BOARD, paper: 'A4' }
const land = { ...a4, landscape: true }
const pads = { top: 60, right: 8, bottom: 120, left: 8 }
const phone = { width: 390, height: 844 }
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`)

test('a phone opens at page width, and page width is also the smallest zoom', () => {
  const z = pageZooms(a4, phone, pads)
  near(z.width, (390 - 2 * 7.8) / 794)
  assert.equal(z.page, z.width)
})

test('a wide screen never magnifies the page, and can shrink until the whole page shows between the bars', () => {
  const z = pageZooms(a4, { width: 1180, height: 820 }, pads)
  assert.equal(z.width, 1)
  near(z.page, (820 - 180) / 1123)
})

test('zooming out below the floor comes back to it around the same middle', () => {
  const minZoom = 0.47
  const v = { ...phone, zoom: 0.1, scrollX: 1553, scrollY: 100 }
  const next = clampViewport({ ...a4, pageLast: 9 }, v, null, { pads, minZoom })
  assert.equal(next.zoom, minZoom)
  const midBefore = v.height / 2 / v.zoom - v.scrollY
  near(v.height / 2 / next.zoom - next.scrollY, midBefore, 0.5)
  assert.equal(clampViewport({ ...a4, pageLast: 9 }, { ...phone, ...next }, null, { pads, minZoom }), null)
})

test('the last page scrolls clear of the bottom bar, the first clear of the top bar', () => {
  const zoom = 0.47
  const last = pageRect(a4, 3)
  const end = clampViewport({ ...a4, pageLast: 3 }, { ...phone, zoom, scrollX: 0, scrollY: -9999 }, null, { pads })
  near((last.y + last.h + end.scrollY) * zoom, 844 - pads.bottom, 0.5)
  const start = clampViewport(a4, { ...phone, zoom: 1, scrollX: 0, scrollY: 9999 }, null, { pads })
  near(start.scrollY, pads.top, 0.5)
})

test('a page that fits the width does not wobble sideways', () => {
  const zoom = 0.47
  const xs = [-40, 0, 40].map((scrollX) => clampViewport(a4, { ...phone, zoom, scrollX, scrollY: 0 }, null, { pads }).scrollX)
  assert.equal(new Set(xs.map((x) => x.toFixed(3))).size, 1)
})

test('pulling counts only what goes past the end of the strip', () => {
  const v = { ...phone, zoom: 0.5, scrollX: -7, scrollY: -1123 }
  const next = clampViewport(a4, v, null, { pads })
  near(pullPastEnd(a4, v, next), (next.scrollY - v.scrollY) * 0.5)
  const up = { ...v, scrollY: 900 }
  assert.equal(pullPastEnd(a4, up, clampViewport(a4, up, null, { pads })), 0)
  assert.equal(pullPastEnd(a4, v, null), 0)
})

for (const flow of ['v', 'h']) {
  test(`a new pull during spring-back counts only its own distance (${flow})`, () => {
    const paper = { ...a4, pageLast: 3, flow }
    const axis = flow === 'h' ? 'scrollX' : 'scrollY'
    const end = clampViewport(paper, { ...phone, zoom: 0.5, scrollX: -9999, scrollY: -9999 }, null, { pads })
    const at = px => ({ ...phone, ...end, [axis]: end[axis] - px / end.zoom })
    const start = px => pagePullStart(paper, at(px), null, { pads })
    assert.equal(start(-4), null)
    assert.equal(start(-3), 0)
    assert.equal(start(0), 0)
    assert.equal(start(110), 110)
    assert.equal(pagePullStart(paper, at(110), null, { pads, minZoom: 1 }), null)
    for (const extra of [-30, 0, 40, 89, 90, 140]) {
      const v = at(110 + extra)
      near(pullPastEnd(paper, v, clampViewport(paper, v, null, { pads }), start(110)), Math.max(0, extra))
    }
  })
}

const el = (id, x, y, w = 50, h = 30, more = {}) => ({ id, type: 'rectangle', x, y, width: w, height: h, strokeWidth: 2, ...more })
const apply = (els, moves) => els.map((e) => ({ ...e, ...moves.get(e.id) }))
const pagesOf = (s, els) => els.map((e) => pageIndexAt(s, e.x, e.y))

test('turning the paper keeps every element on its own page and inside it', () => {
  const stride = 1123 + PAGE_GAP
  const els = [el('top0', 40, 60), el('foot0', 600, 1070), el('top2', 40, 2 * stride + 60), el('foot2', 40, 2 * stride + 1080)]
  const { moves, shrunk } = reflowPages(a4, land, els)
  const after = apply(els, moves)
  assert.deepEqual(pagesOf(land, after), [0, 0, 2, 2])
  for (const e of after) {
    const r = pageRect(land, pageIndexAt(land, e.x, e.y))
    assert.ok(e.x >= r.x && e.y >= r.y && e.x + e.width <= r.x + r.w + 0.01 && e.y + e.height <= r.y + r.h + 0.01, e.id)
  }
  assert.deepEqual([...shrunk.keys()], [0, 2])
})

test('a page that already fits is only moved, and turning back restores a shrunk one', () => {
  const stride = 1123 + PAGE_GAP
  const els = [el('a', 40, 60), el('b', 40, stride + 60), el('c', 40, stride + 1050)]
  const there = reflowPages(a4, land, els)
  const mid = apply(els, there.moves)
  assert.equal(there.moves.has('a'), false)
  assert.ok(mid[2].strokeWidth < 2)
  const back = apply(mid, reflowPages(land, a4, mid, there.shrunk).moves)
  back.forEach((e, i) => { for (const k of ['x', 'y', 'width', 'height', 'strokeWidth']) near(e[k], els[i][k], 1e-6) })
})

test('without the remembered ratio nothing is ever enlarged', () => {
  const small = [el('a', 40, 60)]
  assert.equal(reflowPages({ ...a4, paper: 'A5' }, a4, small).moves.size, 0)
})

test('strokes scale with their points, and what stuck out of the page does not shrink the rest', () => {
  const stroke = el('s', 100, 900, 200, 200, { type: 'freedraw', points: [[0, 0], [200, 200]] })
  const { moves } = reflowPages(a4, land, [stroke])
  const k = moves.get('s').width / 200
  assert.deepEqual(moves.get('s').points[1], [200 * k, 200 * k])
  const long = el('l', 100, 100, 20, 3000)
  const m = reflowPages(a4, land, [long]).moves.get('l')
  near(m.width / 20, paperSize(land).h / paperSize(a4).h, 1e-9)
})

test('a group, a frame and a labelled shape move as one', () => {
  const below = 1123 + PAGE_GAP
  const sets = [
    [el('box', 10, 1080, 80, 90, { groupIds: ['g'] }), el('mate', 10, below + 20, 10, 10, { groupIds: ['g'] })],
    [el('shape', 200, 1100, 60, 90), el('label', 210, below + 5, 40, 20, { type: 'text', containerId: 'shape', fontSize: 20 })],
    [el('frame', 400, 1000, 100, 200, { type: 'frame' }), el('kid', 410, below + 2, 10, 10, { frameId: 'frame' })],
    // Two inner groups under one outer group, met on both pages
    [el('n1', 10, 1080, 9, 9, { groupIds: ['in1', 'out'] }), el('n2', 10, below + 20, 9, 9, { groupIds: ['in2', 'out'] }), el('n3', 40, below + 20, 9, 9, { groupIds: ['in2', 'out'] })],
    // A grouped frame whose child names only the frame
    [el('gf', 400, 1000, 100, 200, { type: 'frame', groupIds: ['g2'] }), el('gkid', 410, below + 2, 10, 10, { frameId: 'gf' }), el('gmate', 10, below + 9, 10, 10, { groupIds: ['g2'] })],
  ]
  for (const els of sets) {
    const after = apply(els, reflowPages(a4, { ...a4, flow: 'h' }, [...els, el('far', 10, 3 * below + 50)]).moves)
    const shift = els.map((e, i) => [after[i].x - e.x, after[i].y - e.y].join())
    assert.equal(new Set(shift).size, 1, els[0].id)
  }
})

test('a rotated shape ends up inside the page, corners included', () => {
  const e = el('r', 700, 1070, 50, 30, { angle: Math.PI / 4 })
  const m = { ...e, ...reflowPages(a4, land, [e]).moves.get('r') }
  const half = ((m.width + m.height) * Math.SQRT1_2) / 2
  assert.ok(m.y + m.height / 2 + half <= paperSize(land).h + 0.01, `${m.y + m.height / 2 + half}`)
})

test('deleted elements stay where they are and count for nothing', () => {
  const { moves } = reflowPages(a4, land, [el('a', 40, 60), el('gone', 40, 1080, 50, 30, { isDeleted: true })])
  assert.equal(moves.size, 0)
})

test('a view without a usable zoom is left alone', () => {
  for (const zoom of [0, -1, NaN]) assert.equal(clampViewport(a4, { ...phone, zoom, scrollX: 0, scrollY: 0 }, null, { pads }), null)
})
