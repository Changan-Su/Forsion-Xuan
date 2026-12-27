// Ink written on a page that has no canvas yet: who is responsible for it, and when it may leave the screen.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-ink-')), 'inkStore.cjs')
esbuild.buildSync({ entryPoints: [path.join(__dirname, '../src/inkStore.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' })
const { InkStore, inkClip } = require(outfile)

const ink = (page, id) => ({ page, element: { id } })
function setup(answer = () => true) {
  const faces = { a: { image: 'a1' }, b: { image: 'b1' }, c: { image: 'c1' } }
  const stored = []
  const store = new InkStore((id) => faces[id] ?? null, async (page, els) => { stored.push([page, els.map((e) => e.id)]); return answer(page) })
  return { faces, stored, store, ids: (list) => list.map((k) => k.element.id).join() }
}

test('ink: a stroke is offered once and kept until somebody has it', () => {
  const { store, ids } = setup()
  store.add(ink('b', '1'))
  store.add(ink('b', '1'))
  store.add(ink('c', '2'))
  assert.equal(ids(store.waiting()), '1,2')
  assert.equal(ids(store.take()), '1,2')
  assert.equal(ids(store.take()), '', 'a second canvas gets nothing')
  assert.equal(ids(store.shown()), '1,2', 'still on screen')
})

test('ink: the host stores it page by page, and is asked again for what it could not store', async () => {
  let fails = true
  const { store, stored, ids } = setup((page) => { if (page !== 'b' || !fails) return true; throw new Error('disk') })
  store.add(ink('b', '1'))
  store.add(ink('c', '2'))
  store.add(ink('b', '3'))
  const saving = store.save()
  assert.equal(ids(store.take()), '', 'nobody else takes it meanwhile')
  await saving
  assert.deepEqual(stored, [['b', ['1', '3']], ['c', ['2']]])
  assert.equal(ids(store.waiting()), '1,3')
  fails = false
  await store.save((page) => page === 'b')
  assert.equal(ids(store.waiting()), '')
  assert.equal(stored.length, 3)
})

test('ink: it leaves the screen when a fresh picture has it, not before', () => {
  const { store, faces, ids } = setup()
  store.add(ink('b', '1'))
  faces.b = { image: 'b2' }
  store.settle('a')
  assert.equal(ids(store.shown()), '1', 'nobody has it yet: no picture can show it')
  store.take()
  store.settle('a')
  assert.equal(ids(store.shown()), '1')
  faces.b = { image: 'b2', stale: true }
  store.settle('a')
  faces.b = { image: 'b3', stale: true }
  store.settle('a')
  assert.equal(ids(store.shown()), '1', 'a picture that is behind does not count')
  faces.b = { image: 'b3' }
  store.settle('a')
  assert.equal(ids(store.shown()), '')
})

test('ink: undo takes back the last stroke while it waits, and nothing that was handed over', async () => {
  const { store, ids } = setup()
  store.add(ink('b', '1'))
  store.add(ink('b', '2'))
  assert.equal(store.undo(), true)
  assert.equal(ids(store.waiting()), '1')
  await store.save()
  assert.equal(store.undo(), false)
  assert.equal(ids(store.shown()), '1')
})

test('ink: the layer covers the picture pages only', () => {
  const pages = [{ index: 0, x: 0, y: -110, w: 80, h: 100 }, { index: 1, x: 0, y: 0, w: 80, h: 100 }, { index: 2, x: 10, y: 110, w: 60, h: 90 }]
  assert.equal(inkClip(pages, 1, { scrollX: 5, scrollY: 20, zoom: 2 }), 'path("M10 -180h160v200h-160Z M30 260h120v180h-120Z")')
  assert.equal(inkClip(pages.slice(1, 2), 1, { scrollX: 0, scrollY: 0, zoom: 1 }), 'path("M0 0Z")')
})

test('ink: a page that is gone takes its ink along, so it is not there when the page comes back', async () => {
  const { store, ids } = setup()
  store.add(ink('b', '1'))
  store.add(ink('c', '2'))
  store.take()
  store.add(ink('b', '3'))
  let drawn = 0
  store.onChange = () => { drawn++ }
  store.keep(['a', 'c'])
  assert.equal(ids(store.shown()), '2')
  assert.equal(drawn, 1)
  store.keep(['a', 'c'])
  assert.equal(drawn, 1, 'nothing changed')
})
