// Zoom writing (src/zoomWrite.ts): where the enlarged patch opens, and where it goes as the writer moves on.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-zoom-')), 'zoom.cjs')
esbuild.buildSync({ stdin: { contents: "export * from './src/zoomWrite'; export * from './src/geometry'", resolveDir: root, loader: 'ts' }, bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const { DEFAULT_BOARD, PAPERS, PAPER_KINDS, advance, homeSpot, keepOnPage, lineStep, newLine, openingSpot, paperSize, regionSize } = require(outfile)

const lined = { ...DEFAULT_BOARD, ...PAPERS.lined, paper: 'A4' }
const phone = { width: 390, height: 206 }
const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`)

test('A4 on a phone shows 340 of the page, in the shape of the pad', () => {
  const r = regionSize(lined, phone, true)
  near(r.w, 340)
  near(r.w / r.h, 390 / 206, 0.001)
  near(regionSize(lined, { width: 820, height: 206 }, false).w, 420)
})

test('every paper and every pad shows at least two lines and never more than the page', () => {
  for (const paper of ['A4', 'A5', 'B5', '390x700']) for (const landscape of [false, true]) for (const kind of PAPER_KINDS) {
    const s = { ...DEFAULT_BOARD, ...PAPERS[kind], paper, landscape }
    for (const pad of [phone, { width: 820, height: 206 }, { width: 1900, height: 206 }]) {
      const r = regionSize(s, pad, pad.width < 500)
      assert.ok(r.w <= paperSize(s).w + 1e-6, `${paper} ${kind} ${r.w}`)
      if (r.w < paperSize(s).w - 1e-6) assert.ok(r.h >= 2 * lineStep(s) - 1e-6, `${paper} ${kind} ${pad.width}: ${r.h} for lines of ${lineStep(s)}`)
    }
  }
})

test('a new line follows the ruling of the paper', () => {
  assert.equal(lineStep(lined), 32)
  assert.equal(lineStep({ ...lined, ...PAPERS.grid }), 40)
  assert.equal(lineStep({ ...lined, ...PAPERS.dots }), 24)
  near(lineStep({ ...lined, ...PAPERS.blank }), 32)
})

test('writing stays put until the pen is well to the right, then moves half a patch, then to a new line', () => {
  const size = regionSize(lined, phone, true)
  const at = { ...homeSpot(lined), ...size }
  assert.equal(advance(lined, at, at.x + 200), 'stay')
  const next = advance(lined, at, at.x + 300)
  near(next.x, at.x + 170)
  assert.equal(next.y, at.y)
  const third = advance(lined, { ...next, ...size }, next.x + 300)
  const wrapped = advance(lined, { ...third, ...size }, third.x + 300)
  assert.deepEqual(wrapped, { x: at.x, y: at.y + 32 })
})

test('the last line of the page has no line after it', () => {
  const size = regionSize(lined, phone, true)
  const page = paperSize(lined)
  assert.equal(newLine(lined, { x: 92, y: page.h - size.h - 10, ...size }), null)
  assert.ok(newLine(lined, { x: 92, y: page.h - size.h - 40, ...size }))
})

test('it opens at the top of a blank page and under what is already written', () => {
  const size = regionSize(lined, phone, true)
  assert.deepEqual(openingSpot(lined, size, null), homeSpot(lined))
  const spot = openingSpot(lined, size, 300)
  assert.ok(spot.y >= 300 && spot.y < 332 && (spot.y - homeSpot(lined).y) % 32 === 0)
  assert.ok(openingSpot(lined, size, 5000).y + size.h <= paperSize(lined).h)
})

test('Cornell paper starts right of the cue column', () => {
  const s = { ...lined, ...PAPERS.cornell }
  assert.ok(homeSpot(s).x > paperSize(s).w * 0.265)
})

test('a place from another page is brought back onto this paper', () => {
  for (const paper of Object.keys(PAPERS)) for (const landscape of [false, true]) {
    const s = { ...DEFAULT_BOARD, paper, landscape, gridH: 32 }
    const page = paperSize(s)
    if (!page) continue
    const size = regionSize(s, { width: 1180, height: 222 }, false)
    const at = keepOnPage(s, size, { x: 5000, y: 5000 })
    assert.ok(at.x < page.w && at.x >= 0, paper)
    assert.ok(at.y === 0 || at.y + size.h <= page.h + 1e-6, paper)
    assert.deepEqual(keepOnPage(s, size, homeSpot(s)), homeSpot(s))
  }
})
