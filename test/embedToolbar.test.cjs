// 嵌入精简外壳的工具岛(src/EmbedToolbar.tsx):精简六颗 + 「⋯」、展开成完整三段、当前工具不在六颗里时「⋯」亮起。
// 源码用 esbuild 现打成 CJS,宿主模块(@xuan/host)与引擎桥(forkRuntime)换成桩,React 走服务端渲染出 HTML 来数。
const assert = require('node:assert/strict')
const test = require('node:test')
const { before } = test
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const stubs = {
  name: 'stubs',
  setup(build) {
    build.onResolve({ filter: /^@xuan\/host$/ }, () => ({ path: 'host', namespace: 'stub' }))
    build.onResolve({ filter: /\/forkRuntime$/ }, () => ({ path: 'forkRuntime', namespace: 'stub' }))
    build.onLoad({ filter: /^host$/, namespace: 'stub' }, () => ({
      contents: `const t = (k) => k
        module.exports = { registerMessages() {}, translate: t, useI18n: () => ({ t }) }`,
    }))
    build.onLoad({ filter: /^forkRuntime$/, namespace: 'stub' }, () => ({ contents: 'module.exports = { CaptureUpdateAction: {} }' }))
  },
}

async function load() {
  const out = await esbuild.build({
    entryPoints: [path.join(root, 'src/EmbedToolbar.tsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', target: 'es2022',
    external: ['react', 'react-dom', 'lucide-react'], plugins: [stubs], logLevel: 'silent',
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, (id) => require(require.resolve(id, { paths: [root] })))
  return mod.exports
}

let EmbedToolbar, EMBED_TOOLS
before(async () => ({ default: EmbedToolbar, EMBED_TOOLS } = await load()))
const React = require(require.resolve('react', { paths: [root] }))
const { renderToStaticMarkup } = require(require.resolve('react-dom/server', { paths: [root] }))

const ui = (over = {}) => ({
  tool: 'selection', locked: false, snapshot: null, capRound: null,
  grid: false, gridSize: 20, gridStep: 5, snap: false, view: false, zen: false, pen: false, penDetected: false, idle: true, ...over,
})
const refs = (penActive = null) => ({ pen: { current: { active: penActive } }, group: { current: { shape: 'rectangle', line: 'arrow' } } })
const render = (props) =>
  renderToStaticMarkup(React.createElement(EmbedToolbar, { api: {}, ui: ui(), refs: refs(), open: false, onToggle() {}, ...props }))
const tools = (html) => [...html.matchAll(/data-tool="([a-z]+)"/g)].map((m) => m[1])
const more = (html) => html.match(/<button[^>]*data-more=""[^>]*>/)[0]

test('collapsed: six tools in order, then a separator and the more button', () => {
  assert.deepEqual([...EMBED_TOOLS], ['selection', 'shape', 'line', 'freedraw', 'text', 'eraser'])
  const html = render()
  assert.deepEqual(tools(html), [...EMBED_TOOLS])
  assert.equal((html.match(/data-more=""/g) || []).length, 1)
  assert.ok(html.indexOf('amx-toolbar-sep') < html.indexOf('data-more'))
  assert.match(more(html), /aria-expanded="false"/)
  assert.match(more(html), /title="boardtoolbar\.more"/)
  // 数字键照完整布局的中段:文字是第 6 个(荧光笔占着 5);提示与整条工具胶囊同一个格式「名字 字母 · 数字」
  assert.match(html, /title="boardtoolbar\.toolText T · 6"/)
  assert.match(html, /data-tool="text" data-digit="6"/)
  assert.match(html, /aria-keyshortcuts="T 6"/)
  // 合并按钮写当前成员
  assert.match(html, /title="boardtoolbar\.shapeRectangle R · 2"/)
  // 选中底是整条工具胶囊那块滑块
  assert.equal((html.match(/amx-tool-thumb/g) || []).length, 1)
})

test('compact buttons carry the same hint and shortcut attributes as the full toolbar', () => {
  const attrs = (html, id) => html.match(new RegExp(`<button[^>]*data-tool="${id}"[^>]*>`))[0]
    .match(/ (title|data-digit|aria-keyshortcuts|aria-label)="[^"]*"/g).sort()
  const compact = render()
  const full = render({ open: true })
  for (const id of EMBED_TOOLS) assert.deepEqual(attrs(compact, id), attrs(full, id), id)
})

test('expanded: the full three-segment layout with the more button at the end of the same strip', () => {
  const html = render({ open: true })
  assert.deepEqual(tools(html), ['lock', 'hand', 'selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser', 'frame', 'laser'])
  assert.equal((html.match(/data-seg="/g) || []).length, 3)
  assert.match(more(html), /aria-expanded="true"/)
  assert.doesNotMatch(more(html), /data-on/)
  assert.ok(html.lastIndexOf('data-tool=') < html.indexOf('data-more'))
})

test('the more button lights up only when none of the six compact tools is current', () => {
  assert.doesNotMatch(more(render()), /data-on/)
  // 锁是修饰不是工具:带着锁用选择工具,「⋯」不该亮
  assert.doesNotMatch(more(render({ ui: ui({ locked: true }) })), /data-on/)
  assert.match(more(render({ ui: ui({ tool: 'hand' }) })), /data-on/)
  assert.match(more(render({ ui: ui({ tool: 'laser' }) })), /data-on/)
  // 荧光笔 = freedraw + 荧光笔笔预设;画笔那颗不亮,「⋯」亮
  const hl = render({ ui: ui({ tool: 'freedraw' }), refs: refs('highlighter') })
  assert.match(more(hl), /data-on/)
  assert.doesNotMatch(hl.match(/<button[^>]*data-tool="freedraw"[^>]*>/)[0], /data-on/)
  assert.doesNotMatch(more(render({ ui: ui({ tool: 'freedraw' }) })), /data-on/)
  assert.doesNotMatch(more(render({ ui: ui({ tool: 'diamond' }) })), /data-on/)
})

test('without an engine API nothing is rendered', () => {
  assert.equal(render({ api: null }), '')
})
