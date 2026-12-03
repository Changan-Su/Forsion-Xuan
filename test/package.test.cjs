const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const root = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

test('the npm entry activates one versioned core renderer', () => {
  const manifest = JSON.parse(read('manifest.json'))
  const scope = {}
  vm.runInNewContext(read('assets/renderer.js'), scope)
  assert.equal(scope.ForsionXuanRenderer.version, manifest.version)
  assert.equal(typeof scope.ForsionXuanRenderer.open, 'function')
  const dispose = () => {}
  assert.equal(new Function('ctx', read(manifest.main))({ xuan: { activate(api) { assert.equal(api, 1); return dispose } } }), dispose)
})

test('the package contains the patched engine, styles and offline font files', () => {
  const engine = read('assets/excalidraw.js')
  assert.ok(engine.includes('globalThis.__forsionPenPatch=5;'))
  assert.ok(engine.includes('globalThis.__forsionTextPatch=1;'))
  assert.ok(read('assets/renderer.css').includes('.amx-'))
  assert.ok(read('assets/excalidraw.css').includes('.excalidraw'))
  assert.ok(fs.readdirSync(path.join(root, 'assets/fonts/Excalifont')).some(n => n.endsWith('.woff2')))
})
