// A board that moves without changing size (src/boardPlace.ts).
// The real engine with real touches is covered in Genesis: check:boardfinger F10, and emu:boardink B6 on Android.
const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const path = require('node:path')
const esbuild = require('esbuild')

const out = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '../src/boardPlace.ts')], bundle: true, format: 'cjs', platform: 'neutral', target: 'es2022', write: false, external: ['react-dom'],
})

/** React's batching, as far as it matters here: a state change inside an event waits, unless `flushSync` is around it. */
function board() {
  let now = false
  const module = { exports: {} }
  const flushSync = fn => { now = true; fn(); now = false }
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, require: () => ({ flushSync }) })
  const host = new EventTarget()
  const box = { left: 0, top: 0, width: 400 }
  host.querySelector = () => ({ getBoundingClientRect: () => box })
  const b = { box, state: { offsetLeft: 0, offsetTop: 0 }, reads: 0, seen: [] }
  b.off = module.exports.keepBoardPlace(host, {
    getAppState: () => b.state,
    refresh: () => { b.reads++; if (now) b.state = { offsetLeft: box.left, offsetTop: box.top } },
  })
  for (const type of ['pointerdown', 'pointermove']) host.addEventListener(type, () => b.seen.push(b.state.offsetLeft)) // the engine, hearing the same event
  b.press = (type = 'pointerdown') => { host.dispatchEvent(new Event(type)); return b.seen.at(-1) }
  return b
}

test('the engine has the new place by the time it hears the touch', () => {
  const b = board()
  b.box.left = 362.8
  assert.equal(b.press(), 362.8)
  b.box.left = 0
  assert.equal(b.press(), 0)
})

test('a board that moves during a stroke is followed', () => {
  const b = board()
  b.press()
  b.box.left = -40
  assert.equal(b.press('pointermove'), -40)
})

test('a board that stayed put, or is hidden, is left alone', () => {
  const b = board()
  b.press()
  Object.assign(b.box, { left: 50, width: 0 })
  b.press()
  assert.equal(b.reads, 0)
})

test('nothing is listened to after the board is gone', () => {
  const b = board()
  b.off()
  b.box.left = 90
  assert.equal(b.press(), 0)
})
