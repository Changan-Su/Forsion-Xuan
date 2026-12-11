// boardSelectionRef (src/boardSelection.ts): what the right-click "Send to Tangu" item hands the host.
// The menu itself on the real canvas is covered by `npm run smoke:agent` (section "send to agent").
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-selection-')), 'selection.cjs')
esbuild.buildSync({ entryPoints: [path.join(root, 'src/boardSelection.ts')], bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const { boardSelectionRef, hasSelection } = require(outfile)

const el = (o) => ({ x: 0, y: 0, width: 10, height: 10, angle: 0, isDeleted: false, boundElements: null, ...o })
const sel = (...ids) => Object.fromEntries(ids.map((id) => [id, true]))

const rect = el({ id: 'r', type: 'rectangle', x: 0, y: 0, width: 100, height: 50, boundElements: [{ id: 'rl', type: 'text' }, { id: 'a', type: 'arrow' }] })
const rectLabel = el({ id: 'rl', type: 'text', x: 20, y: 15, width: 60, height: 20, text: 'Log\nin', originalText: 'Log in', containerId: 'r' })
// Arrow label found through containerId alone (boundElements missing on the arrow); points go left and up from x / y.
const arrow = el({ id: 'a', type: 'arrow', x: 300, y: 200, width: 100, height: 40, points: [[0, 0], [-100, -40]] })
const arrowLabel = el({ id: 'al', type: 'text', x: 230, y: 170, width: 20, height: 20, text: 'yes', originalText: 'yes', containerId: 'a' })
const frame = el({ id: 'f', type: 'frame', x: -50, y: -50, width: 10, height: 10, name: ' Phase 1 ' })
const bare = el({ id: 'fr', type: 'frame', x: 0, y: 0, name: null })
const free = el({ id: 't', type: 'text', x: 500, y: 0, width: 40, height: 20, text: 'wrapped\ntext', originalText: 'wrapped text', containerId: null })
const ink = el({ id: 'd', type: 'freedraw', x: 0, y: 400, width: 5, height: 5, points: [[0, 0], [5, 5]] })
const scene = [frame, rect, rectLabel, arrow, arrowLabel, free, ink, bare]

test('nothing (live) selected → null', () => {
  assert.equal(hasSelection(scene, {}), false)
  assert.equal(hasSelection([{ ...rect, isDeleted: true }], sel('r')), false)
  assert.equal(hasSelection(scene, sel('d')), true)
  assert.equal(boardSelectionRef(scene, {}), null)
  assert.equal(boardSelectionRef(scene, { r: false }), null)
  assert.equal(boardSelectionRef([{ ...rect, isDeleted: true }], sel('r')), null)
})

test('a shape carries its label; a stray bound-text id folds into its container', () => {
  const only = boardSelectionRef(scene, sel('r'))
  assert.deepEqual(only.elements, [{ id: 'r', type: 'rectangle', text: 'Log in' }])
  assert.deepEqual(only.bounds, { x: 0, y: 0, width: 100, height: 50 })
  assert.deepEqual(boardSelectionRef(scene, sel('rl')).elements, only.elements)
  assert.deepEqual(boardSelectionRef(scene, sel('r', 'rl')).elements, only.elements)
})

test('arrow label via containerId, box from points (an arrow label never widens it)', () => {
  const r = boardSelectionRef(scene, sel('a'))
  assert.deepEqual(r.elements, [{ id: 'a', type: 'arrow', text: 'yes' }])
  assert.deepEqual(r.bounds, { x: 200, y: 160, width: 100, height: 40 })
  const stale = { ...arrowLabel, x: 900, y: 900 }
  assert.deepEqual(boardSelectionRef([arrow, stale], sel('a')).bounds, r.bounds)
})

test('an overflowing shape label widens the box; rounding is outward; a flat line has height 0', () => {
  const box = el({ id: 'b', type: 'rectangle', x: 0.4, y: 0.6, width: 50, height: 20, boundElements: [{ id: 'bl', type: 'text' }] })
  const wide = el({ id: 'bl', type: 'text', x: -20, y: 2, width: 90.2, height: 16, text: 'long label', containerId: 'b' })
  assert.deepEqual(boardSelectionRef([box, wide], sel('b')).bounds, { x: -20, y: 0, width: 91, height: 21 })
  const flat = el({ id: 'h', type: 'line', x: 10, y: 5, width: 100, height: 0, points: [[0, 0], [100, 0]] })
  assert.deepEqual(boardSelectionRef([flat], sel('h')).bounds, { x: 10, y: 5, width: 100, height: 0 })
})

test('frames give their name (not their children); free text its unwrapped text; ink has no text', () => {
  const r = boardSelectionRef(scene, sel('f', 't', 'd', 'fr'))
  assert.deepEqual(r.elements, [
    { id: 'f', type: 'frame', text: 'Phase 1' },
    { id: 't', type: 'text', text: 'wrapped text' },
    { id: 'd', type: 'freedraw' },
    { id: 'fr', type: 'frame' },
  ])
})

test('scene order, one box around everything', () => {
  const r = boardSelectionRef(scene, sel('t', 'r', 'f'))
  assert.deepEqual(r.elements.map((e) => e.id), ['f', 'r', 't'])
  assert.deepEqual(r.bounds, { x: -50, y: -50, width: 590, height: 100 })
})

test('rotation widens the box; text is trimmed and capped; blank text is dropped', () => {
  const turned = el({ id: 'q', type: 'rectangle', x: 0, y: 0, width: 100, height: 20, angle: Math.PI / 2 })
  assert.deepEqual(boardSelectionRef([turned], sel('q')).bounds, { x: 40, y: -40, width: 20, height: 100 })
  const long = el({ id: 'L', type: 'text', text: 'x'.repeat(5000) })
  assert.equal(boardSelectionRef([long], sel('L')).elements[0].text.length, 1000)
  const blank = el({ id: 'B', type: 'text', text: '  \n ', originalText: '  \n ' })
  assert.deepEqual(boardSelectionRef([blank], sel('B')).elements, [{ id: 'B', type: 'text' }])
})

test('ids named like Object.prototype members count only with an own `true` entry', () => {
  const ctor = el({ id: 'constructor', type: 'text', text: 'not selected', originalText: 'not selected' })
  const proto = el({ id: '__proto__', type: 'text', x: 50, text: 'nor this', originalText: 'nor this' })
  const box = el({ id: 'o', type: 'rectangle', x: 100 })
  const s = [ctor, proto, box]
  assert.equal(hasSelection(s, {}), false)
  assert.equal(boardSelectionRef(s, {}), null)
  assert.deepEqual(boardSelectionRef(s, sel('o')).elements, [{ id: 'o', type: 'rectangle' }])
  // An inherited entry on a selection record with a prototype chain does not count either.
  assert.equal(hasSelection(s, Object.create({ o: true })), false)
  // A selection that really names them still works.
  assert.deepEqual(boardSelectionRef(s, sel('constructor')).elements, [{ id: 'constructor', type: 'text', text: 'not selected' }])
})
