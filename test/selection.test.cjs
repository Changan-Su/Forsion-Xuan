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
const { boardSelectionRef } = require(outfile)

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

test('arrow label via containerId, box from points (and the label)', () => {
  const r = boardSelectionRef(scene, sel('a'))
  assert.deepEqual(r.elements, [{ id: 'a', type: 'arrow', text: 'yes' }])
  assert.deepEqual(r.bounds, { x: 200, y: 160, width: 100, height: 40 })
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
