// Agent core, engine-free half (placement, tempIds / idMap, ops, graph layering, mermaid, check, render selection).
// The engine half (element completion, text metrics, PNG export) is covered by `npm run smoke:agent`.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xuan-agent-')), 'pure.cjs')
esbuild.buildSync({ entryPoints: [path.join(root, 'src/agent/pure.ts')], bundle: true, format: 'cjs', platform: 'node', target: 'es2022', outfile, logLevel: 'silent' })
const A = require(outfile)

/** Fake engine: CJK glyphs one em wide, Latin 0.55 em, line height 1.25. Labels centred like the real one. */
function fakeEngine() {
  let n = 0
  let nonce = 1000
  const measure = ({ text, fontSize }) => {
    const lines = String(text).split('\n')
    const w = Math.max(...lines.map((l) => [...l].reduce((s, ch) => s + (ch.codePointAt(0) > 0x2e80 ? 1 : 0.55), 0)))
    return { width: w * fontSize, height: lines.length * fontSize * 1.25 }
  }
  const base = (o) => ({
    angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
    roughness: 1, opacity: 100, groupIds: [], frameId: null, index: null, roundness: null, seed: 1, version: 1, versionNonce: 1,
    isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, ...o,
  })
  const label = (container, spec) => {
    const m = measure({ text: spec.text, fontSize: spec.fontSize ?? 20 })
    const c = { ...container }
    if (c.type !== 'arrow' && m.height + 10 > c.height) c.height = m.height + 10
    const cx = c.type === 'arrow' ? c.x + c.points.at(-1)[0] / 2 : c.x + c.width / 2
    const cy = c.type === 'arrow' ? c.y + c.points.at(-1)[1] / 2 : c.y + c.height / 2
    const t = base({
      id: spec.id, type: 'text', x: cx - m.width / 2, y: cy - m.height / 2, width: m.width, height: m.height, text: spec.text,
      originalText: spec.text, rawText: spec.text, fontSize: spec.fontSize ?? 20, fontFamily: spec.fontFamily ?? 5, lineHeight: 1.25,
      textAlign: spec.textAlign ?? 'center', verticalAlign: 'middle', containerId: c.id, autoResize: true, strokeColor: spec.strokeColor ?? '#1e1e1e',
    })
    return { container: c, text: t }
  }
  /** Greedy word wrap with the same metrics (the real engine uses the fork's wrapText). */
  const wrap = ({ text, fontSize }, maxWidth) => {
    const lines = []
    for (const para of String(text).split('\n')) {
      let line = ''
      for (const word of para.split(' ')) {
        const next = line ? `${line} ${word}` : word
        if (line && measure({ text: next, fontSize }).width > maxWidth) {
          lines.push(line)
          line = word
        } else line = next
      }
      lines.push(line)
    }
    const out = lines.join('\n')
    return { text: out, ...measure({ text: out, fontSize }) }
  }
  return {
    ensureFonts: async () => {},
    measure,
    wrap,
    create(skel) {
      const el = base({ ...skel.props, id: skel.id, type: skel.type, x: skel.x, y: skel.y, width: skel.width ?? 100, height: skel.height ?? 100 })
      if (skel.type === 'text') {
        const m = measure({ text: skel.text, fontSize: skel.fontSize ?? 20 })
        Object.assign(el, { text: skel.text, originalText: skel.text, rawText: skel.text, fontSize: skel.fontSize ?? 20, width: m.width, height: m.height, containerId: null })
      }
      if (skel.type === 'frame') el.name = skel.name ?? null
      if (skel.points) Object.assign(el, { points: skel.points, startBinding: null, endBinding: null })
      if (!skel.label) return [el]
      const { container, text } = label(el, skel.label)
      container.boundElements = [{ id: text.id, type: 'text' }]
      return [container, text]
    },
    layoutLabel: label,
    syncIndices(els) {
      const out = new Map()
      let prev = 'a0'
      for (const e of els) {
        if (typeof e.index === 'string' && e.index > prev) prev = e.index
        else {
          prev += 'V'
          out.set(e.id, prev)
        }
      }
      return out
    },
    randomId: () => `n${++n}`,
    randomNonce: () => ++nonce,
    now: () => 1_700_000_000_000,
  }
}

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({
  id, type: 'rectangle', x, y, width: w, height: h, angle: 0, version: 3, versionNonce: 111, index: `a${id}`, isDeleted: false,
  groupIds: [], frameId: null, boundElements: null, strokeWidth: 2, ...extra,
})
const edit = (scene, req) => A.editScene(fakeEngine(), scene, req)
const byId = (scene) => new Map(scene.elements.map((e) => [e.id, e]))

test('placement: right_of / below / combined axes, collision nudging', () => {
  const ref = { minX: 0, minY: 0, maxX: 100, maxY: 50 }
  assert.deepEqual(A.placeRelative({ right_of: 'r' }, 40, 20, () => ref), { x: 160, y: 15, dir: 'right' })
  assert.deepEqual(A.placeRelative({ below: 'r', gap: 10 }, 40, 20, () => ref), { x: 30, y: 60, dir: 'down' })
  assert.deepEqual(A.placeRelative({ left_of: 'r', above: 'r', gap: 0 }, 40, 20, () => ref), { x: -40, y: -20, dir: 'left' })
  assert.equal(A.placeRelative({ gap: 4 }, 1, 1, () => ref), null)
  assert.deepEqual(A.nudgeFree(0, 0, 50, 50, 'right', [{ minX: 10, minY: 10, maxX: 80, maxY: 40 }], 20), { x: 100, y: 0 })
})

test('add: tempIds, preferred ids kept unless taken (tombstones count), relative placement inside the batch', async () => {
  const scene = { elements: [rect('r1', 0, 0), { ...rect('gone', 500, 500), isDeleted: true }], appState: {} }
  const res = await edit(scene, {
    ops: [
      { op: 'add', type: 'rectangle', tempId: 'a', label: '登录页面', at: { right_of: 'r1' } },
      { op: 'add', type: 'ellipse', id: 'gone', tempId: 'b', label: 'Done', at: { below: 'a', gap: 40 } },
      { op: 'add', type: 'diamond', id: 'keepme', label: 'OK?', x: 0, y: 300 },
    ],
  })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const a = m.get(res.idMap.a)
  assert.ok(a, 'tempId a resolved')
  assert.equal(a.x, 0 + 100 + 60, 'right_of default gap 60')
  assert.equal(Math.round(a.y + a.height / 2), 30, 'centred on the reference')
  assert.notEqual(res.idMap.gone, 'gone', 'tombstone id is not reused')
  assert.equal(res.idMap.b, res.idMap.gone)
  const b = m.get(res.idMap.b)
  assert.equal(b.y, a.y + a.height + 40)
  assert.ok(m.has('keepme') && !('keepme' in res.idMap), 'free preferred id kept, not reported')
  const label = m.get(a.boundElements[0].id)
  assert.equal(label.containerId, a.id)
  assert.equal(label.text, '登录页面')
  assert.ok(label.width > 0 && label.height > 0)
  assert.deepEqual(res.changed.added.sort(), [res.idMap.a, res.idMap.b, 'keepme'].sort())
  for (const id of res.changed.added) assert.ok(typeof m.get(id).index === 'string', 'indices assigned')
})

test('edit never mutates the input; untouched elements keep version and nonce', async () => {
  const scene = { elements: [rect('r1', 0, 0), rect('r2', 400, 0), rect('r3', 0, 400)], appState: { viewBackgroundColor: '#fff' } }
  const before = JSON.stringify(scene)
  const res = await edit(scene, { ops: [{ op: 'connect', from: 'r1', to: 'r2', label: 'calls' }, { op: 'update', id: 'r1', style: { backgroundColor: '#e7f5ff' } }] })
  assert.deepEqual(res.errors, [])
  assert.equal(JSON.stringify(scene), before)
  const m = byId(res.scene)
  assert.equal(m.get('r3'), scene.elements[2], 'untouched element is the same object')
  for (const id of ['r1', 'r2']) {
    assert.equal(m.get(id).version, 4)
    assert.notEqual(m.get(id).versionNonce, 111)
    assert.equal(m.get(id).updated, 1_700_000_000_000)
  }
  assert.equal(res.scene.appState, scene.appState)
})

test('connect: both bindings, boundElements both ways, ends on the outlines', async () => {
  const scene = { elements: [rect('r1', 0, 0, 100, 60), rect('r2', 400, 0, 100, 60)] }
  const res = await edit(scene, { ops: [{ op: 'connect', tempId: 'e', from: 'r1', to: 'r2' }] })
  const m = byId(res.scene)
  const a = m.get(res.idMap.e)
  assert.equal(a.type, 'arrow')
  assert.equal(a.startBinding.elementId, 'r1')
  assert.equal(a.endBinding.elementId, 'r2')
  assert.ok(m.get('r1').boundElements.some((b) => b.id === a.id && b.type === 'arrow'))
  assert.ok(m.get('r2').boundElements.some((b) => b.id === a.id && b.type === 'arrow'))
  const [p0, p1] = A.absPoints(a)
  assert.equal(Math.round(p0[0]), 106, 'start 5 + strokeWidth/2 outside r1')
  assert.equal(Math.round(p1[0]), 394)
  assert.equal(Math.round(p0[1]), 30)
  assert.deepEqual(res.changed.added, [a.id])
  assert.deepEqual(res.changed.updated.sort(), ['r1', 'r2'])
})

test('connect detours around a shape in the way', async () => {
  const scene = { elements: [rect('r1', 0, 0), rect('mid', 200, 0), rect('r2', 400, 0)] }
  const res = await edit(scene, { ops: [{ op: 'connect', tempId: 'e', from: 'r1', to: 'r2' }] })
  const a = byId(res.scene).get(res.idMap.e)
  assert.equal(a.points.length, 3, 'bent once')
  assert.equal(res.issues.filter((i) => i.kind === 'arrow_crosses').length, 0)
})

test('a return connector between an already connected pair bends instead of overlapping', async () => {
  const res = await edit({ elements: [rect('r1', 0, 0), rect('r2', 400, 0)] }, {
    ops: [{ op: 'connect', tempId: 'go', from: 'r1', to: 'r2' }, { op: 'connect', tempId: 'back', from: 'r2', to: 'r1', label: 'retry' }],
  })
  const m = byId(res.scene)
  assert.equal(m.get(res.idMap.go).points.length, 2)
  assert.equal(m.get(res.idMap.back).points.length, 3)
  assert.ok(Math.abs(A.absPoints(m.get(res.idMap.back))[1][1] - 30) >= 30, 'bent away from the first')
})

test('update: label re-laid out and centred, move carries label and re-aims arrows', async () => {
  const first = await edit({ elements: [rect('r1', 0, 0), rect('r2', 400, 0)] }, {
    ops: [
      { op: 'update', id: 'r1', label: 'short' },
      { op: 'connect', tempId: 'e', from: 'r1', to: 'r2', label: 'go' },
    ],
  })
  assert.deepEqual(first.errors, [])
  const res = await edit(first.scene, { ops: [{ op: 'update', id: 'r1', label: '一个很长很长的标签文字', y: 200 }] })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const r1 = m.get('r1')
  const t = m.get(r1.boundElements.find((b) => b.type === 'text').id)
  assert.equal(t.text, '一个很长很长的标签文字')
  assert.equal(t.rawText, t.text)
  assert.equal(Math.round(t.x + t.width / 2), Math.round(r1.x + r1.width / 2), 'label centred')
  assert.equal(r1.y, 200)
  const arrow = m.get(first.idMap.e)
  const [p0] = A.absPoints(arrow)
  assert.ok(p0[1] > 200, 'arrow start followed the shape')
  const arrowLabel = m.get(arrow.boundElements.find((b) => b.type === 'text').id)
  const [ax, ay] = A.labelAnchor(A.absPoints(arrow))
  assert.equal(Math.round(arrowLabel.x + arrowLabel.width / 2), Math.round(ax))
  assert.equal(Math.round(arrowLabel.y + arrowLabel.height / 2), Math.round(ay))
  assert.ok(res.issues.some((i) => i.kind === 'overflow' && i.ids[0] === 'r1'), 'long label in a 100 px box overflows')
})

test('update: free text with a width the user set keeps it; alignment never re-measures, new text / size wraps inside it', async () => {
  const free = (o = {}) => ({
    id: 't', type: 'text', x: 10, y: 20, width: 120, height: 50, text: 'hello\nworld', originalText: 'hello world', rawText: 'hello world',
    fontSize: 20, fontFamily: 5, lineHeight: 1.25, textAlign: 'left', verticalAlign: 'top', autoResize: false, containerId: null,
    angle: 0, version: 3, versionNonce: 111, index: 'a0', isDeleted: false, groupIds: [], frameId: null, boundElements: null, ...o,
  })
  const aligned = byId((await edit({ elements: [free()] }, { ops: [{ op: 'update', id: 't', style: { textAlign: 'center' } }] })).scene).get('t')
  assert.deepEqual(
    { textAlign: aligned.textAlign, autoResize: aligned.autoResize, width: aligned.width, height: aligned.height, text: aligned.text },
    { textAlign: 'center', autoResize: false, width: 120, height: 50, text: 'hello\nworld' },
  )
  const retext = byId((await edit({ elements: [free()] }, { ops: [{ op: 'update', id: 't', text: 'one two three four five six' }] })).scene).get('t')
  assert.equal(retext.autoResize, false)
  assert.equal(retext.width, 120)
  assert.equal(retext.originalText, 'one two three four five six')
  assert.ok(retext.text.includes('\n'), 'wrapped inside the fixed width')
  assert.equal(retext.height, retext.text.split('\n').length * 25)
  const bigger = byId((await edit({ elements: [free()] }, { ops: [{ op: 'update', id: 't', style: { fontSize: 40 } }] })).scene).get('t')
  assert.deepEqual({ width: bigger.width, autoResize: bigger.autoResize, text: bigger.text }, { width: 120, autoResize: false, text: 'hello\nworld' })
  assert.equal(bigger.height, 2 * 40 * 1.25)
  // Auto-sized text still grows with its content; an engine without a wrapper falls back to that too.
  const auto = byId((await edit({ elements: [free({ autoResize: true })] }, { ops: [{ op: 'update', id: 't', text: 'one two three four five six' }] })).scene).get('t')
  assert.deepEqual({ autoResize: auto.autoResize, text: auto.text, width: Math.round(auto.width) }, { autoResize: true, text: 'one two three four five six', width: Math.round(27 * 0.55 * 20) })
  const { wrap: _wrap, ...noWrap } = fakeEngine()
  const plain = byId((await A.editScene(noWrap, { elements: [free()] }, { ops: [{ op: 'update', id: 't', text: 'one two three' }] })).scene).get('t')
  assert.equal(plain.autoResize, true)
})

test('delete: tombstones incl. bound text, bindings cleaned on both sides', async () => {
  const first = await edit({ elements: [rect('r1', 0, 0), rect('r2', 400, 0), rect('r3', 0, 300)] }, {
    ops: [
      { op: 'update', id: 'r2', label: 'B' },
      { op: 'connect', tempId: 'e1', from: 'r1', to: 'r2' },
      { op: 'connect', tempId: 'e2', from: 'r1', to: 'r3' },
    ],
  })
  const res = await edit(first.scene, { ops: [{ op: 'delete', ids: ['r2', first.idMap.e2] }] })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const r2 = m.get('r2')
  assert.equal(r2.isDeleted, true)
  assert.equal(m.get(r2.boundElements.find((b) => b.type === 'text').id).isDeleted, true, 'label tombstoned')
  const e1 = m.get(first.idMap.e1)
  assert.equal(e1.isDeleted, false, 'arrows into a deleted shape stay')
  assert.equal(e1.endBinding, null, '…but are unbound')
  assert.equal(e1.startBinding.elementId, 'r1')
  assert.ok(!m.get('r3').boundElements.some((b) => b.id === first.idMap.e2), 'deleted arrow removed from its target')
  assert.ok(!m.get('r1').boundElements.some((b) => b.id === first.idMap.e2), '…and its source')
  assert.deepEqual(res.changed.deleted.sort(), ['r2', first.idMap.e2].sort())
  for (const id of res.changed.deleted) assert.equal(m.get(id).version, byId(first.scene).get(id).version + 1)
})

test('errors leave the scene untouched and name the op', async () => {
  const scene = { elements: [rect('r1', 0, 0)] }
  const res = await edit(scene, { ops: [{ op: 'add', type: 'rectangle', tempId: 'x' }, { op: 'update', id: 'nope', label: 'x' }, { op: 'connect', from: 'x', to: 'r1', kind: 'zig' }] })
  assert.equal(res.scene, scene)
  assert.deepEqual(res.changed, { added: [], updated: [], deleted: [] })
  assert.equal(res.errors.length, 2)
  assert.match(res.errors[0], /^op 2 \(update\): no element "nope"/)
  assert.match(res.errors[1], /^op 3 \(connect\): kind must be/)
})

test('move: dx/dy carries labels, frame children and connectors between moved shapes', async () => {
  const first = await edit({ elements: [rect('r1', 0, 0), rect('r2', 300, 0), rect('r3', 0, 300)] }, {
    ops: [{ op: 'connect', tempId: 'a', from: 'r1', to: 'r2' }, { op: 'connect', tempId: 'b', from: 'r2', to: 'r3' }],
  })
  const res = await edit(first.scene, { ops: [{ op: 'move', ids: ['r1', 'r2'], dx: 10, dy: 20 }] })
  const m0 = byId(first.scene)
  const m = byId(res.scene)
  assert.equal(m.get(first.idMap.a).x, m0.get(first.idMap.a).x + 10, 'connector between moved shapes translated')
  assert.notDeepEqual(m.get(first.idMap.b).points, m0.get(first.idMap.b).points, 'connector to a still shape re-aimed')
  assert.equal(m.get('r3').version, m0.get('r3').version, 'unmoved shape untouched')
})

test('frames: membership via frame, children placed inside, frame grows to fit', async () => {
  const res = await edit({ elements: [] }, {
    ops: [
      { op: 'add', type: 'frame', tempId: 'f', label: 'Plan', width: 200, height: 120 },
      { op: 'add', type: 'rectangle', tempId: 'a', label: 'one', frame: 'f' },
      { op: 'add', type: 'rectangle', tempId: 'b', label: 'two', frame: 'f' },
    ],
  })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const f = m.get(res.idMap.f)
  for (const k of ['a', 'b']) {
    const el = m.get(res.idMap[k])
    assert.equal(el.frameId, f.id)
    assert.equal(m.get(el.boundElements[0].id).frameId, f.id, 'label in the frame too')
    assert.ok(el.x >= f.x && el.y >= f.y && el.x + el.width <= f.x + f.width && el.y + el.height <= f.y + f.height)
  }
  assert.equal(f.name, 'Plan')
})

test('graph: layered LR layout, node ids in idMap, all edges bound, no layout issues', async () => {
  const res = await edit({ elements: [rect('old', 0, 0)] }, {
    graph: {
      direction: 'LR',
      nodes: [
        { id: 'start', label: '开始', shape: 'ellipse' },
        { id: 'login', label: '登录' },
        { id: 'ok', label: '成功？', shape: 'diamond' },
        { id: 'home', label: '首页' },
        { id: 'err', label: '提示错误' },
      ],
      edges: [
        { from: 'start', to: 'login' },
        { from: 'login', to: 'ok' },
        { from: 'ok', to: 'home', label: '是' },
        { from: 'ok', to: 'err', label: '否' },
        { from: 'err', to: 'login' },
      ],
    },
  })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const n = (k) => m.get(res.idMap[k])
  assert.ok(n('start').x < n('login').x && n('login').x < n('ok').x && n('ok').x < n('home').x, 'ranks left to right')
  assert.equal(n('home').x + n('home').width / 2, n('err').x + n('err').width / 2, 'siblings share a column')
  assert.ok(n('start').x >= 100 + 100, 'placed right of the existing content')
  const arrows = res.scene.elements.filter((e) => e.type === 'arrow')
  assert.equal(arrows.length, 5)
  for (const a of arrows) assert.ok(a.startBinding && a.endBinding)
  assert.equal(n('ok').type, 'diamond')
  assert.deepEqual(res.issues.filter((i) => i.kind !== 'arrow_crosses'), [])
  assert.equal(res.changed.added.length, 10)
})

test('layeredLayout: chain, cycle and TB direction', () => {
  const nodes = ['a', 'b', 'c'].map((key) => ({ key, w: 100, h: 50 }))
  const lr = A.layeredLayout(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }])
  assert.deepEqual([...['a', 'b', 'c'].map((k) => lr.rank.get(k))], [0, 1, 2])
  assert.equal(lr.pos.get('a').y, lr.pos.get('c').y, 'straight chain')
  const tb = A.layeredLayout(nodes, [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }], { direction: 'TB' })
  assert.ok(tb.pos.get('b').y > tb.pos.get('a').y)
  assert.equal(tb.pos.get('b').y, tb.pos.get('c').y)
  assert.ok(Math.abs(tb.pos.get('b').x - tb.pos.get('c').x) >= 100)
})

test('mermaid: flowchart shapes, chains, labels, styles; state diagrams; unsupported kinds', async () => {
  const { graph } = A.parseMermaid(`flowchart LR
    A[开始] --> B{是否登录?}
    B -->|是| C((首页)) --> D
    B -- 否 --> E["登录<br/>页面"] -.-> A & D
    D --- C
    style A fill:#ffe3e3,stroke:#e03131`)
  assert.equal(graph.direction, 'LR')
  const nodes = Object.fromEntries(graph.nodes.map((n) => [n.id, n]))
  assert.equal(nodes.B.shape, 'diamond')
  assert.equal(nodes.C.shape, 'ellipse')
  assert.equal(nodes.E.label, '登录\n页面')
  assert.equal(nodes.A.style.backgroundColor, '#ffe3e3')
  const edges = graph.edges.map((e) => `${e.from}>${e.to}:${e.label ?? ''}:${e.kind}${e.style?.strokeStyle ? ':dashed' : ''}`)
  assert.deepEqual(edges, ['A>B::arrow', 'B>C:是:arrow', 'C>D::arrow', 'B>E:否:arrow', 'E>A::arrow:dashed', 'E>D::arrow:dashed', 'D>C::line'])
  const st = A.parseMermaid('stateDiagram-v2\n[*] --> Idle\nIdle --> Busy : start\nBusy --> [*]').graph
  assert.deepEqual(st.edges.map((e) => `${e.from}>${e.to}`), ['__start>Idle', 'Idle>Busy', 'Busy>__end'])
  assert.match(A.parseMermaid('sequenceDiagram\nA->>B: hi').error, /not supported offline/)
  const res = await edit({ elements: [] }, { mermaid: 'graph TD\nA --> B\nA --> C' })
  assert.deepEqual(res.errors, [])
  assert.deepEqual(Object.keys(res.idMap).sort(), ['A', 'B', 'C'])
  const bad = await edit({ elements: [] }, { mermaid: 'pie\n"a": 1' })
  assert.match(bad.errors[0], /^mermaid: mermaid "pie" is not supported offline/)
})

test('check: overflow, overlap (zones and groups exempt), arrow_crosses, onlyIds', () => {
  const t = (id, containerId, w, h) => ({ id, type: 'text', x: 0, y: 0, width: w, height: h, containerId, version: 1, versionNonce: 1 })
  const scene = {
    elements: [
      rect('box', 0, 0, 100, 40, { boundElements: [{ id: 'lbl', type: 'text' }] }),
      t('lbl', 'box', 150, 25),
      rect('a', 300, 0), rect('b', 350, 30),
      rect('zone', 600, 0, 400, 400), rect('inner', 650, 50),
      rect('g1', 0, 500, 100, 60, { groupIds: ['g'] }), rect('g2', 50, 520, 100, 60, { groupIds: ['g'] }),
      rect('s', 0, 800), rect('m', 200, 800), rect('e', 400, 800),
      { id: 'arr', type: 'arrow', x: 106, y: 830, width: 288, height: 0, points: [[0, 0], [288, 0]], version: 1, versionNonce: 1,
        startBinding: { elementId: 's' }, endBinding: { elementId: 'e' } },
    ],
  }
  const issues = A.checkScene(scene)
  const kinds = issues.map((i) => `${i.kind}:${i.ids.join(',')}`)
  assert.deepEqual(kinds, ['overflow:box', 'overlap:a,b', 'arrow_crosses:arr,m'])
  assert.deepEqual(A.checkScene(scene, ['b']).map((i) => i.kind), ['overlap'])
  assert.deepEqual(A.checkScene(scene, ['zone', 'g1']), [])
})

test('render selection: frame, ids plus labels and connectors between them', () => {
  const els = [
    { id: 'f', type: 'frame', x: 0, y: 0, width: 10, height: 10 },
    rect('in', 0, 0, 10, 10, { frameId: 'f', boundElements: [{ id: 'l', type: 'text' }] }),
    { id: 'l', type: 'text', containerId: 'in', frameId: 'f' },
    rect('out', 50, 0),
    rect('out2', 90, 0),
    { id: 'x', type: 'arrow', startBinding: { elementId: 'out' }, endBinding: { elementId: 'out2' }, boundElements: [{ id: 'xl', type: 'text' }] },
    { id: 'xl', type: 'text', containerId: 'x' },
    { id: 'y', type: 'arrow', startBinding: { elementId: 'out' }, endBinding: { elementId: 'in' } },
    { ...rect('dead', 0, 0), isDeleted: true },
  ]
  assert.deepEqual(A.selectForRender(els, { frame: 'f' }).elements.map((e) => e.id), ['f', 'in', 'l'])
  assert.deepEqual(A.selectForRender(els, { ids: ['out', 'out2'] }).elements.map((e) => e.id), ['out', 'out2', 'x', 'xl'])
  assert.deepEqual(A.selectForRender(els, { ids: ['l'] }).elements.map((e) => e.id), ['in', 'l'])
  assert.equal(A.selectForRender(els).elements.length, 8)
  assert.deepEqual(A.selectForRender(els, { frame: 'nope' }).elements, [])
  assert.equal(A.clampMaxSize(99999), 2400)
  assert.equal(A.clampMaxSize(undefined), 1600)
  assert.equal(A.exportScale(100, 50, 1600), 2, 'small scenes are drawn at 2×, never more')
  assert.equal(A.exportScale(3200, 100, 1600), 0.5)
})

test('check: a connector label longer than its connector is an overflow', async () => {
  const res = await edit({ elements: [rect('r1', 0, 0), rect('r2', 140, 0)] }, { ops: [{ op: 'connect', tempId: 'e', from: 'r1', to: 'r2', label: 'a long label here' }] })
  assert.deepEqual(res.issues.map((i) => `${i.kind}:${i.ids[0]}`), [`overflow:${res.idMap.e}`])
  const roomy = await edit({ elements: [rect('r1', 0, 0), rect('r2', 400, 0)] }, { ops: [{ op: 'connect', from: 'r1', to: 'r2', label: 'a long label here' }] })
  assert.deepEqual(roomy.issues, [])
})

test('malformed requests answer errors instead of throwing', async () => {
  const scene = { elements: [rect('r1', 0, 0)] }
  for (const req of [null, { graph: { nodes: 'x' } }, { ops: 'x' }, { ops: [null, 5] }, { ops: [{ op: 'move', ids: ['r1'], at: 'x' }] }, { graph: { nodes: [{ id: 'a', label: 1 }] } }]) {
    const res = await edit(scene, req)
    assert.ok(res.errors.length, JSON.stringify(req))
    assert.equal(res.scene, scene)
  }
  const broken = await edit({ elements: [rect('r1', 0, 0)] }, { ops: [{ op: 'add', type: 'rectangle', label: 'x' }] })
  assert.deepEqual(broken.errors, [])
})

test('delete: a frame releases its contents (as the editor does)', async () => {
  const first = await edit({ elements: [] }, {
    ops: [{ op: 'add', type: 'frame', tempId: 'f', label: 'F' }, { op: 'add', type: 'rectangle', tempId: 'a', label: 'kept', frame: 'f' }],
  })
  const res = await edit(first.scene, { ops: [{ op: 'delete', ids: [first.idMap.f] }] })
  assert.deepEqual(res.errors, [])
  const m = byId(res.scene)
  const a = m.get(first.idMap.a)
  assert.equal(m.get(first.idMap.f).isDeleted, true)
  assert.equal(a.isDeleted, false)
  assert.equal(a.frameId, null)
  assert.equal(m.get(a.boundElements[0].id).frameId, null, 'its label too')
  assert.deepEqual(res.changed.deleted, [first.idMap.f])
  assert.deepEqual(res.changed.updated, [first.idMap.a])
})

test('mermaid: statements it cannot read are errors naming the line', () => {
  assert.match(A.parseMermaid('flowchart LR\n  A --> B\n  api-gateway --> db').error, /^line 3: cannot read "-gateway --> db"/)
  assert.match(A.parseMermaid('graph TD\n  "quoted" --> B').error, /^line 2: cannot read/)
  assert.match(A.parseMermaid('stateDiagram-v2\n  state Busy {\n  A --> B\n  }').error, /composite states/)
  const ok = A.parseMermaid('stateDiagram-v2\n  state pick <<choice>>\n  note right of A\n    some text\n  end note\n  A --> pick\n  pick --> B : yes')
  assert.equal(ok.error, undefined)
  assert.equal(ok.graph.nodes.find((n) => n.id === 'pick').shape, 'diamond')
})
