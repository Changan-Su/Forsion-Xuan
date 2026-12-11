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
const { agentFitTargets, fitCamera, sceneBoxOf } = require(outfile)

const el = (id, x, y, w = 100, h = 50, isDeleted = false) => ({ id, x, y, w, h, isDeleted })
const boxOf = (e) => [e.x, e.y, e.x + e.w, e.y + e.h]
const home = { scrollX: 0, scrollY: 0, zoom: 1 }
const canvas = { left: 0, top: 0, width: 1000, height: 600 }
const seen = sceneBoxOf(canvas, home)

test('empty board: everything the write added is a target', () => {
  const after = [el('a', 0, 0), el('b', 1500, 0)]
  assert.deepEqual(agentFitTargets([], after, seen, boxOf).map((e) => e.id), ['a', 'b'])
})

test('the user is looking at existing content: the camera stays', () => {
  const before = [el('old', 200, 200)]
  assert.equal(agentFitTargets(before, [...before, el('new', 5000, 5000)], seen, boxOf), null)
})

test('existing content only off screen (or deleted): the new elements are the targets', () => {
  const before = [el('far', 9000, 9000), el('gone', 10, 10, 100, 50, true)]
  const after = [...before, el('new', 100, 100)]
  assert.deepEqual(agentFitTargets(before, after, seen, boxOf).map((e) => e.id), ['new'])
})

test('nothing added (updates / deletes only): no target', () => {
  const before = [el('a', 9000, 9000)]
  assert.equal(agentFitTargets(before, [el('a', 9100, 9000)], seen, boxOf), null)
  assert.equal(agentFitTargets(before, [el('a', 9000, 9000, 100, 50, true)], seen, boxOf), null)
})

test('fitCamera: content under the toolbar band moves below it at 100%', () => {
  const area = { left: 24, top: 120, width: 952, height: 400 }
  const cam = fitCamera([0, 0, 600, 60], area, home)
  assert.equal(cam.zoom, 1)
  const box = sceneBoxOf(area, cam)
  assert.ok(box[0] <= 0 && box[1] <= 0 && box[2] >= 600 && box[3] >= 60, JSON.stringify(box))
})

test('fitCamera: wide content zooms out to fit, never in past 100%', () => {
  const area = { left: 24, top: 120, width: 952, height: 400 }
  const wide = fitCamera([0, 0, 1904, 60], area, home)
  assert.equal(wide.zoom, 0.5)
  const tiny = fitCamera([5000, 5000, 5010, 5010], area, home)
  assert.equal(tiny.zoom, 1)
})

test('fitCamera: already fully visible in the unobstructed area → null', () => {
  const area = { left: 24, top: 120, width: 952, height: 400 }
  assert.equal(fitCamera([100, 200, 300, 300], area, home), null)
})
