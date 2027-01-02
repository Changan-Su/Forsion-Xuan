// Paper boards in the real canvas: opening size, zoom floor, adding pages, and content that follows its page.
// Run after `npm run build`: npm run smoke:paper
const assert = require('node:assert/strict')
const { openAgentPage } = require('./agent-page.cjs')

const A4 = { w: 794, h: 1123, stride: 1123 + 48 }
const box = (id, x, y, w = 60, h = 40) => ({
  id, type: 'rectangle', x, y, width: w, height: h, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid',
  strokeWidth: 2, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 2,
  versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
})
const scene = (elements) => ({ type: 'excalidraw', version: 2, elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} })

const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' | ' + detail : ''}`)
}

async function device(name, options, size, run) {
  const h = await openAgentPage(options)
  const { page } = h
  await page.addStyleTag({ content: '#canvas{width:100vw;height:100vh}' })
  if (!options.phone && !options.touch) await page.setViewportSize(size)
  const cdp = await page.context().newCDPSession(page)
  const tools = {
    h, page, size, name: (s) => `${name}: ${s}`,
    open: async (elements, settings, viewport) => {
      await h.mountCanvas(scene(elements), { settings: { paper: 'A4', ...settings }, viewport })
      await page.locator('.amx-grid').first().waitFor()
      await page.waitForTimeout(250)
    },
    pages: () => page.evaluate(() => [...document.querySelectorAll('.amx-grid')].map((g) => { const r = g.getBoundingClientRect(); return { page: +g.dataset.page, x: r.x, y: r.y, w: r.width, h: r.height } })),
    cam: () => page.evaluate(() => window.__canvasCamera),
    settle: (ms = 450) => page.waitForTimeout(ms),
    wheel: async (dx, dy, ctrl, at = [size.width / 2, size.height / 2]) => {
      await page.mouse.move(...at)
      if (ctrl) await page.keyboard.down('Control')
      await page.mouse.wheel(dx, dy)
      if (ctrl) await page.keyboard.up('Control')
      await page.waitForTimeout(40)
    },
    // moves: each finger's [from, to]
    touch: async (fingers, steps = 12) => {
      const at = (p) => fingers.map(([a, b], id) => ({ id, x: a[0] + (b[0] - a[0]) * p, y: a[1] + (b[1] - a[1]) * p }))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      for (let i = 1; i <= steps; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) })
        await page.waitForTimeout(16)
      }
      return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    },
    hits: (sel) => page.evaluate((sel) => {
      const el = document.querySelector(sel)
      if (!el) return 'missing'
      const r = el.getBoundingClientRect()
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return el.contains(at) ? 'hit' : `covered by ${at?.className || at?.tagName}`
    }, sel),
  }
  try {
    await run(tools)
    check(tools.name('no page errors'), !h.errors.length, h.errors.slice(0, 2).join(' / '))
  } finally {
    await h.close()
  }
}

const AFTER = '.amx-pageadd[data-end="after"] button:not(.amx-pageadd-del)'
const BEFORE = '.amx-pageadd[data-end="before"] button:not(.amx-pageadd-del)'

async function common(t, { atPageWidth }) {
  const { page, size } = t
  await t.open([box('a', 40, 60)], {})
  let [p] = await t.pages()
  check(t.name(atPageWidth ? 'opens at page width' : 'opens at 100%, whole page width in view'),
    p.x >= 0 && p.x + p.w <= size.width + 0.5 && (atPageWidth ? p.w > size.width * 0.9 : Math.abs(p.w - A4.w) < 1), `x ${p.x.toFixed(0)} w ${p.w.toFixed(0)} of ${size.width}`)
  check(t.name('the page head is not under the top bar'), await page.evaluate((y) => {
    const tops = [...document.querySelectorAll('.App-menu_top > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.height && r.top < 200)
    return tops.every((r) => r.bottom <= y + 1)
  }, p.y), `page top ${p.y.toFixed(0)}`)

  // Content sits on page 3 while the page count was never set: one click, one page.
  await t.open([box('a', 40, 60), box('d', 40, 3 * A4.stride + 100)], {})
  check(t.name('content decides the page count'), (await t.pages()).length === 4)
  for (let i = 0; i < 12; i++) await t.wheel(0, 900)
  await t.settle()
  const hit = await t.hits(AFTER)
  check(t.name('the add-page button at the end can be reached'), hit === 'hit', hit)
  await page.click(AFTER)
  await t.settle(700)
  let all = await t.pages()
  check(t.name('one click adds one page'), all.length === 5, `${all.length} pages`)
  let last = all[all.length - 1]
  check(t.name('and the new page is on screen'), last.y >= 0 && last.y < size.height * 0.5, `top of new page at ${last.y.toFixed(0)}`)
  for (let i = 0; i < 14; i++) await t.wheel(0, -900)
  await t.settle()
  const hitB = await t.hits(BEFORE)
  check(t.name('the add-page button at the start can be reached'), hitB === 'hit', hitB)
  await page.click(BEFORE)
  await t.settle(700)
  all = await t.pages()
  check(t.name('a page added in front is shown'), all[0].page === -1 && all[0].y >= 0 && all[0].y < size.height * 0.5, `page ${all[0].page} top ${all[0].y.toFixed(0)}`)

  // Zoom floor
  await t.open([box('a', 40, 60)], { pageLast: 3 })
  for (let i = 0; i < 25; i++) await t.wheel(0, 400, true)
  await t.settle()
  p = (await t.pages())[0]
  check(t.name('zooming out stops at one whole page'), p.w >= Math.min(size.width * 0.9, 0.4 * A4.w) && p.h <= size.height, `page ${p.w.toFixed(0)}×${p.h.toFixed(0)} in ${size.width}×${size.height}`)
  check(t.name('the page stays centred there'), Math.abs(p.x + p.w / 2 - size.width / 2) < 2, `middle ${(p.x + p.w / 2).toFixed(0)}`)

  // Turning the paper
  const els = [box('top0', 40, 60), box('foot0', 600, 1070), box('foot1', 40, A4.stride + 1070), box('top3', 40, 3 * A4.stride + 60)]
  await t.open(els, {})
  const read = async () => (await t.h.canvasScene()).elements.filter((e) => !e.isDeleted)
  // Any later write shows the moved content; the panel's chip is the only local way in.
  await page.evaluate(() => { window.__before = window.__settings })
  const turn = async (landscape) => {
    await openPaperPanel(t)
    await page.locator('.amx-bs-chip', { hasText: landscape ? 'Landscape' : 'Portrait' }).click()
    await t.settle(500)
    await page.keyboard.press('Escape')
    await t.settle(300)
  }
  await turn(true)
  const land = await read()
  const pageOf = (e, stride) => Math.floor(e.y / stride)
  check(t.name('after turning, everything is on its own page'), JSON.stringify(land.map((e) => pageOf(e, 794 + 48))) === '[0,0,1,3]' && land.every((e) => e.y - pageOf(e, 842) * 842 + e.height <= 794.01), land.map((e) => `${e.id}:${e.y.toFixed(0)}`).join(' '))
  check(t.name('and there are still four pages'), (await t.pages()).length === 4, `${(await t.pages()).length}`)
  await turn(false)
  const back = await read()
  check(t.name('turning back restores size and place'), back.every((e, i) => Math.abs(e.x - els[i].x) < 0.01 && Math.abs(e.y - els[i].y) < 0.01 && Math.abs(e.width - els[i].width) < 0.01), back.map((e) => `${e.id}:${e.x.toFixed(1)},${e.y.toFixed(1)}`).join(' '))

  // Undo brings the content back, and the paper with it
  const paper = () => page.evaluate(() => `${window.__settings.landscape} ${window.__settings.flow}`)
  await turn(true)
  await page.locator('.excalidraw canvas').last().click({ position: { x: size.width / 2, y: size.height * 0.6 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await t.settle(500)
  const undone = await read()
  check(t.name('undo turns the paper back together with the content'), (await paper()) === 'false v' && undone.every((e, i) => Math.abs(e.y - els[i].y) < 0.01), `${await paper()} ${undone.map((e) => e.y.toFixed(0)).join(' ')}`)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z')
  await t.settle(500)
  const redone = await read()
  check(t.name('redo turns both again'), (await paper()) === 'true v' && redone.every((e, i) => Math.abs(e.y - land[i].y) < 0.01), `${await paper()} ${redone.map((e) => e.y.toFixed(0)).join(' ')}`)
  await turn(false)
  check(t.name('and turning back after that still restores everything'), (await read()).every((e, i) => Math.abs(e.y - els[i].y) < 0.01 && Math.abs(e.width - els[i].width) < 0.01))

  // Two choices before the host has saved the first
  await openPaperPanel(t)
  await page.evaluate(() => { for (const label of ['Landscape', 'Left to right']) [...document.querySelectorAll('.amx-bs-chip')].find((b) => b.textContent.trim() === label).click() })
  await t.settle(600)
  await page.keyboard.press('Escape')
  const both = await read()
  check(t.name('two quick choices move the content once, to the final layout'), (await paper()) === 'true h' && JSON.stringify(both.map((e) => Math.floor(e.x / (1123 + 48)))) === '[0,0,1,3]' && both.every((e) => e.y + e.height <= 794.01), `${await paper()} ${both.map((e) => `${e.id}:${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' ')}`)

  // A deletion made here survives the move: an older copy from another device must not bring it back
  await t.open([box('gone', 300, 300)], {})
  const older = await t.h.canvasScene()
  await page.locator('.excalidraw canvas').last().click({ position: { x: size.width / 2, y: size.height * 0.6 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await page.keyboard.press('Delete')
  await t.settle(200)
  await t.h.applyRemote(scene(els))
  await t.settle(200)
  await turn(true)
  await t.h.applyRemote(older ?? scene([box('gone', 300, 300)]))
  await t.settle(300)
  const kept = (await read()).map((e) => e.id)
  check(t.name('turning the paper keeps deletions: an older copy does not bring them back'), kept.length === 4 && !kept.includes('gone'), kept.join(' '))
  await t.open(els, {})

  await t.h.setBoard({ landscape: true })
  await t.settle(400)
  const remote = await read()
  check(t.name("another device's change does not move content twice"), remote.every((e, i) => Math.abs(e.y - els[i].y) < 0.01))
}

async function openPaperPanel(t) {
  await t.page.locator('.main-menu-trigger').click()
  await t.page.locator('.amx-bs').waitFor()
}

async function touchOnly(t) {
  const { page, size } = t
  if (size.width < A4.w) {
    // What a canvas that opened at 100% left behind, scrolled to the third page
    const y = -(2 * A4.stride + 100)
    await t.open([box('a', 40, 60)], { pageLast: 3 }, { x: -200, y, z: 1 })
    const p3 = (await t.pages())[2]
    check(t.name('a remembered 100% that was never chosen opens at page width, same page'), p3.w <= size.width && p3.y < size.height / 2 && p3.y + p3.h > size.height / 2, `w ${p3.w.toFixed(0)} y ${p3.y.toFixed(0)}`)
    await t.open([box('a', 40, 60)], { pageLast: 3 }, { x: -200, y, z: 1, fit: 1 })
    check(t.name('a 100% the reader chose is kept'), Math.abs((await t.pages())[2].w - A4.w) < 1)
    check(t.name('views are reported with the mark'), (await t.cam())?.fit === 1)
  }

  await t.open([box('a', 40, 60)], { pageLast: 2 })
  // A timer can lose the race to the next touch. Check after React has handled the
  // click, before a timer (or the next input event) can run.
  const tools = await page.evaluate(async () => {
    const active = []
    for (const id of ['hand', 'freedraw', 'selection', 'hand']) {
      document.querySelector(`button[data-tool="${id}"]`).click()
      await Promise.resolve()
      active.push(document.querySelector('[data-tool][data-on]:not([data-tool="lock"])')?.dataset.tool)
    }
    return active
  })
  check(t.name('each toolbar choice applies before the next touch'), tools.join() === 'hand,freedraw,selection,hand', tools.join())
  await t.settle(150)
  if (size.width >= A4.w) {
    // Dispatch both choices in one task so the engine's timer cannot run between them.
    const shortcut = (hand) => page.evaluate((hand) => {
      const canvas = document.querySelector('.excalidraw')
      canvas.focus()
      for (const type of ['keydown', 'keyup']) {
        canvas.dispatchEvent(new KeyboardEvent(type, { key: 'r', code: 'KeyR', keyCode: 82, bubbles: true, cancelable: true }))
      }
      if (hand) document.querySelector('button[data-tool="hand"]').click()
    }, hand)
    await shortcut(false)
    await t.settle(150)
    check(t.name('the rectangle shortcut selects a shape'), await page.locator('[data-tool="shape"][data-on]').count() === 1)
    await page.locator('button[data-tool="selection"]').click()
    await shortcut(true)
    await t.settle(150)
    check(t.name('a queued shortcut cannot override the next toolbar click'), await page.locator('[data-tool="hand"][data-on]').count() === 1)
  }
  const mid = [size.width / 2, size.height / 2]
  const before = (await t.pages())[0]
  let lift = await t.touch([[[mid[0] - 120, mid[1]], [mid[0] - 25, mid[1]]], [[mid[0] + 120, mid[1]], [mid[0] + 25, mid[1]]]])
  const held = (await t.pages())[0]
  await lift()
  await t.settle(600)
  const after = (await t.pages())[0]
  const floor = Math.min(before.w, after.w)
  check(t.name('a pinch below the floor follows the fingers and comes back'), held.w < floor * 0.8 && after.h <= size.height + 1 && after.w >= Math.min(before.w, size.width * 0.5) * 0.7, `held ${held.w.toFixed(0)} → ${after.w.toFixed(0)} (opened ${before.w.toFixed(0)})`)

  const count = async () => (await t.pages()).length
  const swipe = async (from, to) => (await t.touch([[[mid[0], mid[1] + from], [mid[0], mid[1] - to]]], 8))()
  for (const motion of [true, false]) {
    await page.evaluate(on => { window.__motion = on }, motion)
    const mode = motion ? 'spring-back' : 'reduced motion'
    await t.open([box('a', 40, 60), box('c', 40, 2 * A4.stride + 60)], {})
    await page.locator('.amx-tool[title^="Hand"]').click()
    await swipe(150, 180)
    await t.settle(120)
    const first = (await t.pages())[0]
    check(t.name(`${mode}: the first swipe pans and leaves the hand tool active`), first.y < 0 && await page.locator('[data-tool="hand"][data-on]').count() === 1, `top ${first.y}`)
    for (let i = 1; i < 14; i++) { await swipe(150, 180); await t.settle(120) }
    await t.settle()
    check(t.name(`${mode}: repeated swipes past the end add exactly one blank page`), (await count()) === 4, `${await count()} pages`)
  }

  await t.open([box('a', 40, 60), box('c', 40, 2 * A4.stride + 60)], {})
  await page.locator('.amx-tool[title^="Hand"]').click()
  for (let i = 0; i < 10; i++) await t.wheel(0, 900)
  await t.settle()
  const n = await count()
  lift = await t.touch([[[mid[0], mid[1] + 60], [mid[0], mid[1] + 20]]])
  const label = () => page.locator(AFTER).textContent()
  const short = await label()
  await lift()
  await t.settle(500)
  check(t.name('a short pull past the end says so and springs back'), short === 'Keep pulling to add a page' && (await count()) === n && (await label()) === '+ New page', `“${short}”, ${await count()} pages`)
  lift = await t.touch([[[mid[0] - 60, mid[1] + 100], [mid[0] - 60, mid[1] - 60]], [[mid[0] + 60, mid[1] + 100], [mid[0] + 60, mid[1] - 60]]])
  await lift()
  await t.settle(700)
  check(t.name('two fingers panning past the end add nothing'), (await count()) === n, `${await count()} pages`)
  const rest = (await t.pages())[n - 1]
  lift = await t.touch([[[mid[0], mid[1] + 100], [mid[0], mid[1] - 60]]])
  const long = await label()
  await lift()
  await t.settle(800)
  const last = (await t.pages())[n]
  check(t.name('a longer pull adds one page on release and goes there'), long === 'Release to add a page' && (await count()) === n + 1 && last.y >= 0 && last.y < size.height * 0.5, `“${long}”, ${await count()} pages, top ${last?.y.toFixed(0)}, rest ${rest.y.toFixed(0)}`)
}

async function narrowToolbar(t) {
  const { page } = t
  const layout = { left: ['hand', 'lock'], mid: ['selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser'], right: ['laser', 'frame'] }
  const expected = [...layout.left, ...layout.mid, ...layout.right]
  await page.evaluate((value) => localStorage.setItem('amx.boardToolbar', JSON.stringify(value)), layout)
  const geometry = () => page.evaluate(() => {
    const host = document.querySelector('.amx-boardhost').getBoundingClientRect()
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    const buttons = [...bar.querySelectorAll(':scope > .amx-toolbar-seg > button.amx-tool, :scope > button.amx-tool')]
    const rects = buttons.map((button) => { const r = button.getBoundingClientRect(); return { button, r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } } })
    const complete = rects.every(({ r }) => r.left >= host.left - 0.5 && r.right <= host.right + 0.5 && r.top >= host.top - 0.5 && r.bottom <= host.bottom + 0.5)
    const overlap = rects.some(({ r }, i) => rects.slice(i + 1).some(({ r: q }) => r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5))
    const hits = rects.every(({ button, r }) => { const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === button || button.contains(hit) })
    return { narrow: document.querySelector('.amx-boardhost').hasAttribute('data-toolbar-narrow'), complete, overlap, hits, visible: buttons.map((button) => button.dataset.tool || (button.hasAttribute('data-more') ? 'more' : '')) }
  })
  const waitToolbar = async (width) => page.waitForFunction((w) => {
    const host = document.querySelector('.amx-boardhost')
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    if (!host || !bar || Math.abs(host.clientWidth - w) > 1) return false
    const state = `${host.hasAttribute('data-toolbar-narrow')}:${bar.getBoundingClientRect().width}`
    const previous = window.__paperToolbarStable
    window.__paperToolbarStable = { width: w, state }
    return previous?.width === w && previous.state === state
  }, width, { timeout: 5000 })
  const waitPanel = async (open) => page.waitForFunction((want) => !!document.querySelector('.amx-board-more') === want, open, { timeout: 5000 })
  const expectedToolbar = () => page.evaluate(() => {
    const host = document.querySelector('.amx-boardhost')
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    const all = ['hand', 'lock', 'selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser', 'laser', 'frame']
    if (!host?.hasAttribute('data-toolbar-narrow')) return all
    const menu = bar?.closest('.App-menu_top')
    const hr = host.getBoundingClientRect()
    const left = menu?.querySelector(':scope > .App-menu_top__left')?.getBoundingClientRect()
    const right = menu?.querySelector(':scope > .layer-ui__wrapper__top-right, :scope > .mobile-misc-tools-container')?.getBoundingClientRect()
    const available = host.clientWidth - (left ? Math.max(0, left.right - hr.left) : 0) - (right?.width ? Math.max(0, hr.right - right.left) : 0)
    const current = [...bar.querySelectorAll('[data-tool][aria-pressed="true"]')].map((button) => button.dataset.tool).find((id) => id !== 'lock') || 'selection'
    const visible = new Set(['selection', 'hand', 'freedraw', 'eraser', current])
    const width = (set) => {
      const buttons = set.size + 1
      const separators = 1
      return buttons * 36 + separators * 11 + (buttons + separators - 1) * 2
    }
    for (const id of all) {
      if (visible.has(id)) continue
      const next = new Set(visible)
      next.add(id)
      if (width(next) > available) break
      visible.add(id)
    }
    return [...all.filter((id) => visible.has(id)), 'more']
  })
  for (const width of [900, 640, 510, 480, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await t.open([{ ...box('a', 40, 60) }], {})
    await waitToolbar(width)
    const seen = await geometry()
    const expectedVisible = await expectedToolbar()
    check(t.name(`at ${width}px every visible paper-toolbar button is inside and hittable`), seen.complete && !seen.overlap && seen.hits, JSON.stringify({ ...seen, width }))
    check(t.name(`at ${width}px the visible paper toolbar list follows the saved prefix`), seen.visible.join(',') === expectedVisible.join(','), JSON.stringify({ actual: seen.visible, expected: expectedVisible }))
    check(t.name(`at ${width}px the paper toolbar order is unchanged`), await page.evaluate(() => localStorage.getItem('amx.boardToolbar')) === JSON.stringify(layout), JSON.stringify(layout))
    if (width < 640) {
      const more = page.locator('.amx-tool[data-more]')
      const moreCount = await more.count()
      check(t.name(`at ${width}px the paper toolbar has More tools`), moreCount === 1 && await more.getAttribute('aria-expanded') === 'false')
      if (moreCount !== 1) continue
      await more.click()
      await waitPanel(true)
      const panel = page.locator('.amx-board-more')
      const panelSeen = await panel.evaluate((el) => { const r = el.getBoundingClientRect(); const host = el.closest('.amx-boardhost').getBoundingClientRect(); return { inside: r.left >= host.left && r.right <= host.right && r.top >= host.top && r.bottom <= host.bottom, count: el.querySelectorAll('[data-more-tool]').length } })
      check(t.name(`at ${width}px the paper More tools panel stays inside`), panelSeen.inside && panelSeen.count > 0, JSON.stringify(panelSeen))
      if (width === 510) {
        await page.mouse.click(2, 400)
        await waitPanel(false)
        check(t.name('clicking outside the paper toolbar closes More tools'), !(await page.locator('.amx-board-more').count()))
        await more.click()
        await waitPanel(true)
      }
      if (width === 390 && await page.locator('.amx-board-more [data-more-tool="lock"]').count()) {
        await page.locator('.amx-board-more [data-more-tool="lock"]').click()
        await waitPanel(false)
        await page.waitForFunction(() => document.activeElement?.matches('.amx-tool[data-more]'), null, { timeout: 5000 })
        check(t.name('the paper hidden lock falls back to More tools focus'), await page.locator('.amx-tool[data-more]').evaluate((el) => document.activeElement === el))
        await more.click()
        await waitPanel(true)
      }
      if (width === 480) {
        const chosen = page.locator('.amx-board-more [data-more-tool]:not([data-more-tool="lock"])').first()
        const chosenId = await chosen.getAttribute('data-more-tool')
        await chosen.click()
        await waitPanel(false)
        await page.waitForFunction((id) => document.activeElement?.matches(`[data-tool="${id}"]`), chosenId, { timeout: 5000 })
        check(t.name('the paper panel can select and focus a hidden tool'), await page.locator(`.amx-toolbar:not(.amx-toolbar-measure) [data-tool="${chosenId}"]`).getAttribute('aria-pressed') === 'true' && await page.evaluate((id) => document.activeElement?.matches(`[data-tool="${id}"]`), chosenId), chosenId)
      } else {
        await page.keyboard.press('Escape')
        await waitPanel(false)
        await page.waitForFunction(() => document.activeElement?.matches('.amx-tool[data-more]'), null, { timeout: 5000 })
        check(t.name(`at ${width}px Escape closes the paper More tools panel`), await page.locator('.amx-tool[data-more]').evaluate((el) => document.activeElement === el))
      }
    } else {
      check(t.name(`at ${width}px the wide paper toolbar has no More tools`), await page.locator('.amx-tool[data-more]').count() === 0 && !seen.narrow)
    }
  }
  await page.setViewportSize({ width: 900, height: 820 })
  await t.open([{ ...box('a', 40, 60) }], {})
  await waitToolbar(900)
  const restored = await geometry()
  check(t.name('restoring a wide paper board returns the original toolbar'), !restored.narrow && restored.visible.join(',') === expected.join(','), JSON.stringify(restored.visible))

  const dragToolbarButton = async (fromId, toId) => {
    const from = await page.locator(`.amx-toolbar:not(.amx-toolbar-measure) [data-tool="${fromId}"]`).boundingBox()
    const to = await page.locator(`.amx-toolbar:not(.amx-toolbar-measure) [data-tool="${toId}"]`).boundingBox()
    if (!from || !to) return false
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 })
    await page.mouse.up()
    return true
  }
  const wideOrderBefore = await page.evaluate(() => localStorage.getItem('amx.boardToolbar'))
  await dragToolbarButton('hand', 'selection')
  await page.waitForFunction((before) => localStorage.getItem('amx.boardToolbar') !== before, wideOrderBefore, { timeout: 5000 })
  check(t.name('dragging in the wide paper toolbar changes the saved order'), await page.evaluate((before) => localStorage.getItem('amx.boardToolbar') !== before, wideOrderBefore))
  await page.evaluate((value) => {
    const text = JSON.stringify(value)
    localStorage.setItem('amx.boardToolbar', text)
    window.dispatchEvent(new StorageEvent('storage', { key: 'amx.boardToolbar', newValue: text }))
  }, layout)
  await page.waitForFunction((text) => localStorage.getItem('amx.boardToolbar') === text, JSON.stringify(layout), { timeout: 5000 })

  await page.setViewportSize({ width: 480, height: 820 })
  await waitToolbar(480)
  const narrowOrderBefore = await page.evaluate(() => localStorage.getItem('amx.boardToolbar'))
  await dragToolbarButton('hand', 'selection')
  await page.waitForFunction((before) => localStorage.getItem('amx.boardToolbar') === before, narrowOrderBefore, { timeout: 5000 })
  check(t.name('dragging in the narrow paper toolbar does not change the saved order'), await page.evaluate((before) => localStorage.getItem('amx.boardToolbar') === before, narrowOrderBefore))

  let low = 390
  let high = 900
  await page.setViewportSize({ width: low, height: 820 })
  await waitToolbar(low)
  await page.setViewportSize({ width: high, height: 820 })
  await waitToolbar(high)
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    await page.setViewportSize({ width: mid, height: 820 })
    await waitToolbar(mid)
    if (await page.locator('.amx-boardhost').getAttribute('data-toolbar-narrow') !== null) low = mid
    else high = mid
  }
  const start = high - 1
  await page.setViewportSize({ width: start, height: 820 })
  await waitToolbar(start)
  await page.evaluate(() => {
    const host = document.querySelector('.amx-boardhost')
    const trace = { count: 0, changes: [], pending: false }
    trace.observer = new MutationObserver((records) => {
      for (const _ of records) {
        trace.count++
        trace.changes.push(host.clientWidth)
      }
      trace.pending = true
      requestAnimationFrame(() => { trace.pending = false })
    })
    trace.observer.observe(host, { attributes: true, attributeFilter: ['data-toolbar-narrow'], attributeOldValue: true })
    window.__paperToolbarNarrowTrace = trace
  })
  for (let width = start + 1; width <= start + 20; width++) {
    await page.setViewportSize({ width, height: 820 })
    await waitToolbar(width)
    await page.waitForFunction(() => !window.__paperToolbarNarrowTrace.pending, null, { timeout: 5000 })
  }
  for (let width = start + 19; width >= start; width--) {
    await page.setViewportSize({ width, height: 820 })
    await waitToolbar(width)
    await page.waitForFunction(() => !window.__paperToolbarNarrowTrace.pending, null, { timeout: 5000 })
  }
  const trace = await page.evaluate(() => {
    const t = window.__paperToolbarNarrowTrace
    const perWidth = t.changes.reduce((map, width) => { map[width] = (map[width] || 0) + 1; return map }, {})
    t.observer.disconnect()
    return { count: t.count, changes: t.changes, maxPerWidth: Math.max(0, ...Object.values(perWidth)) }
  })
  check(t.name('paper narrow-mode changes only at the two crossings'), trace.count === 2 && trace.maxPerWidth <= 1, JSON.stringify(trace))

  await page.setViewportSize({ width: 480, height: 820 })
  await t.open([{ ...box('a', 40, 60) }], {})
  await waitToolbar(480)
  await page.evaluate(() => { window.__paperCanvas = document.querySelector('.excalidraw canvas.interactive') || document.querySelector('.excalidraw canvas') })
  await page.setViewportSize({ width: 900, height: 820 })
  await waitToolbar(900)
  check(t.name('narrow to wide updates the paper toolbar without remounting the canvas'), await page.evaluate(() => !document.querySelector('.amx-boardhost').hasAttribute('data-toolbar-narrow') && window.__paperCanvas === (document.querySelector('.excalidraw canvas.interactive') || document.querySelector('.excalidraw canvas'))))
}

// Sample in the resize delivery before paint. Waiting for the next frame hides a stale camera.
async function paperResize(t) {
  await t.open([{ ...box('center', A4.w / 2 - 16, 234, 32, 32), backgroundColor: '#ff00ff' }], {})
  const rows = await t.page.evaluate(async () => {
    const host = document.querySelector('#canvas')
    const board = host.querySelector('.excalidraw')
    const grid = host.querySelector('.amx-grid')
    const ink = host.querySelector('canvas.static')
    const rows = []
    const observer = new ResizeObserver(() => {
      const { left, width } = board.getBoundingClientRect()
      const sheet = grid.getBoundingClientRect()
      const x = width / 2
      const y = sheet.top - ink.getBoundingClientRect().top + 250
      const [r, g, b] = ink.getContext('2d').getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data
      rows.push({ width, shift: sheet.left + sheet.width / 2 - left - x, ink: r > 220 && b > 220 && g < 40 })
    })
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    // The desktop reserves the old canvas width while the sidebar opens.
    board.style.width = '1280px'
    host.style.width = '960px'
    await frame()
    await frame()
    observer.observe(board)
    board.style.width = ''
    await frame()
    for (const width of [1040, 1120, 1280]) {
      host.style.width = width + 'px'
      await frame()
    }
    observer.disconnect()
    host.style.width = ''
    return rows
  })
  check(t.name('paper and ink stay centered on the first paint at each width'),
    rows.map(r => r.width).join() === '960,1040,1120,1280' && rows.every(r => Math.abs(r.shift) < 1 && r.ink), JSON.stringify(rows))
}

async function paperSection(t) {
  const { page, h } = t
  const sizes = () => page.locator('.amx-bs-chip').filter({ hasText: /^(A4|A5|B4|B5|Infinite)$/ }).allTextContents()
  const chip = (name) => page.locator('.amx-bs-chip').filter({ hasText: new RegExp(`^${name}$`) })
  const menu = async () => { await page.locator('.main-menu-trigger').click(); await page.locator('.dropdown-menu').first().waitFor() }
  const board = (on) => page.locator(`.amx-boardhost${on ? '[data-paper]' : ':not([data-paper])'}`).waitFor()
  await h.mountCanvas(scene([box('a', 40, 60)]), { settings: { paper: null } })
  await board(false)
  await menu()
  check(t.name('an infinite canvas offers no paper'), !(await sizes()).length, (await sizes()).join())
  const was = { paper: 'A4', landscape: true, flow: 'h', pageFirst: -1, pageLast: 2, pattern: 'dots' }
  await t.open([box('a', 40, 60)], was)
  await openPaperPanel(t)
  await chip('Infinite').click()
  await board(false)
  // What a host reads back after writing a board without paper
  await page.evaluate(() => window.__setBoard({ landscape: false, flow: 'v', pageFirst: 0, pageLast: 0, pattern: null }))
  check(t.name('the sizes stay until the menu closes'), (await sizes()).length === 5, (await sizes()).join())
  await chip('A4').click()
  await board(true)
  const now = await page.evaluate(() => window.__settings)
  check(t.name('picking a size again brings back the layout'), Object.entries(was).every(([k, v]) => now[k] === v), JSON.stringify(now))
  await chip('Portrait').click()
  await page.waitForFunction(() => !window.__settings.landscape)
  await chip('A5').click()
  await page.waitForFunction(() => window.__settings.paper === 'A5')
  check(t.name('what was brought back is not applied a second time'), await page.evaluate(() => !window.__settings.landscape))
  await chip('Infinite').click()
  await board(false)
  await page.keyboard.press('Escape')
  await page.locator('.amx-bs').waitFor({ state: 'detached' })
  await menu()
  check(t.name('the sizes are gone the next time the menu opens'), !(await sizes()).length)
}

async function main() {
  const jobs = [
    device('phone', { phone: true }, { width: 390, height: 844 }, async (t) => { await common(t, { atPageWidth: true }); await touchOnly(t) }),
    device('tablet', { touch: { width: 820, height: 1180 } }, { width: 820, height: 1180 }, async (t) => { await common(t, { atPageWidth: true }); await touchOnly(t) }),
    device('narrow toolbar', {}, { width: 480, height: 820 }, narrowToolbar),
    device('paper section', {}, { width: 1280, height: 820 }, paperSection),
    device('desktop', {}, { width: 1280, height: 820 }, async (t) => {
      await paperResize(t)
      await common(t, {})
      const { page } = t
      await t.open([box('a', 40, 60)], { pageLast: 1 })
      for (let i = 0; i < 8; i++) await t.wheel(0, 900)
      await t.settle()
      check(t.name('no scroll-back-to-content button on paper'), !(await page.locator('.scroll-back-to-content').isVisible()))
      const n = (await t.pages()).length
      for (let i = 0; i < 10; i++) await t.wheel(0, 900)
      check(t.name('the wheel never adds a page'), (await t.pages()).length === n)
    }),
  ]
  const failed = (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected')
  failed.forEach((r) => console.error(r.reason))
  assert.equal(failed.length, 0)
  const bad = results.filter((ok) => !ok).length
  console.log(bad ? `${bad} of ${results.length} failed` : `${results.length} checks passed`)
  if (bad) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
