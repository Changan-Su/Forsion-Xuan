// Phone B (plan 4): page-menu rows, the pen preference, the drawer's busy rule, the island's cells and the bilingual strings.
// Pure modules are bundled from src/ on the fly, as in shell.test.cjs.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const esbuild = require('esbuild')
const root = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
/** Values from the vm context have that realm's prototypes: compare as plain JSON. */
const plain = v => JSON.parse(JSON.stringify(v))

function load(rel, globals = {}) {
  const out = esbuild.buildSync({ entryPoints: [path.join(root, rel)], bundle: true, format: 'cjs', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent' })
  const module = { exports: {} }
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, ...globals })
  return module.exports
}

test('the shell kind: page only on phones, head only off phones, none without a full board', () => {
  const { shellKindOf } = load('src/phone/menu.ts')
  const k = (registered, fullChrome, mode, phone) => shellKindOf({ registered, fullChrome, mode, phone })
  assert.equal(k(true, true, 'page', true), 'page')
  assert.equal(k(true, true, 'page', false), null, 'a tablet held upright keeps its own menu: its rows are not the phone rows')
  assert.equal(k(true, true, undefined, true), null, 'a phone without page mode keeps its own menu button')
  assert.equal(k(true, true, 'head', false), 'head')
  assert.equal(k(true, true, undefined, false), 'head')
  assert.equal(k(false, true, 'page', true), null)
  assert.equal(k(true, false, 'page', true), null, 'preview / view mode / embed')
})

test('the page menu lists what the phone hamburger had, with live toggles', () => {
  const { phoneMenuItems } = load('src/phone/menu.ts')
  const ran = []
  const rows = phoneMenuItems({ grid: true, snap: false, view: true, paper: true, engine: true }, k => `t:${k}`, { grid: 'GridIcon' }, id => ran.push(id))
  assert.deepEqual(plain(rows.map(r => r.id)), ['export', 'copy-png', 'find', 'library', 'grid', 'snap', 'view', 'canvas'])
  const by = Object.fromEntries(rows.map(r => [r.id, r]))
  assert.equal(by.grid.on, true)
  assert.equal(by.snap.on, false)
  assert.equal(by.view.on, true)
  assert.equal('on' in by.export, false, 'actions are not toggles')
  assert.equal(by.grid.icon, 'GridIcon')
  assert.equal(by.find.label, 't:phoneboard.find')
  // sections: actions, toggles, canvas settings
  assert.deepEqual(plain(rows.map(r => r.section)), [0, 0, 0, 0, 1, 1, 1, 2])
  by.canvas.run()
  by.snap.run()
  assert.deepEqual(ran, ['canvas', 'snap'])
  // without the engine's shell patch, the two rows that run engine actions by name are left out
  const old = phoneMenuItems({ grid: false, snap: false, view: false, paper: true, engine: false }, k => k, {}, () => {})
  assert.deepEqual(plain(old.map(r => r.id)), ['export', 'library', 'grid', 'snap', 'view', 'canvas'])
})

test('on an infinite canvas the last row is the background alone, and it goes away in view mode', () => {
  const { phoneMenuItems } = load('src/phone/menu.ts')
  const rows = st => plain(phoneMenuItems({ grid: false, snap: false, engine: true, ...st }, k => k, {}, () => {})).filter(r => r.id === 'canvas').map(r => r.label)
  assert.deepEqual(rows({ paper: true, view: false }), ['phoneboard.canvas'])
  assert.deepEqual(rows({ paper: false, view: false }), ['phoneboard.background'])
  assert.deepEqual(rows({ paper: true, view: true }), ['phoneboard.canvas'])
  assert.deepEqual(rows({ paper: false, view: true }), [], 'its drawer would be empty')
})

test('the pen preference has three states and is seeded with penDetected', () => {
  const store = new Map()
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => void store.set(k, String(v)) }
  const pen = load('src/phone/penMemory.ts', { localStorage })
  assert.equal(pen.readPenPref(), null, 'never saw a pen')
  assert.equal(pen.penSeed(null), null, 'nothing is seeded before the first pen touch: the engine turns pen mode on by itself')
  assert.equal(pen.penPrefOf({ penMode: false, penDetected: false }), null)
  assert.equal(pen.penPrefOf({ penMode: true, penDetected: true }), 'on')
  pen.writePenPref('on')
  assert.equal(store.get('amx.phonePen'), 'on')
  assert.deepEqual(plain(pen.penSeed('on')), { penMode: true, penDetected: true })
  pen.writePenPref('off')
  assert.equal(pen.readPenPref(), 'off')
  // turned off: seeding penDetected keeps the engine from turning it back on at the next pen touch
  assert.deepEqual(plain(pen.penSeed('off')), { penMode: false, penDetected: true })
  // a broken store reads as "never saw a pen" and does not throw
  const broken = load('src/phone/penMemory.ts', { localStorage: { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } } })
  assert.equal(broken.readPenPref(), null)
  broken.writePenPref('on')
  assert.equal(broken.readPenPref(), 'on', 'kept for this session')
})

test('the drawer stays up for the engine popups that open inside it', () => {
  const { drawerBusy, DRAWER_WIDTHS } = load('src/phone/drawerModel.ts')
  const idle = { selectedElementIds: { a: true }, activeTool: { type: 'selection' } }
  assert.equal(drawerBusy(idle), false)
  assert.equal(drawerBusy({ ...idle, openPopup: 'elementStroke' }), false, 'colour picker of the full panel')
  assert.equal(drawerBusy({ ...idle, showHyperlinkPopup: 'editor' }), false)
  assert.equal(drawerBusy({ ...idle, selectedElementsAreBeingDragged: true }), true, 'not while dragging')
  assert.equal(drawerBusy({ ...idle, multiElement: {} }), true, 'not while a multi-point line is being drawn (finalize lives in the bottom row)')
  assert.equal(drawerBusy({ ...idle, cursorButton: 'down' }, true), true)
  assert.equal(drawerBusy({ ...idle, cursorButton: 'down' }, false), false, 'a stuck cursorButton after a context menu does not count')
  assert.equal(drawerBusy({ ...idle, openDialog: { name: 'imageExport' } }), true)
  assert.deepEqual(plain(DRAWER_WIDTHS), ['thin', 'bold', 'extraBold'])
})

test('every tool stays reachable from the phone island', () => {
  const src = read('src/toolbarOrder.ts')
  const all = [...src.slice(src.indexOf('export type ToolId')).split(/\r?\n\r?\n/, 1)[0].matchAll(/'(\w+)'/g)].map(m => m[1])
  assert.ok(all.length >= 11, `found ${all.length} tool ids`)
  const phone = read('src/phone/PhoneToolbar.tsx')
  const list = name => [...phone.match(new RegExp(`${name}: readonly ToolId\\[\\] = \\[([^\\]]*)\\]`))[1].matchAll(/'(\w+)'/g)].map(m => m[1])
  const tools = list('PHONE_TOOLS')
  const more = list('PHONE_MORE')
  assert.equal(tools.length, 7, 'seven cells plus "more"')
  assert.deepEqual([...tools, ...more].sort(), [...all].sort(), 'each tool is on the island or in "more", once')
})

test('new phone strings come in zh / en pairs', () => {
  const files = ['src/phone/PhoneDrawer.tsx', 'src/phone/PenBox.tsx', 'src/ExcalidrawCanvas.tsx']
  const pairs = []
  for (const f of files) {
    for (const m of read(f).matchAll(/'(phoneboard\.[\w.]+)':\s*\{\s*zh:\s*'([^']*)',\s*en:\s*'([^']*)'\s*\}/g)) pairs.push({ key: m[1], zh: m[2], en: m[3] })
  }
  assert.ok(pairs.length >= 15, `found ${pairs.length}`)
  // every phoneboard key the phone code uses is defined
  const used = new Set()
  for (const f of ['src/phone/menu.ts', 'src/phone/Sheet.tsx', 'src/phone/PhoneDrawer.tsx', 'src/phone/PenBox.tsx', 'src/ExcalidrawCanvas.tsx']) {
    for (const m of read(f).matchAll(/'(phoneboard\.\w+)'/g)) used.add(m[1])
  }
  const defined = new Set(pairs.map(p => p.key))
  for (const k of used) assert.ok(defined.has(k), `${k} is defined`)
  for (const { key, zh, en } of pairs) {
    assert.ok(!/[㐀-鿿]/.test(en), `${key}: en has no Chinese`)
    assert.ok(/[㐀-鿿]/.test(zh), `${key}: zh is Chinese`)
    // sentence case: a capital only at the start of each sentence
    for (const sentence of en.split(/[.!?]\s+/)) {
      const words = sentence.split(/\s+/).filter(Boolean)
      assert.match(words[0], /^[A-Z]/, `${key}: "${en}" starts each sentence with a capital`)
      for (const word of words.slice(1)) assert.ok(!/^[A-Z][a-z]/.test(word), `${key}: "${en}" is sentence case (${word})`)
    }
  }
})
