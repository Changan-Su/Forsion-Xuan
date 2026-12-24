// Finger ink (src/penInput.ts, section 5) and when the scene goes out to the host (src/sceneEmit.ts).
// The real engine with real touches is covered in Genesis: npm run check:boardfinger.
const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const path = require('node:path')
const esbuild = require('esbuild')
const root = path.join(__dirname, '..')

function load(rel, globals = {}) {
  const out = esbuild.buildSync({ entryPoints: [path.join(root, rel)], bundle: true, format: 'cjs', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent' })
  const module = { exports: {} }
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, ...globals })
  return module.exports
}

/** One board: a finger down with the draw tool, its element in state, and the engine calls the hook makes. */
function board({ pointerType = 'touch', tool = 'freedraw' } = {}) {
  const pen = load('src/penInput.ts')
  const calls = []
  const other = { id: 'kept', version: 1 }
  const app = {
    state: { penMode: false, penDetected: false, activeTool: { type: tool }, newElement: null },
    maybeCleanupAfterMissingPointerUp: () => calls.push('cleanup'),
    updateScene: ({ elements, captureUpdate }) => calls.push(`${captureUpdate} ${elements.map(e => `${e.id}@${e.version}${e.isDeleted ? ' deleted' : ''}`)}`),
    scene: {
      getElementsIncludingDeleted: () => [other, { id: 'stroke', version: 4 }],
      replaceAllElements: els => calls.push(`left ${els.map(e => e.id)}`),
    },
  }
  const gesture = { pointers: new Map() }
  const ds = {}
  const seen = { moves: 0, ups: [] }
  const move = Object.assign(() => { seen.moves++ }, { flush() {} })
  const press = { pointerId: 1, pointerType, clientX: 100, clientY: 100, timeStamp: 1000 }
  assert.equal(pen.down(press, app.state, gesture, app), false)
  const [onMove, onUp] = pen.wrap(move, e => seen.ups.push(e), ds, press, app.state, e => ({ x: e.clientX, y: e.clientY }), app)
  app.state.newElement = { id: 'stroke', type: tool }
  const go = (x, extra = {}) => onMove({ pointerId: 1, pointerType, clientX: x, clientY: 100, pressure: 0.5, ...extra })
  const second = timeStamp => pen.down({ pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 600, timeStamp }, app.state, gesture, app)
  return { pen, app, calls, ds, seen, onMove, onUp, go, second }
}

test('a finger keeps every coalesced sample, and only its own', () => {
  const b = board()
  b.go(110, { getCoalescedEvents: () => [{ clientX: 104, clientY: 100, pressure: 0.5 }, { clientX: 110, clientY: 100, pressure: 0.5 }] })
  b.onMove({ pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 600, pressure: 0.5 })
  assert.deepEqual([...b.ds.fsSamples.map(s => s.x)], [104, 110])
  assert.equal(b.seen.moves, 1)
})

test('a contact that lands once the stroke is under way is a palm, whichever way the stroke got there', () => {
  const far = board()
  far.go(131)
  assert.equal(far.second(1050), true, 'fast stroke')
  const slow = board()
  slow.go(112)
  assert.equal(slow.second(1250), true, 'slow stroke')
  assert.deepEqual([...far.calls, ...slow.calls], [])
  far.onUp({ pointerId: 2, type: 'pointerup' })
  assert.equal(far.seen.ups.length, 0, "the palm's lift does not end the stroke")
  far.onUp({ pointerId: 1, type: 'pointerup' })
  assert.equal(far.seen.ups.length, 1)
})

test('a stroke on another board does not decide what a touch on this one is', () => {
  const b = board()
  b.go(180)
  const elsewhere = { state: { penMode: false, activeTool: { type: 'freedraw' }, newElement: { id: 'x', type: 'freedraw' } } }
  assert.equal(b.pen.down({ pointerId: 2, pointerType: 'touch', timeStamp: 1300 }, elsewhere.state, { pointers: new Map() }, elsewhere), false)
  assert.equal(b.second(1300), true)
})

test('a lost lift does not turn every later touch into a palm', () => {
  const b = board()
  b.go(180)
  const next = { pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 90, clientY: 300, timeStamp: 5000 }
  assert.equal(b.pen.down(next, b.app.state, { pointers: new Map() }, b.app), false)
  assert.deepEqual(b.calls, [], 'the stroke stays: the engine closes it itself')
})

test('two fingers together are a pinch: the engine gets both and the first leaves no ink', () => {
  for (const [x, at] of [[112, 1080], [104, 3000]]) {
    const b = board()
    b.go(x)
    assert.equal(b.second(at), false)
    assert.deepEqual(b.calls, ['cleanup', 'left kept'], 'nobody saw the mark, so nothing is left to save')
  }
})

test("a pinch's first mark that the host has read leaves a tombstone, outside the undo history", () => {
  const b = board()
  b.go(104)
  b.pen.sceneRead()
  assert.equal(b.second(3000), false)
  assert.deepEqual(b.calls, ['cleanup', 'NEVER kept@1,stroke@5 deleted'])
})

test('cleanup hands the engine the new press: it forgets the pointer of whatever event it gets', () => {
  const b = board()
  b.go(104)
  const press = { pointerId: 2, type: 'pointerdown' }
  b.onUp(press)
  assert.equal(b.seen.ups[0], press)
})

test('other tools keep the engine handlers, and the next finger is not held to a finished stroke', () => {
  const pen = load('src/penInput.ts')
  const move = () => {}, up = () => {}
  const [m, u] = pen.wrap(move, up, {}, { pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0, timeStamp: 0 }, { activeTool: { type: 'rectangle' } }, e => e)
  assert.ok(m === move && u === up)
  const b = board()
  b.go(150)
  b.onUp({ pointerId: 1, type: 'pointerup' })
  assert.equal(b.second(1500), false)
  assert.deepEqual(b.calls, [])
})

test('a finger stroke never switches to hardware pressure', () => {
  const b = board()
  b.go(110, { pressure: 0.9 })
  const el = { x: 100, y: 100, points: [[0, 0]], pressures: [], simulatePressure: true }
  const next = b.pen.freedraw(el, b.ds, b.app.state)
  assert.equal(next.simulatePressure, true)
  assert.equal(next.pressures.length, 0)
  assert.equal(next.points.length, 2)
})

/** Timers under the test's control. */
function emitter() {
  let pending = null
  const globals = { setTimeout: fn => { pending = fn; return 1 }, clearTimeout: () => { pending = null } }
  const mod = load('src/sceneEmit.ts', globals)
  const sent = []
  const e = mod.createSceneEmitter()
  return { ...mod, sent, change: (sig, busy) => e.change(sig, busy, b => sent.push(`${sig}:${b}`)), settle: () => { const fn = pending; pending = null; fn?.() }, dispose: e.dispose }
}

test('changes go out at once, a pan goes out once it stops', () => {
  const t = emitter()
  t.change('a', false)
  for (let i = 0; i < 40; i++) t.change('a', false)
  assert.deepEqual(t.sent, ['a:false'])
  t.settle()
  assert.deepEqual(t.sent, ['a:false', 'a:false'])
  t.change('b', false)
  assert.equal(t.sent.length, 3, 'an edit is never held back')
  t.settle()
  assert.equal(t.sent.length, 3)
})

test('the lift sends a finished scene even when the last sample already changed it', () => {
  const t = emitter()
  t.change('a', true)
  t.change('b', true)
  t.change('b', false)
  assert.deepEqual(t.sent, ['a:true', 'b:true', 'b:false'])
  t.change('b', false)
  t.dispose()
  t.settle()
  assert.equal(t.sent.length, 3)
})

test('the signature follows edits, removals, tombstones and order', () => {
  const { elementsSignature: sig } = emitter()
  const a = { version: 1, versionNonce: 11 }, b = { version: 4, versionNonce: 22 }
  const base = sig([a, b])
  assert.equal(sig([{ ...a }, { ...b }]), base)
  for (const next of [[a], [b, a], [a, { ...b, versionNonce: 23 }], [a, { ...b, version: 5 }], [a, { ...b, isDeleted: true }]]) assert.notEqual(sig(next), base)
})

test('the page zoom is found with and without currentCSSZoom', () => {
  const body = { zoom: '1.15', parentElement: { zoom: '1', parentElement: null } }
  const pane = { zoom: 'normal', parentElement: { zoom: '0.8', parentElement: body } }
  const { cssZoomOf } = load('src/cssZoom.ts', { getComputedStyle: e => ({ zoom: e.zoom }) })
  assert.ok(Math.abs(cssZoomOf(pane) - 0.92) < 1e-9)
  assert.equal(cssZoomOf({ ...pane, currentCSSZoom: 1.1 }), 1.1)
  assert.equal(cssZoomOf(null), 1)
})
