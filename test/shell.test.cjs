// Host-drawn shell (plan B + D): selection model, the density setting page and its same-window event,
// and the bilingual strings the shell adds. Pure modules are bundled from src/ on the fly.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const esbuild = require('esbuild')
const root = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

/** Bundle one src module to CommonJS and evaluate it with the given globals. */
function load(rel, globals = {}) {
  const out = esbuild.buildSync({ entryPoints: [path.join(root, rel)], bundle: true, format: 'cjs', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent' })
  const module = { exports: {} }
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, ...globals })
  return module.exports
}

/** A window with storage and same-window events, enough for boardUiMode.ts and main.js. */
function fakeWindow() {
  const store = new Map()
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: k => void store.delete(k),
  }
  const window = new EventTarget()
  return { window, localStorage, CustomEvent, store }
}

test('the selection model shows only what every selected element supports', () => {
  const { selectionModel, busy, hasSelection, panelPopupOpen } = load('src/shell/selection.ts')
  const box = els => [Math.min(...els.map(e => e.x)), Math.min(...els.map(e => e.y)), Math.max(...els.map(e => e.x + e.width)), Math.max(...els.map(e => e.y + e.height))]
  const rect = { id: 'r', type: 'rectangle', x: 0, y: 0, width: 100, height: 50, strokeColor: '#1e1e1e', backgroundColor: 'transparent', strokeWidth: 2, strokeStyle: 'solid' }
  const ellipse = { id: 'e', type: 'ellipse', x: 200, y: 0, width: 80, height: 80, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', strokeWidth: 4, strokeStyle: 'solid' }
  const text = { id: 't', type: 'text', x: 0, y: 100, width: 60, height: 20, strokeColor: '#e03131', fontFamily: 5, fontSize: 20, textAlign: 'left' }
  const arrow = { id: 'a', type: 'arrow', x: 0, y: 0, width: 50, height: 0, points: [[0, 0], [50, 0]], strokeColor: '#1e1e1e', strokeWidth: 2, strokeStyle: 'dashed' }
  const st = ids => ({ selectedElementIds: Object.fromEntries(ids.map(i => [i, true])), activeTool: { type: 'selection' }, cursorButton: 'up' })
  const all = [rect, ellipse, text, arrow]

  const one = selectionModel(st(['r']), all, box)
  assert.equal(one.mode, 'shape')
  assert.equal(one.stroke, '#1e1e1e')
  assert.equal(one.fill, 'transparent')
  assert.equal(one.width, 'medium')
  assert.equal(one.font, undefined) // no text in a bare rectangle
  assert.equal(one.plus, true) // single flowchart node
  assert.deepEqual([...one.bounds], [0, 0, 100, 50])

  const two = selectionModel(st(['r', 'e']), all, box)
  assert.equal(two.fill, null) // mixed
  assert.equal(two.width, null) // medium + bold
  assert.equal(two.stroke, '#1e1e1e')
  assert.equal(two.plus, false)

  const withText = selectionModel(st(['r', 't']), all, box)
  assert.equal(withText.fill, undefined) // text has no fill
  assert.equal(withText.width, undefined)
  assert.equal(withText.style, undefined)
  assert.equal(withText.stroke, null) // shown, mixed

  const line = selectionModel(st(['a']), all, box)
  assert.equal(line.rotateHandle, false) // a two-point arrow has no rotation handle
  assert.equal(line.style, 'dashed')
  assert.equal(line.fill, undefined)

  // a container's bound text decides the font
  const boxed = { ...rect, id: 'c', boundElements: [{ id: 'bt', type: 'text' }] }
  const bound = { ...text, id: 'bt', containerId: 'c', fontFamily: 8 }
  assert.equal(selectionModel(st(['c']), [boxed, bound], box).font, 8)

  // editing text: the text bar, placed over the container
  const editing = selectionModel({ ...st([]), editingTextElement: bound }, [boxed, bound], box)
  assert.equal(editing.mode, 'text')
  assert.equal(editing.size, 20)
  assert.deepEqual([...editing.bounds], [0, 0, 100, 50])

  assert.equal(selectionModel(st([]), all, box), null)
  assert.equal(hasSelection(st(['r'])), true)
  assert.equal(busy({ ...st(['r']), cursorButton: 'down' }), true)
  // after a context menu the engine keeps cursorButton at 'down' though no pointer is held
  assert.equal(busy({ ...st(['r']), cursorButton: 'down' }, false), false)
  assert.equal(busy({ ...st(['r']), openMenu: 'canvas' }), true)
  // S / G / ⇧F open pickers anchored in the left panel: the panel must show; the canvas background picker lives in the main menu
  for (const p of ['elementStroke', 'elementBackground', 'fontFamily']) assert.equal(panelPopupOpen({ ...st(['r']), openPopup: p }), true, p)
  assert.equal(panelPopupOpen({ ...st(['r']), openPopup: 'canvasBackground' }), false)
  assert.equal(panelPopupOpen({ ...st(['r']), openPopup: null }), false)
})

test('the density setting page writes the shared key and reshapes open boards at once', () => {
  const w = fakeWindow()
  const mode = load('src/boardUiMode.ts', w)
  assert.equal(mode.getBoardUiMode(), 'compact') // factory default
  let notified = 0
  mode.subscribeBoardUiMode(() => notified++)

  let page = null
  const updates = []
  const ctx = {
    getLocale: () => 'en',
    registerSettingsPage: def => { page = def },
    xuan: { activate: api => { assert.equal(api, 1); return 'dispose' } },
  }
  const ret = vm.runInNewContext(`(function (ctx) {${read('main.js')}\n})`, { ...w })(ctx)
  assert.equal(ret, 'dispose') // main.js still hands back the renderer registration
  assert.ok(page, 'a settings page is registered')
  assert.equal(page.title(), 'Whiteboard')
  const cleanup = page.mount({ update: s => updates.push(s) })
  const row = () => updates.at(-1).groups[0].items[0]
  assert.equal(row().type, 'segmented')
  assert.equal(row().value, 'compact')
  assert.deepEqual([...row().options.map(o => o.label)], ['Standard', 'Compact'])

  row().onChange('full')
  assert.equal(w.store.get('amx.boardUiMode'), 'full')
  assert.equal(mode.getBoardUiMode(), 'full') // same window, no reload
  assert.ok(notified >= 1)
  assert.equal(row().value, 'full')

  // the embedded board menu writes through setBoardUiMode: the open page follows
  mode.setBoardUiMode('compact')
  assert.equal(row().value, 'compact')
  cleanup()

  // storage blocked: the event still carries the value
  w.localStorage.setItem = () => { throw new Error('quota') }
  w.window.dispatchEvent(new CustomEvent('xuan:board-ui-mode', { detail: 'full' }))
  assert.equal(mode.getBoardUiMode(), 'full')
  // an unknown value drops the memory and falls back to storage
  w.window.dispatchEvent(new CustomEvent('xuan:board-ui-mode', { detail: 'tray' }))
  assert.equal(mode.getBoardUiMode(), 'compact')
})

test('main.js stays quiet on hosts without a settings page', () => {
  const ret = new Function('ctx', read('main.js'))({ xuan: { activate: () => 'd' } })
  assert.equal(ret, 'd')
})

/** Every string the shell adds, in both languages: en has no Chinese, is in sentence case, keeps the placeholders. */
test('new shell strings come in zh / en pairs', () => {
  const files = ['src/shell/FloatBar.tsx', 'src/shell/PlusHandles.tsx', 'src/shell/LibraryPanel.tsx', 'src/ExcalidrawCanvas.tsx']
  const NEW = /^(floatbar|plus|boardlib)\.|^excalicanvas\.(copyPng|paperBg|propsEmpty)$/
  const KEEP_CASE = new Set(['PNG', 'Esc'])
  const pairs = []
  for (const f of files) {
    for (const m of read(f).matchAll(/'([\w.]+)':\s*\{\s*zh:\s*'([^']*)',\s*en:\s*'([^']*)'\s*\}/g)) pairs.push({ key: m[1], zh: m[2], en: m[3] })
  }
  const TEXT = vm.runInNewContext(`${read('main.js').split('const text =')[0]}; TEXT`, {})
  for (const k of Object.keys(TEXT.zh)) pairs.push({ key: `main.${k}`, zh: TEXT.zh[k], en: TEXT.en[k] })
  assert.deepEqual(Object.keys(TEXT.zh).sort(), Object.keys(TEXT.en).sort())
  const fresh = pairs.filter(p => NEW.test(p.key) || p.key.startsWith('main.'))
  assert.ok(fresh.length >= 40, `found ${fresh.length}`)
  for (const { key, zh, en } of fresh) {
    assert.ok(zh && en, `${key} has both languages`)
    assert.ok(!/[㐀-鿿]/.test(en), `${key}: en has no Chinese`)
    assert.ok(/[㐀-鿿]/.test(zh), `${key}: zh is Chinese`)
    assert.deepEqual(zh.match(/\{\w+\}/g) ?? [], en.match(/\{\w+\}/g) ?? [], `${key}: placeholders match`)
    // sentence case: a capital only at the start of each sentence (quoted engine labels and acronyms aside)
    for (const sentence of en.replace(/“[^”]*”/g, 'x').replace(/\{\w+\}/g, 'X').split(/[.!?]\s+/)) {
      const words = sentence.split(/\s+/).filter(Boolean)
      if (!words.length) continue
      assert.match(words[0], /^[A-Z(]/, `${key}: "${en}" starts each sentence with a capital`)
      for (const word of words.slice(1)) {
        const bare = word.replace(/^[("]+|[".,:)]+$/g, '')
        assert.ok(!/^[A-Z][a-z]/.test(bare) || KEEP_CASE.has(bare), `${key}: "${en}" is not sentence case (${bare})`)
      }
    }
  }
})
