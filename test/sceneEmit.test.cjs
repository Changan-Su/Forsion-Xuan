const assert = require('node:assert/strict')
const { test, mock } = require('node:test')
const path = require('node:path')
const esbuild = require('esbuild')
const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, '../src/sceneEmit.ts')], bundle: true, format: 'cjs', write: false }).outputFiles[0].text
const m = { exports: {} }
new Function('module', 'exports', code)(m, m.exports)
const { createSceneEmitter } = m.exports
const setup = () => {
  const sent = []
  const e = createSceneEmitter(400)
  return { sent, change: (ink, busy, rest = 'bg') => e.change(ink, () => rest, busy, (b) => sent.push(b ? 'reader' : 'scene')) }
}

test('a stroke: a reader while it grows, one scene at the lift', () => {
  const { sent, change } = setup()
  change('a', false)
  for (const ink of ['a', 'b', 'c', 'c']) change(ink, true)
  change('c', false)
  assert.deepEqual(sent, ['scene', 'reader', 'reader', 'scene'])
})
test('a pan sends nothing until the board rests, then once', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { sent, change } = setup()
    change('a', false)
    sent.length = 0
    for (let i = 0; i < 30; i++) change('a', true)
    for (let i = 0; i < 30; i++) change('a', false)
    assert.deepEqual(sent, [])
    mock.timers.tick(401)
    assert.deepEqual(sent, ['scene'])
  } finally { mock.timers.reset() }
})
test('ink that is gone again at the lift is still reported', () => {
  const { sent, change } = setup()
  change('a', false)
  change('b', true)
  change('a', false)
  assert.deepEqual(sent, ['scene', 'reader', 'scene'])
})
test('a changed background is sent at once', () => {
  const { sent, change } = setup()
  change('a', false)
  change('a', false, 'dark')
  assert.deepEqual(sent, ['scene', 'scene'])
})
