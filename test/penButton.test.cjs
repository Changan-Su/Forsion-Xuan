const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const esbuild = require('esbuild')
const host = { name: 'host', setup(b) { b.onResolve({ filter: /^(@xuan\/host|react|react\/jsx-runtime|lucide-react)$/ }, a => ({ path: a.path, namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: ['registerMessages', 'useI18n', 'useEffect', 'useRef', 'useState', 'useSyncExternalStore', 'Minus', 'Plus', 'jsx', 'jsxs', 'Fragment'].map(n => `export const ${n} = () => {}`).join('\n') })) } }
const load = async (file) => {
  const out = await esbuild.build({ entryPoints: [path.join(__dirname, '../src', file)], bundle: true, format: 'cjs', write: false, plugins: [host], logLevel: 'silent', jsx: 'automatic' })
  const m = { exports: {} }
  new Function('module', 'exports', out.outputFiles[0].text)(m, m.exports)
  return m.exports
}
async function pen(actions = { primary: 'eraser', secondary: 'undo' }, start = 'highlighter') {
  const { createPenButtons } = await load('penButton.ts')
  let at = 0
  const s = { tool: start, undone: 0 }
  const board = { now: () => ({ id: s.tool, restore: `was:${s.tool}` }), use: (id) => { s.tool = id }, back: (t) => { s.tool = t.restore.slice(4) }, undo: () => { s.undone++ } }
  const b = createPenButtons(() => board, (id) => actions[id], () => at)
  return { s, wait: (ms) => { at += ms }, down: (id = 'primary') => b.press(id, true), up: (id = 'primary') => b.press(id, false), touch: () => b.contact(true), lift: () => b.contact(false) }
}

test('a tap switches to the eraser, the next one returns to the exact tool', async () => {
  const p = await pen()
  p.down(); p.wait(80); p.up()
  assert.equal(p.s.tool, 'eraser')
  p.touch(); p.lift()
  p.down(); p.wait(80); p.up()
  assert.equal(p.s.tool, 'highlighter')
})
test('a hold, and a short press that erased, end at the release', async () => {
  const p = await pen()
  p.down()
  assert.equal(p.s.tool, 'eraser', 'at once, not after the hold time')
  p.wait(900); p.up()
  assert.equal(p.s.tool, 'highlighter')
  p.down(); p.touch(); p.lift(); p.wait(100); p.up()
  assert.equal(p.s.tool, 'highlighter')
})
test('a release in the middle of an eraser stroke waits for the lift', async () => {
  const p = await pen()
  p.down(); p.touch(); p.wait(600); p.up()
  assert.equal(p.s.tool, 'eraser')
  p.lift()
  assert.equal(p.s.tool, 'highlighter')
})
test('a press in the middle of a stroke leaves the stroke alone', async () => {
  const p = await pen()
  p.touch(); p.down(); p.wait(60); p.up()
  assert.equal(p.s.tool, 'highlighter')
  p.lift()
  assert.equal(p.s.tool, 'eraser')
})
test('an eraser the user picked: a tap gives the pen, a hold changes nothing', async () => {
  const p = await pen(undefined, 'eraser')
  p.down(); p.wait(900); p.up()
  assert.equal(p.s.tool, 'eraser')
  p.down(); p.up()
  assert.equal(p.s.tool, 'freedraw')
})
test('a tool picked on the toolbar after the switch is kept', async () => {
  const p = await pen()
  p.down(); p.s.tool = 'rectangle'; p.wait(900); p.up()
  assert.equal(p.s.tool, 'rectangle')
})
test('undo runs once per press, and a repeated report changes nothing', async () => {
  const p = await pen()
  p.down('secondary'); p.down('secondary'); p.wait(900); p.up('secondary'); p.up('secondary')
  assert.equal(p.s.undone, 1)
  assert.equal(p.s.tool, 'highlighter')
})
test('two tool buttons: the way back is where the user started', async () => {
  const p = await pen({ primary: 'eraser', secondary: 'hand' })
  p.down(); p.up(); p.down('secondary'); p.up('secondary')
  assert.equal(p.s.tool, 'hand')
  p.down('secondary'); p.up('secondary')
  assert.equal(p.s.tool, 'highlighter')
})
test('stored choices: unknown and broken values fall away, the rest stays', async () => {
  const { readPenButtons } = await load('penButtonPrefs.ts')
  assert.deepEqual(readPenButtons('{"primary":"hand","secondary":"explode"}'), { primary: 'hand' })
  for (const raw of [null, '', '{', 'null', '[]', '3']) assert.deepEqual(readPenButtons(raw), {})
})
test('the settings page agrees with the board on key, event, actions and defaults', async () => {
  const main = require('node:fs').readFileSync(path.join(__dirname, '../main.js'), 'utf8')
  const prefs = await load('penButtonPrefs.ts')
  assert.ok(main.includes(`PEN_EVENT = '${prefs.PEN_BUTTONS_EVENT}'`))
  assert.ok(main.includes("PEN_KEY = 'amx.penButtons'"))
  assert.ok(main.includes(`PEN_ACTIONS = [${prefs.PEN_ACTIONS.map(a => `'${a}'`).join(', ')}]`))
  assert.ok(main.includes(`PEN_DEFAULTS = { primary: '${prefs.PEN_BUTTON_DEFAULTS.primary}', secondary: '${prefs.PEN_BUTTON_DEFAULTS.secondary}' }`))
})
test('density steps: nearest step, one on from in between, ends hold', async () => {
  const { densityStep, nextDensity, DENSITIES } = await load('GridDensity.tsx')
  DENSITIES.forEach((d, i) => assert.equal(densityStep(d), i))
  assert.equal(DENSITIES[densityStep(21)], 20)
  assert.equal(nextDensity(21, 1), 20)
  assert.equal(nextDensity(21, -1), 24)
  assert.equal(nextDensity(20, 1), 16)
  assert.equal(nextDensity(8, 1), 8)
  assert.equal(nextDensity(4, 1), 4)
  assert.equal(nextDensity(100, -1), 100)
})
test('the engine takes a tool late: a quick release still goes back, a stroke can tell it has to wait', async () => {
  const { createPenButtons, followTool } = await load('penButton.ts')
  let at = 0
  const engine = { tool: 'freedraw', next: null }
  const board = followTool({ now: () => ({ id: engine.tool, restore: engine.tool }), use: (id) => { engine.next = id }, back: (t) => { engine.next = t.id }, undo() {} }, () => at)
  const commit = () => { engine.tool = engine.next }
  const b = createPenButtons(() => board, () => 'eraser', () => at)
  b.press('primary', true)
  assert.equal(board.settled(), false)
  at += 10; b.contact(true); b.contact(false); b.press('primary', false)
  commit()
  assert.equal(engine.tool, 'freedraw')
  b.press('primary', true); commit()
  assert.equal(board.settled(), true)
  b.press('primary', false); at += 100
  assert.equal(board.settled(), true, 'an engine that never answers does not hold strokes back for good')
})
test('the board closes or turns read-only under a held button: the tool goes back', async () => {
  const { createPenButtons } = await load('penButton.ts')
  const s = { tool: 'freedraw' }
  const board = { now: () => ({ id: s.tool, restore: s.tool }), use: (id) => { s.tool = id }, back: (t) => { s.tool = t.id }, undo() {} }
  const b = createPenButtons(() => null, () => 'eraser', () => 0)
  b.press('primary', true); b.reset(board)
  assert.equal(s.tool, 'freedraw', 'nothing was switched, nothing to take back')
  let on = board
  const c = createPenButtons(() => on, () => 'eraser', () => 0)
  c.press('primary', true); on = null
  assert.equal(s.tool, 'eraser')
  c.reset(board)
  assert.equal(s.tool, 'freedraw')
})
