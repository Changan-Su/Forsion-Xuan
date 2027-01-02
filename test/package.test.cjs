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
  assert.ok(engine.includes('globalThis.__forsionPenPatch=7;'))
  assert.ok(engine.includes('globalThis.__forsionTextPatch=1;'))
  assert.ok(engine.includes('globalThis.__forsionShellPatch=5;'))
  // the renderer warns on every open when it expects another patch number than the engine carries
  const renderer = read('assets/renderer.js')
  for (const name of ['Pen', 'Shell']) {
    const carried = engine.match(new RegExp(`__forsion${name}Patch=(\\d+);`))[1]
    assert.equal(renderer.match(new RegExp(`__forsion${name}Patch!==(\\d+)`))[1], carried, `${name} patch number`)
  }
  assert.ok(engine.includes('l,t,this.state,A=>He(A,this.state),this),'), 'both pen hooks pass the same app')
  assert.ok(read('assets/renderer.css').includes('.amx-'))
  assert.ok(read('assets/excalidraw.css').includes('.excalidraw'))
  assert.ok(fs.readdirSync(path.join(root, 'assets/fonts/Excalifont')).some(n => n.endsWith('.woff2')))
})

/** 压缩包是长行:按子串数次数(grep -c 数的是行)。 */
const count = (src, needle) => src.split(needle).length - 1

test('the shell patch lands exactly once at each hook', () => {
  const engine = read('assets/excalidraw.js')
  // api 句柄:动作 / 流程图 / 改字 / 插入 / 素材库
  assert.equal(count(engine, ',__forsionShell:{key:this,run:(n,v)=>'), 1)
  assert.equal(count(engine, 'flow:e=>this.flowchart.handleKeyEvent(e)'), 1)
  // 右栏属性:宿主给了容器才 portal,原式改名 __fsJ 留作退路
  assert.equal(count(engine, 'globalThis.__forsionBoardProps?.(E)'), 1)
  assert.equal(count(engine, '__fsJ=()=>(0,MA.jsx)(aB,{heading:"selectedShapeActions"'), 1)
  assert.equal(count(engine, ',J=()=>(0,MA.jsx)(aB,{heading:"selectedShapeActions"'), 0)
  // 手机档底栏:VsA 唯一的调用点前问同一个钩子(手机选中抽屉的「更多」页),VsA 本身照旧还在
  assert.equal(count(engine, 'globalThis.__forsionBoardProps?.(l)'), 1)
  assert.equal(count(engine, 'children:[globalThis.__forsionBoardProps?.(o)?null:(0,dA.jsxs)("div",{className:"amx-vsa-props"'), 1)
  assert.equal(count(engine, '(0,dA.jsxs)("div",{className:"amx-vsa-undo"'), 1)
  assert.equal(count(engine, '(0,Yt.jsx)(VsA,{appState:A,elementsMap:l.scene.getNonDeletedElementsMap(),renderAction:t.renderAction,app:l,setAppState:o})'), 1)
  assert.equal(count(engine, 'function scheduleTool(app, options, apply)'), 1)
  assert.equal(read('assets/.version').includes('+shell5'), true)
})
test('the painting patch lands exactly once at each hook', () => {
  const engine = read('assets/excalidraw.js')
  assert.ok(engine.includes('globalThis.__forsionPaintPatch=1;'))
  for (const hook of ['paintStatic(', 'pointBounds??', 'sameErasure(', 'keepMap??']) assert.equal(count(engine, `globalThis.__forsionScrollPaint?.${hook}`), 1, hook)
  assert.equal(count(engine, 'canvasNonce:A.canvasNonce,paintState:ZQA(A.appState)'), 1)
  assert.equal(read('assets/.version').endsWith('+paint1'), true)
})
