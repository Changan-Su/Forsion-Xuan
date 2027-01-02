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
  return { ...mod, sent, change: (sig, busy) => e.change(sig, () => 'rest', busy, b => sent.push(`${sig}:${b}`)), settle: () => { const fn = pending; pending = null; fn?.() }, dispose: e.dispose }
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

/** Two fingers on one board, 200 px apart. `st` is the engine's state object; a new one means the last view was committed. */
function pinch({ types = ['touch', 'touch'], boards = ['a', 'a'], fingers = [[100, 100], [300, 100]] } = {}) {
  const { moveTouch, pinchView } = load('src/penInput.ts')
  const gesture = {
    pointers: new Map(fingers.map(([x, y], i) => [i + 1, { x, y }])),
    forsionContacts: new Map(fingers.map((_, i) => [i + 1, { pointerType: types[i], isPrimary: !i, editorId: boards[i] }])),
  }
  const state = (v = { scrollX: 0, scrollY: 0, zoom: 1 }) => ({ scrollX: v.scrollX, scrollY: v.scrollY, zoom: { value: v.zoom }, offsetLeft: 20, offsetTop: 40 })
  const move = (pointerId, clientX, clientY = 100) => moveTouch(gesture, { pointerId, clientX, clientY }, 'a')
  const frame = st => pinchView(gesture, st, z => Math.min(Math.max(z, 0.1), 30))
  /** The scene point on screen at (x, y). */
  const under = (v, x, y) => [(x - 20) / v.zoom - v.scrollX, (y - 40) / v.zoom - v.scrollY].map(n => +n.toFixed(6))
  return { gesture, state, move, frame, under }
}

test('two fingers zoom around the point between them, whether or not the engine committed in between', () => {
  for (const commit of [true, false]) {
    const p = pinch()
    let st = p.state()
    const held = p.under({ scrollX: 0, scrollY: 0, zoom: 1 }, 200, 100)
    let view
    for (let i = 1; i <= 20; i++) {
      p.move(1, 100 - i * 5)
      p.move(2, 300 + i * 5)
      view = p.frame(st)
      if (commit) st = p.state(view)
      assert.deepEqual(p.under(view, 200, 100), held)
    }
    assert.ok(Math.abs(view.zoom - 400 / 216) < 1e-9, `zoom ${view.zoom}`)
  }
})

test('zoom starts 16 px in, also when one frame crosses that and more', () => {
  const at = x => { const p = pinch(); p.move(2, x); return p.frame(p.state()).zoom }
  assert.equal(at(315), 1)
  assert.ok(Math.abs(at(400) - 300 / 216) < 1e-9)
  assert.ok(Math.abs(at(200) - 100 / 184) < 1e-9)
})

test('two fingers sweeping together never zoom, though they are reported one after the other', () => {
  const p = pinch()
  let st = p.state()
  for (let i = 1; i <= 10; i++) {
    p.move(1, 100 + i * 40)
    p.move(2, 300 + i * 40)
    const view = p.frame(st)
    st = p.state(view)
    assert.deepEqual([view.zoom, view.scrollX], [1, i * 40])
  }
})

test('the finger that stays pans on; a single finger, a pen and a third finger are left to the engine', () => {
  const p = pinch()
  p.move(2, 400)
  const view = p.frame(p.state())
  p.gesture.pointers.delete(1)
  assert.equal(p.move(2, 430, 120), true)
  const pan = p.frame(p.state(view))
  assert.equal(pan.zoom, view.zoom)
  assert.deepEqual(p.under(pan, 430, 120), p.under(view, 400, 100))
  for (const other of [
    { fingers: [[100, 100]] },
    { types: ['touch', 'pen'] },
    { fingers: [[100, 100], [300, 100], [500, 100]], types: ['touch', 'touch', 'touch'], boards: ['a', 'a', 'a'] },
  ]) {
    const q = pinch(other)
    assert.equal(q.move(1, 130), false)
    assert.deepEqual([q.gesture.pointers.get(1).x, q.gesture.forsionPinch], [100, undefined])
  }
})

test('a finger on each of two boards moves neither, and a new first finger clears the ones whose lift was lost', () => {
  const p = pinch({ boards: ['a', 'b'] })
  assert.equal(p.move(1, 130), true)
  assert.equal(p.frame(p.state()), undefined)
  const host = {}
  const pen = load('src/penInput.ts', { window: { addEventListener() {} }, globalThis: host })
  pen.installPenInput()
  const hook = host.__forsionPenInput ?? {}
  const gesture = { pointers: new Map([[1, {}], [2, {}], [9, {}]]), forsionContacts: new Map([[1, { pointerType: 'touch', isPrimary: true }], [2, { pointerType: 'touch', isPrimary: false }], [9, { pointerType: 'pen', isPrimary: true }]]) }
  hook.trackContact(gesture, { pointerId: 3, pointerType: 'touch', isPrimary: true }, 'a', id => { gesture.pointers.delete(id); gesture.forsionContacts.delete(id) })
  assert.deepEqual([...gesture.forsionContacts.keys()], [9, 3])
})

test('off the page, a finger that would draw only waits for a second one; one that pans goes through, and a pen is never forwarded', () => {
  for (const [state, blocked] of [[{ penMode: false }, true], [{ penMode: true }, false], [{ penMode: true, tool: 'text' }, true], [{ penMode: false, tool: 'hand' }, false]]) {
    const sent = []
    const pen = load('src/penInput.ts', { __forsionPenPatch: 7, PointerEvent: class { constructor(type, init) { Object.assign(this, init, { type }) } } })
    const gesture = { pointers: new Map() }
    const st = { penMode: state.penMode, penDetected: state.penMode, activeTool: { type: state.tool ?? 'freedraw' } }
    const canvas = { dispatchEvent: e => sent.push(pen.down(e, st, gesture, { id: 'a', removeGesturePointer() {} })) }
    const press = { pointerId: 5, pointerType: 'touch', isPrimary: true, clientX: 8, clientY: 9 }
    pen.forwardTouch(press, canvas)
    pen.forwardTouch({ ...press, pointerType: 'pen' }, canvas)
    assert.deepEqual([sent, gesture.pointers.size], [[blocked], blocked ? 1 : 0], JSON.stringify(state))
  }
})
