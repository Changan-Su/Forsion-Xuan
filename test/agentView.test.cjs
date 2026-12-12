// agentView (src/agentView.ts): when an agent write moves the open board's camera. The wiring in the real canvas
// (ExcalidrawCanvas showAgentWrite) is covered by Genesis `npm run check:boardagentui`.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-agentview-')), 'agentView.cjs')
esbuild.buildSync({ entryPoints: [path.join(root, 'src/agentView.ts')], bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const { fitAgentWrite, fitCamera, sceneBoxOf } = require(outfile)

const el = (id, x, y, w = 100, h = 50, isDeleted = false) => ({ id, x, y, w, h, isDeleted })
const bounds = (elements) => [
  Math.min(...elements.map(e => e.x)), Math.min(...elements.map(e => e.y)),
  Math.max(...elements.map(e => e.x + e.w)), Math.max(...elements.map(e => e.y + e.h)),
]
const home = { scrollX: 0, scrollY: 0, zoom: 1 }
const canvas = { left: 0, top: 0, width: 1000, height: 600 }
const area = { left: 24, top: 120, width: 952, height: 400 }

function write(state, before, after, options = {}) {
  return fitAgentWrite(state, { agentTurn: 'turn', before, after, current: home, canvas, safe: area, bounds, ...options })
}

test('empty board: everything the write added is a target', () => {
  const after = [el('a', 0, 0), el('b', 1500, 0)]
  assert.deepEqual([...write(null, [], after).state.ids], ['a', 'b'])
})

test('existing content anywhere on the canvas prevents following for the whole turn, even after deletion', () => {
  const before = [el('old', 200, 10)] // visible in the toolbar band, outside the safe area
  const after = [...before, el('new', 5000, 5000)]
  const first = write(null, before, after)
  assert.equal(first.camera, null)
  const cleared = write(first.state, after, [])
  const next = [el('next', 3000, 0)]
  assert.equal(write(cleared.state, [], next).camera, null)
  assert.ok(write(cleared.state, [], next, { agentTurn: 'another' }).camera)
})

test('existing content only off screen (or deleted): the new elements are the targets', () => {
  const before = [el('far', 9000, 9000), el('gone', 10, 10, 100, 50, true)]
  const after = [...before, el('new', 100, 100)]
  assert.deepEqual([...write(null, before, after).state.ids], ['new'])
})

test('updates and deletes before the first addition leave the decision open', () => {
  const before = [el('a', 100, 200)]
  const moved = [el('a', 9100, 9000)]
  const deleted = [{ ...moved[0], isDeleted: true }]
  const update = write(null, before, moved)
  const remove = write(update.state, moved, deleted)
  assert.equal(update.camera, null)
  assert.equal(remove.camera, null)
  assert.ok(write(remove.state, deleted, moved).camera)
})

test('same turn: the second write fits both the first row and a distant right node below the toolbar', () => {
  const left = [el('a', 0, 0), el('b', 150, 0)]
  const first = write(null, [], left)
  assert.equal(first.camera.zoom, 1)
  const both = [...left, el('c', 1804, 0)]
  assert.ok(sceneBoxOf(area, first.camera)[2] < 1804)
  const second = write(first.state, left, both, { current: first.camera })
  assert.ok(second.camera, 'the first row must not block the second fit')
  assert.equal(second.camera.zoom, 0.5)
  assert.deepEqual(sceneBoxOf(area, second.camera), [0, -375, 1904, 425])
})

test('a first batch already in the safe area starts following, and a fully visible union stays put', () => {
  const a = [el('a', 100, 200)]
  const first = write(null, [], a)
  assert.equal(first.camera, null)
  const ab = [...a, el('b', 400, 200)]
  const second = write(first.state, a, ab)
  assert.equal(second.camera, null)
  const abc = [...ab, el('c', 1900, 200)]
  assert.deepEqual(write(second.state, ab, abc).camera, fitCamera(bounds(abc), area, home))
})

test('rounding at a fitted edge does not issue the same camera update again', () => {
  const a = [el('a', 0, 0, 1051)]
  const first = write(null, [], a)
  const inside = [...a, el('b', 100, 0)]
  assert.equal(write(first.state, a, inside, { current: first.camera }).camera, null)
})

test('an oversized union keeps the last camera and follows a later move back into range', () => {
  const a = [el('a', 0, 0)]
  const first = write(null, [], a)
  const wide = [...a, el('b', 9421, 0)] // one scene pixel beyond the width at 10%
  const skipped = write(first.state, a, wide, { current: first.camera })
  assert.equal(skipped.camera, null)
  assert.deepEqual(skipped.state.camera, first.camera)
  const exact = [...a, el('b', 9420, 0)]
  const resumed = write(skipped.state, wide, exact, { current: first.camera })
  assert.equal(resumed.camera.zoom, 0.1)
  assert.deepEqual(resumed.camera, fitCamera(bounds(exact), area, first.camera))
})

test('even an oversized first write tracks its elements without moving the camera', () => {
  const tall = [el('a', 0, 0), el('b', 0, 4000)]
  const first = write(null, [], tall)
  assert.equal(first.camera, null)
  assert.deepEqual(first.state.camera, home)
  const shorter = [tall[0], el('b', 0, 900)]
  assert.deepEqual(write(first.state, tall, shorter).camera, fitCamera(bounds(shorter), area, home))
})

test('panning or zooming ends following even if the user later returns to the recorded camera', () => {
  const a = [el('a', 0, 0)]
  const first = write(null, [], a)
  const ab = [...a, el('b', 2000, 0)]
  for (const change of [{ scrollX: 12 }, { scrollY: -20 }, { zoom: 0.9 }]) {
    const second = write(first.state, a, ab, { current: { ...first.camera, ...change } })
    assert.equal(second.camera, null)
    assert.equal(write(second.state, ab, [...ab, el('c', 4000, 0)], { current: first.camera }).camera, null)
  }
  const drift = { ...first.camera, scrollX: first.camera.scrollX + 1e-9, zoom: first.camera.zoom - 1e-9 }
  assert.ok(write(first.state, a, ab, { current: drift }).camera)
})

test('a new turn or chat undo checks the view again instead of inheriting the previous targets', () => {
  const a = [el('a', 0, 0)]
  const first = write(null, [], a)
  const ab = [...a, el('b', 2000, 0)]
  for (const agentTurn of ['another', 'turn:undo']) {
    assert.equal(write(first.state, a, ab, { current: first.camera, agentTurn }).camera, null)
    const current = { ...home, scrollY: 1000 }
    assert.deepEqual(write(first.state, a, ab, { current, agentTurn }).camera, fitCamera(bounds([ab[1]]), area, current))
  }
})

test('use live geometry on update-only writes and exclude deletions and unrelated additions', () => {
  const a = [el('a', 100, 200), el('b', 300, 200)]
  const first = write(null, [], a)
  const before = [...a, el('unrelated', -6000, 200)]
  const moved = [el('a', 1800, 200), a[1], before[2]]
  const second = write(first.state, before, moved)
  assert.deepEqual(second.camera, fitCamera([300, 200, 1900, 250], area, home))
  const after = [moved[0], { ...a[1], isDeleted: true }, before[2], el('c', 2752, 200)]
  const third = write(second.state, moved, after, { current: second.camera })
  assert.deepEqual(third.camera, fitCamera([1800, 200, 2852, 250], area, second.camera))
})

test('a guard keeps the recorded camera and collects additions for the next unguarded write', () => {
  const a = [el('a', 0, 0)]
  const first = write(null, [], a)
  const ab = [...a, el('b', 2000, 0)]
  const guarded = write(first.state, a, ab, { safe: null, current: { ...first.camera, scrollY: 50 } })
  assert.equal(guarded.camera, null)
  const abc = [...ab, el('c', 200, 0)]
  const resumed = write(guarded.state, ab, abc, { current: first.camera })
  assert.deepEqual(resumed.camera, fitCamera(bounds(abc), area, first.camera))
})

test('a guarded first addition cannot start following later in the same turn', () => {
  const a = [el('a', 2000, 0)]
  const guarded = write(null, [], a, { safe: null })
  assert.equal(guarded.camera, null)
  assert.equal(write(guarded.state, a, [...a, el('b', 4000, 0)]).camera, null)
})

test('fitCamera: content under the toolbar band moves below it at 100%', () => {
  const cam = fitCamera([0, 0, 600, 60], area, home)
  assert.equal(cam.zoom, 1)
  const box = sceneBoxOf(area, cam)
  assert.ok(box[0] <= 0 && box[1] <= 0 && box[2] >= 600 && box[3] >= 60, JSON.stringify(box))
})

test('fitCamera: wide content zooms out to fit, never in past 100%', () => {
  const wide = fitCamera([0, 0, 1904, 60], area, home)
  assert.equal(wide.zoom, 0.5)
  const tiny = fitCamera([5000, 5000, 5010, 5010], area, home)
  assert.equal(tiny.zoom, 1)
})

test('fitCamera: already fully visible in the unobstructed area → null', () => {
  assert.equal(fitCamera([100, 200, 300, 300], area, home), null)
})
