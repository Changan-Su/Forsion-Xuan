/** Smoke test of the agent core in a real (headless) browser with the packaged engine and fonts.
 *  Run after `npm run build`:  npm run smoke:agent   (PNG written to $TMPDIR/xuan-agent-smoke-*.png, path printed)
 *  Covers: ops across several edit() calls (add with Chinese labels → connect / restyle → delete), a 5-node LR graph,
 *  a Mermaid flowchart, PNG export, element completeness, CJK font loading, and agent writes in the board's undo
 *  history (mounts the real Canvas). */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { openAgentPage } = require('./agent-page.cjs')

const ok = (msg) => console.log('  ✓ ' + msg)
const byId = (scene) => new Map(scene.elements.map((e) => [e.id, e]))

/** Every element is complete, ids unique, indices strictly increasing, bindings consistent both ways. */
function assertComplete(scene, label) {
  const els = scene.elements
  const ids = new Set()
  let prev = ''
  for (const e of els) {
    assert.ok(typeof e.id === 'string' && !ids.has(e.id), `${label}: unique id ${e.id}`)
    ids.add(e.id)
    for (const k of ['type', 'x', 'y', 'width', 'height', 'version', 'versionNonce', 'seed', 'strokeColor', 'backgroundColor', 'roughness', 'opacity', 'groupIds', 'updated'])
      assert.ok(e[k] !== undefined, `${label}: ${e.id} has ${k}`)
    assert.ok(typeof e.index === 'string' && e.index > prev, `${label}: index of ${e.id} (${e.index}) after ${prev}`)
    prev = e.index
  }
  const m = byId(scene)
  for (const e of els) {
    if (e.isDeleted) continue
    if (e.type === 'text') {
      assert.ok(e.width > 0 && e.height > 0, `${label}: text ${e.id} measured`)
      assert.equal(e.rawText, e.originalText, `${label}: rawText in step`)
      if (e.containerId) assert.ok(m.get(e.containerId).boundElements.some((b) => b.id === e.id), `${label}: container lists label ${e.id}`)
    }
    for (const b of e.boundElements ?? []) {
      const o = m.get(b.id)
      if (b.type === 'text') assert.equal(o.containerId, e.id, `${label}: label ${b.id} points back`)
      else if (!o.isDeleted) assert.ok(o.startBinding?.elementId === e.id || o.endBinding?.elementId === e.id, `${label}: arrow ${b.id} binds ${e.id}`)
    }
    for (const k of ['startBinding', 'endBinding']) {
      if (!e[k]) continue
      const t = m.get(e[k].elementId)
      assert.ok(t && !t.isDeleted && t.boundElements.some((b) => b.id === e.id), `${label}: ${e.id}.${k} target lists it`)
    }
  }
}

function assertBumped(before, after, ids, label) {
  const b = byId(before)
  const a = byId(after)
  for (const id of ids) {
    assert.equal(a.get(id).version, b.get(id).version + 1, `${label}: ${id} version + 1`)
    assert.notEqual(a.get(id).versionNonce, b.get(id).versionNonce, `${label}: ${id} new nonce`)
  }
}

async function main() {
  const page = await openAgentPage()
  try {
    console.log('ops')
    const empty = { type: 'excalidraw', version: 2, source: 'smoke', elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} }
    const r1 = await page.edit(empty, {
      ops: [
        { op: 'add', type: 'rectangle', tempId: 'login', label: '登录页面', x: 0, y: 0, style: { backgroundColor: '#e7f5ff', strokeColor: '#1971c2' } },
        { op: 'add', type: 'diamond', tempId: 'check', label: '账号密码正确？', at: { right_of: 'login', gap: 140 } },
        { op: 'add', type: 'ellipse', tempId: 'home', label: '首页 Home', at: { right_of: 'check', gap: 140 } },
        { op: 'add', type: 'text', tempId: 'note', text: '用户登录流程', at: { above: 'check', gap: 40 }, style: { fontSize: 28 } },
      ],
    })
    assert.deepEqual(r1.errors, [])
    assert.deepEqual(Object.keys(r1.idMap).sort(), ['check', 'home', 'login', 'note'])
    assert.equal(r1.changed.added.length, 4)
    assertComplete(r1.scene, 'add')
    const m1 = byId(r1.scene)
    for (const k of ['login', 'check', 'home']) {
      const c = m1.get(r1.idMap[k])
      const t = m1.get(c.boundElements.find((b) => b.type === 'text').id)
      assert.ok(Math.abs(t.x + t.width / 2 - (c.x + c.width / 2)) < 1 && Math.abs(t.y + t.height / 2 - (c.y + c.height / 2)) < 1, `${k} label centred`)
    }
    assert.deepEqual(r1.issues, [])
    ok('added 3 shapes with Chinese labels + a title, labels measured and centred, no layout issues')
    // Checked before any render: edit() itself must have loaded the faces it measured with.
    const fonts = (await page.fonts()).filter((f) => f.status === 'loaded').map((f) => f.family)
    assert.ok(fonts.includes('Xiaolai'), `Xiaolai loaded by edit() (have ${[...new Set(fonts)].join(', ')})`)
    assert.ok(fonts.includes('Excalifont'))
    ok(`edit() loaded the fonts before measuring: ${[...new Set(fonts)].join(', ')}`)

    const before2 = JSON.stringify(r1.scene)
    const { login, check, home, note } = r1.idMap
    const r2 = await page.edit(r1.scene, {
      ops: [
        { op: 'connect', tempId: 'e1', from: login, to: check, label: '提交' },
        { op: 'connect', tempId: 'e2', from: check, to: home, label: '是' },
        { op: 'update', id: home, style: { backgroundColor: '#ebfbee', strokeColor: '#2f9e44' }, label: '首页' },
      ],
    })
    assert.deepEqual(r2.errors, [])
    assert.equal(JSON.stringify(r1.scene), before2, 'input scene untouched')
    assertComplete(r2.scene, 'connect')
    assertBumped(r1.scene, r2.scene, [login, check, home], 'connect')
    const m2 = byId(r2.scene)
    assert.deepEqual([m2.get(note).version, m2.get(note).versionNonce], [m1.get(note).version, m1.get(note).versionNonce], 'untouched title keeps version')
    for (const k of ['e1', 'e2']) {
      const a = m2.get(r2.idMap[k])
      assert.ok(a.startBinding && a.endBinding, `${k} bound both ends`)
      assert.ok(a.boundElements.some((b) => b.type === 'text'), `${k} has a label`)
    }
    assert.equal(m2.get(m2.get(home).boundElements.find((b) => b.type === 'text').id).text, '首页')
    assert.equal(m2.get(m2.get(home).boundElements.find((b) => b.type === 'text').id).strokeColor, '#2f9e44', 'label follows stroke colour')
    ok('connected existing shapes from a later call (bindings both ways), restyled and relabelled one')

    const r3 = await page.edit(r2.scene, { ops: [{ op: 'delete', ids: [check] }] })
    assert.deepEqual(r3.errors, [])
    assertComplete(r3.scene, 'delete')
    const m3 = byId(r3.scene)
    assert.equal(m3.get(check).isDeleted, true)
    assert.equal(m3.get(m2.get(check).boundElements.find((b) => b.type === 'text').id).isDeleted, true, 'label tombstoned')
    assert.equal(m3.get(r2.idMap.e1).endBinding, null)
    assert.equal(m3.get(r2.idMap.e2).startBinding, null)
    assert.deepEqual(r3.changed.deleted, [check])
    assertBumped(r2.scene, r3.scene, [check, r2.idMap.e1, r2.idMap.e2], 'delete')
    ok('deleted the decision: tombstone + label, connectors kept but unbound')

    console.log('graph')
    const r4 = await page.edit(r3.scene, {
      graph: {
        direction: 'LR',
        nodes: [
          { id: 'req', label: '需求', shape: 'ellipse' },
          { id: 'design', label: 'Design 设计' },
          { id: 'review', label: '评审通过？', shape: 'diamond' },
          { id: 'build', label: '开发' },
          { id: 'ship', label: '上线 Ship', shape: 'ellipse' },
        ],
        edges: [
          { from: 'req', to: 'design' },
          { from: 'design', to: 'review' },
          { from: 'review', to: 'build', label: '通过' },
          { from: 'review', to: 'design', label: '退回' },
          { from: 'build', to: 'ship' },
        ],
      },
    })
    assert.deepEqual(r4.errors, [])
    assertComplete(r4.scene, 'graph')
    const m4 = byId(r4.scene)
    const g = (k) => m4.get(r4.idMap[k])
    assert.ok(g('req').x < g('design').x && g('design').x < g('review').x && g('review').x < g('build').x && g('build').x < g('ship').x, 'LR ranks')
    const right = Math.max(...r3.scene.elements.filter((e) => !e.isDeleted).map((e) => e.x + e.width))
    assert.ok(g('req').x > right, 'placed right of the existing content')
    assert.equal(r4.changed.added.length, 10)
    assert.deepEqual(r4.issues.filter((i) => i.kind !== 'arrow_crosses'), [])
    ok(`5-node LR graph laid out right of the content (${r4.issues.length} crossing note(s))`)

    console.log('mermaid')
    const r5 = await page.edit(r4.scene, {
      mermaid: 'flowchart TD\n  A[打开应用] --> B{已登录?}\n  B -->|是| C[首页]\n  B -->|否| D[登录页]\n  D --> C',
      at: { below: r4.idMap.design, gap: 120 },
    })
    assert.deepEqual(r5.errors, [])
    assertComplete(r5.scene, 'mermaid')
    const m5 = byId(r5.scene)
    assert.equal(m5.get(r5.idMap.B).type, 'diamond')
    assert.ok(m5.get(r5.idMap.A).y > g('design').y + g('design').height, 'placed below the reference')
    ok(`mermaid flowchart → ${r5.changed.added.length} elements, ${r5.issues.length} issue(s)`)

    console.log('render')
    const img = await page.render(r5.scene, { maxSize: 1600 })
    assert.ok(img && img.dataUrl.startsWith('data:image/png;base64,'))
    assert.ok(Math.max(img.width, img.height) <= 1600, 'longest side ≤ maxSize')
    const file = path.join(os.tmpdir(), `xuan-agent-smoke-${Date.now()}.png`)
    fs.writeFileSync(file, Buffer.from(img.dataUrl.split(',')[1], 'base64'))
    const part = await page.render(r5.scene, { ids: [r4.idMap.design, r4.idMap.review] })
    assert.ok(part && part.width < img.width * 2, 'partial render')
    assert.equal(await page.render(r5.scene, { frame: 'nope' }), null)
    ok(`PNG ${img.width}×${img.height} (${Math.round(img.dataUrl.length / 1024)} KB) → ${file}`)


    console.log('board history')
    await page.mountCanvas(r1.scene)
    const live = (s) => s.elements.filter((e) => !e.isDeleted).map((e) => e.id).sort()
    await page.applyRemote(r2.scene, { agentTurn: 'run-1' })
    // The open board must hold exactly what was written (else it drifts from disk and saves a new revision).
    const shown = byId(await page.canvasScene())
    for (const e of r2.scene.elements) {
      const c = shown.get(e.id)
      assert.ok(c, `canvas has ${e.id}`)
      assert.deepEqual([c.version, c.versionNonce, c.isDeleted], [e.version, e.versionNonce, e.isDeleted], `canvas keeps ${e.id} as written`)
      if (e.type === 'arrow') {
        assert.deepEqual(c.points, e.points, `canvas keeps ${e.id} points`)
        assert.deepEqual([c.startBinding, c.endBinding], [e.startBinding, e.endBinding], `canvas keeps ${e.id} bindings`)
      }
    }
    await page.undo()
    const undone = await page.canvasScene()
    assert.deepEqual(live(undone), live(r1.scene), 'Ctrl+Z removes what the agent added')
    const um = byId(undone)
    const homeLabel = (m, s) => m.get(s.get(home).boundElements.find((b) => b.type === 'text').id)
    assert.equal(um.get(home).backgroundColor, m1.get(home).backgroundColor, 'Ctrl+Z restores the fill')
    assert.equal(homeLabel(um, um).text, homeLabel(m1, m1).text, 'Ctrl+Z restores the label')
    ok('agent write (agentTurn) is shown exactly as written and is one undo step (adds, fill and label revert)')
    await page.mountCanvas(r1.scene)
    await page.applyRemote(r2.scene)
    await page.undo()
    assert.deepEqual(live(await page.canvasScene()), live(r2.scene), 'remote merge stays out of history')
    ok('remote merge without agentTurn is not undoable (unchanged behaviour)')

    assert.deepEqual(page.errors.filter((e) => !/Failed to load resource|net::ERR_FAILED/.test(e)), [], 'no page errors')
    console.log('agent smoke passed')
  } finally {
    await page.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
