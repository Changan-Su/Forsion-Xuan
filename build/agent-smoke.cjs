/** Smoke test of the agent core in a real (headless) browser with the packaged engine and fonts.
 *  Run after `npm run build`:  npm run smoke:agent   (PNG written to $TMPDIR/xuan-agent-smoke-*.png, path printed)
 *  Covers: ops across several edit() calls (add with Chinese labels → connect / restyle → delete), a 5-node LR graph,
 *  a Mermaid flowchart, PNG export, element completeness, CJK font loading, board history and camera behaviour
 *  across agent writes (mounts the real Canvas). */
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

async function checkAgentView(page, empty) {
  const pw = page.page
  const canvas = pw.locator('.excalidraw canvas.interactive')
  const toolbar = pw.locator('.excalidraw .App-toolbar')
  const viewport = { x: 0, y: 0, z: 1 }
  const rect = (id, x) => ({ op: 'add', type: 'rectangle', id, x, y: 0, width: 160, height: 80 })
  const edit = async (scene, ...ops) => {
    const result = await page.edit(scene, { ops })
    assert.deepEqual(result.errors, [])
    return result.scene
  }
  const row = await edit(empty, rect('a', 0), rect('b', 220), rect('c', 440))
  const wide = await edit(row, rect('d', 3000))
  const moved = await edit(wide, { op: 'move', ids: ['d'], dx: 3000 })
  assert.equal(byId(moved).get('d').x, 6000)
  const another = await edit(moved, rect('e', 9000))

  // Verify the live geometry even when the camera is expected to stay put. A dropped write must fail the test.
  const geometry = ({ id, type, x, y, width, height }) => ({ id, type, x, y, width, height })
  const apply = async (scene, agentTurn = 'view-1') => {
    await page.applyRemote(scene, { agentTurn })
    const camera = await page.canvasCamera()
    const elements = (await page.canvasScene()).elements.filter(e => !e.isDeleted)
    assert.deepEqual(elements.map(geometry), scene.elements.map(geometry), 'agent view: live rectangles match the write')
    const box = await canvas.boundingBox()
    const bar = await toolbar.boundingBox()
    assert.ok(box?.width && box.height && bar?.height, 'agent view: canvas and floating toolbar are visible')
    return { camera, elements, box, toolbarBottom: bar.y + bar.height }
  }
  const assertFits = ({ camera, elements, box, toolbarBottom }, count) => {
    assert.equal(elements.length, count)
    assert.ok(camera.z > 0 && camera.z <= 1, `zoom ${camera.z}`)
    for (const e of elements) {
      const left = box.x + (e.x + camera.x) * camera.z
      const top = box.y + (e.y + camera.y) * camera.z
      const right = left + e.width * camera.z
      const bottom = top + e.height * camera.z
      assert.ok(left >= box.x && right <= box.x + box.width && top >= Math.max(box.y, toolbarBottom) && bottom <= box.y + box.height,
        JSON.stringify({ id: e.id, left, top, right, bottom, camera, box, toolbarBottom }))
    }
  }
  const start = async () => {
    await page.mountCanvas(empty, { viewport })
    await toolbar.locator('.amx-toolbar:not(.amx-toolbar-measure)').waitFor({ state: 'visible', timeout: 5000 })
    assert.deepEqual(await page.canvasCamera(), viewport, 'agent view: blank canvas at the origin')
    const first = await apply(row)
    assertFits(first, 3)
    return first.camera
  }

  // Keep the second and third writes on the same mount. Collect both fit failures in a regression run.
  await start()
  const second = await apply(wide)
  const third = await apply(moved)
  const next = await apply(another, 'view-2')

  const first = await start()
  await canvas.hover()
  await pw.mouse.wheel(0, 160)
  const panned = await page.canvasCamera(first)
  assert.ok(Math.abs(panned.y - first.y) > 1 && panned.z === first.z, 'agent view: wheel panned the canvas')
  const afterPan = await apply(wide)

  const failures = []
  const check = (label, verify) => {
    try {
      verify()
      ok(label)
    } catch (error) {
      console.error(`  ✗ ${label}: ${error.message}`)
      failures.push(error)
    }
  }
  check('second write fits all four rectangles below the toolbar at ≤ 100%', () => assertFits(second, 4))
  check('wheel pan between writes keeps the user camera', () => assert.deepEqual(afterPan.camera, panned))
  check('move-only third write refits all four rectangles', () => {
    assert.notDeepEqual(third.camera, second.camera)
    assertFits(third, 4)
  })
  check('new turn leaves visible content in place', () => assert.deepEqual(next.camera, third.camera))

  // The first fit is clamped against the bottom of page one. Each later write extends the paper strip.
  const sheet = await edit(empty, { ...rect('a', 120), y: 900 })
  const sheets = await edit(sheet, { ...rect('b', 120), y: 1900 })
  const three = await edit(sheets, { ...rect('c', 120), y: 3000 })
  await page.mountCanvas(empty, { viewport, paper: 'A4' })
  await toolbar.locator('.amx-toolbar:not(.amx-toolbar-measure)').waitFor({ state: 'visible', timeout: 5000 })
  const initial = await page.canvasCamera()
  const onePage = await apply(sheet)
  const twoPages = await apply(sheets)
  const threePages = await apply(three)
  check('paper correction keeps following across three A4 pages', () => {
    assert.equal(onePage.camera.x, initial.x, 'paper stays horizontally centred')
    assert.notEqual(onePage.camera.y, initial.y)
    assertFits(onePage, 1)
    assertFits(twoPages, 2)
    assertFits(threePages, 3)
  })
  // Touch the top paper limit so the user's own pan also goes through clampView.
  await canvas.hover()
  await pw.mouse.wheel(0, -950)
  const atEdge = await page.canvasCamera(threePages.camera)
  const afterEdge = await apply(await edit(three, { ...rect('d', 120), y: 4300 }))
  check('panning to a paper edge stops following', () => assert.deepEqual(afterEdge.camera, atEdge))

  const beforeHold = await start()
  await canvas.hover({ position: { x: 950, y: 620 } })
  await pw.mouse.down({ button: 'right' })
  let held
  try {
    held = await apply(wide)
  } finally {
    await pw.mouse.up({ button: 'right' })
  }
  const released = await apply(moved)
  check('right button guards before the first drag and releases on mouse up', () => {
    assert.deepEqual(held.camera, beforeHold)
    assertFits(released, 4)
  })

  const beforePicker = await start()
  await pw.locator('.main-menu-trigger').click()
  await pw.locator('.amx-board-portal .color-picker__button').click()
  const picker = pw.locator('body > .amx-board-portal input.color-picker-input')
  await picker.focus()
  assert.ok(await picker.evaluate(el => el === document.activeElement))
  const picking = await apply(wide)
  check('typing in the board colour picker keeps the camera still', () => assert.deepEqual(picking.camera, beforePicker))

  await start()
  await pw.evaluate(() => { document.body.appendChild(document.createElement('textarea')).focus() })
  const chat = pw.locator('body > textarea')
  assert.ok(await chat.evaluate(el => el === document.activeElement))
  const chatting = await apply(wide)
  await chat.evaluate(el => el.remove())
  check('focus in an external chat input still allows following', () => assertFits(chatting, 4))
  if (failures.length) throw new AggregateError(failures, 'agent view')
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

    console.log('fixed-width text')
    // The user narrowed the title to wrap (autoResize false): alignment keeps the width, new text wraps inside it.
    const narrow = { ...r3.scene, elements: r3.scene.elements.map((e) => (e.id === note ? { ...e, autoResize: false, width: 120 } : e)) }
    const r3a = await page.edit(narrow, { ops: [{ op: 'update', id: note, style: { textAlign: 'center' } }] })
    assert.deepEqual(r3a.errors, [])
    const aligned = new Map(r3a.scene.elements.map((e) => [e.id, e])).get(note)
    assert.deepEqual([aligned.textAlign, aligned.autoResize, aligned.width], ['center', false, 120])
    const r3b = await page.edit(narrow, { ops: [{ op: 'update', id: note, text: 'Sign-in flow for returning users' }] })
    assert.deepEqual(r3b.errors, [])
    const wrapped = new Map(r3b.scene.elements.map((e) => [e.id, e])).get(note)
    assert.deepEqual([wrapped.autoResize, wrapped.width, wrapped.originalText], [false, 120, 'Sign-in flow for returning users'])
    assert.ok(wrapped.text.includes('\n') && wrapped.height > 28 * 1.5, `wrapped by the engine (${JSON.stringify(wrapped.text)}, h ${wrapped.height})`)
    ok(`fixed-width text: alignment kept width 120, new text wrapped into ${wrapped.text.split('\n').length} lines`)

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

    console.log('agent view')
    await checkAgentView(page, empty)

    console.log('send to agent')
    // Right-click "Send to Tangu" (onSendToAgent, agentMenu.tsx) on the real mounted canvas. Fixed viewport so scene →
    // screen is plain arithmetic. The live menu skips [data-amx-exit] (the skin's exit-animation clone of a closed menu).
    const VIEW = { x: 120, y: 160, z: 1 }
    const LIVE = '.context-menu-popover:not([data-amx-exit])'
    const ITEM = `${LIVE} [data-testid="sendToAgent"]`
    const pw = page.page
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    const sm = byId(r2.scene)
    const at = async (id) => {
      assert.deepEqual(await page.canvasCamera(), VIEW, 'fixed viewport applied before targeting a shape')
      const e = sm.get(id)
      const r = await pw.evaluate(() => { const b = document.querySelector('.excalidraw').getBoundingClientRect(); return { left: b.left, top: b.top } })
      return { x: r.left + (e.x + e.width / 2 + VIEW.x) * VIEW.z, y: r.top + (e.y + e.height / 2 + VIEW.y) * VIEW.z }
    }
    const blank = async () => {
      const r = await pw.evaluate(() => { const b = document.querySelector('.excalidraw').getBoundingClientRect(); return { right: b.right, bottom: b.bottom } })
      return { x: r.right - 60, y: r.bottom - 90 }
    }
    const openMenu = async (p) => {
      await pw.mouse.click(p.x, p.y, { button: 'right' })
      await pw.waitForSelector(`${LIVE} ul.context-menu > li`, { timeout: 5000 })
    }
    const closeMenu = async () => {
      const b = await blank()
      await pw.mouse.click(b.x - 300, b.y) // outside the menu (Escape does not reach an unfocused menu)
      await pw.waitForFunction((sel) => !document.querySelector(sel), LIVE, { timeout: 5000 })
    }
    const sent = () => pw.evaluate(() => window.__sentToAgent)
    // A stand-in for the skin's exit ghost (not on this branch): first in DOM order, item included, so an unscoped
    // query would hit it — the LIVE-scoped selectors below must not.
    const plantGhost = async () => {
      await pw.evaluate(() => {
        const g = document.createElement('div')
        g.className = 'context-menu-popover'
        g.setAttribute('data-amx-exit', '')
        g.style.display = 'none'
        g.innerHTML = '<ul class="context-menu"><li data-testid="sendToAgent"><button type="button" class="context-menu-item"><div class="context-menu-item__label">ghost</div></button></li></ul>'
        document.querySelector('.excalidraw').prepend(g)
      })
      assert.ok(await pw.evaluate(() => !!document.querySelector('.context-menu-popover [data-testid="sendToAgent"]')?.closest('[data-amx-exit]')), 'ghost planted ahead of the live menu')
    }
    const clickItem = async (n) => {
      await pw.click(ITEM)
      await pw.waitForFunction((k) => window.__sentToAgent.length === k, n, { timeout: 5000 })
      await pw.waitForFunction((sel) => !document.querySelector(sel), LIVE, { timeout: 5000 })
    }
    await page.mountCanvas(r2.scene, { sendToAgent: true, viewport: VIEW })
    await plantGhost()
    await openMenu(await at(login))
    assert.equal(await pw.evaluate((sel) => document.querySelector(sel + ' ul.context-menu > li')?.dataset.testid, LIVE), 'sendToAgent', 'item heads the live menu')
    assert.equal((await pw.textContent(ITEM)).trim(), 'Send to Tangu')
    await clickItem(1)
    const one = (await sent())[0]
    const lr = sm.get(login)
    assert.deepEqual(one.elements, [{ id: login, type: 'rectangle', text: '登录页面' }], 'single element: id, type, label')
    const ll = sm.get(lr.boundElements.find((b) => b.type === 'text').id)
    const bx = Math.floor(Math.min(lr.x, ll.x))
    const by = Math.floor(Math.min(lr.y, ll.y))
    assert.deepEqual(one.bounds, { x: bx, y: by, width: Math.ceil(Math.max(lr.x + lr.width, ll.x + ll.width)) - bx, height: Math.ceil(Math.max(lr.y + lr.height, ll.y + ll.height)) - by }, 'box = shape ∪ label, rounded outward')
    ok('right-click a shape → "Send to Tangu" heads the live menu (exit ghost skipped) → callback gets its id, type, label and box; menu closes')

    // Shift-click adds the ellipse; right-click on an already selected shape keeps both.
    const hp = await at(home)
    await pw.keyboard.down('Shift')
    await pw.mouse.click(hp.x, hp.y)
    await pw.keyboard.up('Shift')
    await openMenu(await at(login))
    await clickItem(2)
    assert.deepEqual((await sent())[1].elements.map((e) => [e.id, e.text]).sort(), [[home, '首页'], [login, '登录页面']].sort(), 'two shapes with labels')
    ok('multi-selection is sent whole (shift-click + right-click)')

    // Select all, then right-click blank canvas: the canvas menu offers it for the kept selection (arrow labels, free text).
    const bp = await blank()
    await pw.mouse.click(bp.x, bp.y)
    await pw.keyboard.press(`${mod}+a`)
    await openMenu(bp)
    await clickItem(3)
    const all = (await sent())[2]
    const want = r2.scene.elements.filter((e) => !e.isDeleted && !(e.type === 'text' && e.containerId))
    assert.deepEqual(all.elements.map((e) => e.id).sort(), want.map((e) => e.id).sort(), 'select all → every element once, bound labels folded')
    const texts = new Map(all.elements.map((e) => [e.id, e.text]))
    assert.equal(texts.get(r2.idMap.e1), '提交', 'arrow label')
    assert.equal(texts.get(r2.idMap.e2), '是', 'arrow label')
    assert.equal(texts.get(note), '用户登录流程', 'free text')
    ok(`select all + right-click blank canvas → ${all.elements.length} elements, arrow labels and free text included`)

    // Nothing selected → the canvas menu has no item.
    await pw.keyboard.press('Escape')
    await pw.mouse.click(bp.x, bp.y)
    await openMenu(bp)
    assert.equal(await pw.$(ITEM), null, 'no item without a selection')
    await closeMenu()
    ok('no selection → no item (canvas menu opened, item absent)')

    // Host without onSendToAgent → never an item, even on a selected shape.
    await page.mountCanvas(r2.scene, { viewport: VIEW })
    await plantGhost()
    await openMenu(await at(login))
    assert.ok(await pw.$(`${LIVE} [data-testid="copy"], ${LIVE} [data-testid="deleteSelectedElements"]`), 'element menu is open')
    assert.equal(await pw.$(ITEM), null, 'no item when the prop is absent')
    await closeMenu()
    assert.deepEqual(await sent(), [])
    ok('prop absent → element menu has no item')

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
