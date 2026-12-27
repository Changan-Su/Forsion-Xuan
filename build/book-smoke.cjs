// Notebook pages in the real canvas: turning by finger, wheel, keys and pill, adding a page, and what each page's file gets.
// Run after `npm run build`: npm run smoke:book
const { openAgentPage } = require('./agent-page.cjs')

const INK = { type: 'freedraw', angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 2, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, simulatePressure: false }
const strokes = (k, n = 12) => Array.from({ length: n }, (_, i) => {
  const points = Array.from({ length: 12 }, (_, j) => [j * 5, Math.sin(j + i + k) * 7])
  return { ...INK, id: `p${k}s${i}`, x: 90 + (i % 4) * 150, y: 160 + Math.floor(i / 4) * 64, width: 55, height: 14, versionNonce: 100 * k + i + 1, points, pressures: points.map(() => 0.5) }
})
const scene = (elements) => ({ type: 'excalidraw', version: 2, elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} })

const results = []
const check = (name, ok, detail) => {
  results.push(!!ok)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' | ' + detail : ''}`)
}

/** `node build/book-smoke.cjs zoom` runs only the groups whose name contains "zoom". */
const only = process.argv[2]

async function device(name, options, size, run) {
  if (only && !name.includes(only)) return
  const h = await openAgentPage(options)
  const { page } = h
  await page.addStyleTag({ content: '#canvas{width:100vw;height:100vh}' })
  if (!options.phone && !options.touch) await page.setViewportSize(size)
  const cdp = await page.context().newCDPSession(page)
  const t = {
    h, page, size, name: (s) => `${name}: ${s}`,
    open: async (n, opts) => {
      await h.mountBook(Array.from({ length: n }, (_, k) => scene(k === opts?.blank ? [] : strokes(k))), opts)
      await page.locator('.amx-grid').first().waitFor()
      await page.waitForTimeout(350)
    },
    at: () => page.evaluate(() => `${window.__book.at + 1}/${window.__book.pages.length}`),
    // A turn is over once the new canvas is alone
    done: async () => {
      await page.waitForTimeout(60)
      await page.waitForFunction(() => document.querySelectorAll('.layer').length === 1 && !document.querySelector('[data-turning]') && !document.querySelector('.amx-face:not(.amx-strip-face, [style*="display: none"])'), null, { timeout: 8000 }).catch(() => {})
      await page.waitForTimeout(120)
    },
    paper: () => page.evaluate(() => { const r = [...document.querySelectorAll('.layer')].at(-1).querySelector('.amx-grid').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }),
    tool: async (title) => { await page.locator(`.amx-tool[title^="${title}"]`).last().click(); await page.waitForTimeout(120) },
    finger: async (fingers, steps = 10, wait = 16) => {
      const pts = (p) => fingers.map(([a, b], id) => ({ id, x: a[0] + (b[0] - a[0]) * p, y: a[1] + (b[1] - a[1]) * p }))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) })
      for (let i = 1; i <= steps; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(i / steps) })
        await page.waitForTimeout(wait)
      }
      return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    },
    face: () => page.evaluate(() => { const f = [...document.querySelectorAll('.amx-face')].find((e) => e.style.display !== 'none'); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, img: !!f.querySelector('img'), hint: f.querySelector('.amx-face-hint')?.textContent ?? '' } }),
    // Which page's strokes each file holds
    files: () => page.evaluate(() => window.__book.pages.map((p) => [...new Set(p.scene.elements.filter((e) => !e.isDeleted).map((e) => /^p\d+s/.exec(e.id)?.[0] ?? 'new'))].sort().join('+') || '-').join(' ')),
  }
  try {
    await run(t)
    check(t.name('no page errors'), !h.errors.length, h.errors.slice(0, 2).join(' / '))
  } catch (e) {
    check(t.name('ran to the end'), false, [String(e).split('\n')[0], ...h.errors.slice(0, 2)].join(' / '))
  } finally {
    await h.close()
  }
}

const near = (a, b, tol = 1.5) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.w - b.w) <= tol

async function pill(t) {
  const { page, size } = t
  await t.open(3)
  check(t.name('one page, whole width in view'), await page.evaluate(() => document.querySelectorAll('.amx-grid').length) === 1 && (await t.paper()).x >= 0 && (await t.paper()).w <= size.width)
  check(t.name('no add-page buttons and no flow to choose'), !(await page.locator('.amx-pageadd').count()))
  const spot = await page.evaluate(() => { const p = document.querySelector('.amx-pagepill').getBoundingClientRect(); const hit = document.elementFromPoint(p.x + p.width / 2, p.y + p.height / 2); return { in: !!hit?.closest('.amx-pagepill'), x: p.x, r: p.right, b: p.bottom } })
  check(t.name('the page pill is in reach'), spot.in && spot.x >= 0 && spot.r <= size.width && spot.b <= size.height, JSON.stringify(spot))
  if (size.width !== 1280) check(t.name('and in the middle on touch screens'), Math.abs((spot.x + spot.r) / 2 - size.width / 2) < 2)
  await page.locator('[data-page=all]').click()
  check(t.name('its count opens the overview'), await page.evaluate(() => window.__book.overview) === 1)
  // Frame by frame: where the picture last was, and where the real page first shows
  await page.evaluate(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width } }
    const seen = window.__seen = { face: null, page: null }
    const step = () => {
      const layers = [...document.querySelectorAll('.layer')]
      const face = [...document.querySelectorAll('.amx-face')].find((e) => e.style.display !== 'none')
      if (face) seen.face = box(face)
      if (layers.length === 1 && layers[0].dataset.id === 'p1') return void (seen.page = box(layers[0].querySelector('.amx-grid')))
      requestAnimationFrame(step)
    }
    step()
  })
  await page.locator('[data-page=next]').click()
  await t.done()
  const seen = await page.evaluate(() => window.__seen)
  check(t.name('next goes to page 2'), (await t.at()) === '2/3', await t.at())
  check(t.name('the page does not jump when its canvas takes over'), seen.face && seen.page && near(seen.face, seen.page), JSON.stringify(seen))
  await page.locator('[data-page=next]').click()
  await t.done()
  check(t.name('the last page offers to add one'), await page.locator('[data-page=add]').isVisible() && (await t.at()) === '3/3')
  await page.locator('[data-page=add]').click()
  await t.done()
  check(t.name('adding goes to the new page'), (await t.at()) === '4/4', await t.at())
  await page.locator('[data-page=prev]').click()
  await t.done()
  check(t.name('every file still holds its own page'), (await t.files()) === 'p0s p1s p2s -', await t.files())
}

async function fingers(t) {
  const { page, size } = t
  const [x, y] = [size.width / 2, size.height / 2]
  await t.open(3)
  await t.tool('Hand')
  const home = await t.paper()
  let lift = await t.finger([[[x + 60, y], [x - 60, y + 24]]])
  const held = await t.paper()
  const face = await t.face()
  check(t.name('the next page comes in beside the finger, drawn'), face?.img && Math.abs(held.x - home.x + 120) < 2 && Math.abs(held.y - home.y) < 1 && Math.abs(face.x - held.x - ((size.width + held.w) / 2 + 12)) < 3, JSON.stringify({ held, face }))
  await page.waitForTimeout(140)
  await lift()
  await t.done()
  const short = size.width * 0.24 > 120
  check(t.name(short ? 'a short, slow drag springs back' : 'a quarter of the screen turns the page'), (await t.at()) === (short ? '1/3' : '2/3'), await t.at())
  if (short) check(t.name('and the page is back where it was'), near(await t.paper(), home))
  const from = Number((await t.at())[0])
  if (from < 3) {
    lift = await t.finger([[[x + size.width * 0.3, y], [x - size.width * 0.2, y]]], 6)
    await lift()
    await t.done()
    check(t.name('a real swipe turns one page'), (await t.at()) === `${from + 1}/3`, await t.at())
    check(t.name('the hand is still in hand'), await page.locator('.amx-tool[title^="Hand"]').last().evaluate((e) => e.matches('[data-on], .is-on, [aria-pressed="true"], [data-active]')))
  }
  lift = await t.finger([[[x, y], [x + 24, y - 90]]])
  const down = await t.paper()
  await lift()
  await t.done()
  check(t.name('scrolling the page never sways it sideways'), Math.abs(down.x - home.x) < 1, `x ${home.x.toFixed(1)} → ${down.x.toFixed(1)}`)
  const n = await t.at()
  lift = await t.finger([[[x + 100, y - 60], [x - 120, y - 60]], [[x + 100, y + 60], [x - 120, y + 60]]])
  await lift()
  await t.done()
  check(t.name('two fingers never turn'), (await t.at()) === n, `${n} → ${await t.at()}`)

  await t.open(2, { at: 1 })
  await t.tool('Hand')
  lift = await t.finger([[[x + 60, y], [x + 20, y]]])
  const a = (await t.face())?.hint
  await lift()
  await t.done()
  lift = await t.finger([[[size.width * 0.9, y], [size.width * 0.3, y]]])
  const b = (await t.face())?.hint
  await page.waitForTimeout(120)
  const before = await t.at()
  await lift()
  await t.done()
  check(t.name('pulling past the last page says what will happen, then adds one'), a === 'Keep pulling to add a page' && b === 'Release to add a page' && before === '2/2' && (await t.at()) === '3/3', `“${a}” “${b}” ${await t.at()}`)
  for (let i = 0; i < 4; i++) { await (await t.finger([[[size.width * 0.9, y], [size.width * 0.2, y]]], 6))(); await t.done() }
  check(t.name('a blank last page does not grow another'), (await t.at()) === '3/3', await t.at())

  await t.open(2, { refuse: true })
  await t.tool('Hand')
  const rest = await t.paper()
  await (await t.finger([[[size.width * 0.9, y], [size.width * 0.3, y]]], 6))()
  await page.waitForTimeout(900)
  check(t.name('a page that cannot be opened slides back'), (await t.at()) === '1/2' && near(await t.paper(), rest) && !(await page.locator('[data-turning]').count()), await t.at())

  // A tap while the page is still on its way back must not leave it half way
  await t.open(2)
  await t.tool('Hand')
  const still = await t.paper()
  await page.evaluate(([x, y]) => {
    window.__motion = true
    const capture = Element.prototype.setPointerCapture
    Element.prototype.setPointerCapture = function (id) { if (id !== 77) capture.call(this, id) } // the finger below is not a real one
    window.addEventListener('pointerup', () => setTimeout(() => {
      window.__midway = document.querySelector('.amx-grid').getBoundingClientRect().x
      const c = document.querySelector('canvas.interactive')
      const e = { pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }
      c.dispatchEvent(new PointerEvent('pointerdown', { ...e, buttons: 1 }))
      setTimeout(() => c.dispatchEvent(new PointerEvent('pointerup', e)), 30)
    }, 50), { once: true })
  }, [x, y])
  await (await t.finger([[[x + 60, y], [x - 20, y]]], 4, 40))()
  await page.waitForTimeout(700)
  const midway = await page.evaluate(() => window.__midway)
  check(t.name('a tap on the way back does not strand the page'), Math.abs(midway - still.x) > 5 && near(await t.paper(), still) && !(await t.face()), `${midway?.toFixed(0)} → ${(await t.paper()).x.toFixed(0)}, home ${still.x.toFixed(0)}`)

  await page.evaluate(() => { window.__motion = false })
  await t.open(2, { throws: true })
  await page.locator('[data-page=next]').click()
  await page.waitForTimeout(1100)
  check(t.name('a host that throws gets its page back'), (await t.at()) === '1/2' && near(await t.paper(), still) && !(await page.locator('[data-turning]').count()))
}

async function mouse(t) {
  const { page, size } = t
  const [x, y] = [size.width / 2, size.height / 2]
  await t.open(3)
  await page.mouse.move(x, y)
  const top = (await t.paper()).y
  const notch = async (dy, n = 1, gap = 20) => { for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(gap) } }
  await notch(100, 4)
  check(t.name('the wheel reads down the page first'), (await t.at()) === '1/3' && (await t.paper()).y < top - 200, `${await t.at()} y ${(await t.paper()).y.toFixed(0)}`)
  await notch(100, 3)
  await page.waitForTimeout(250)
  check(t.name('and stops at its end'), (await t.at()) === '1/3', await t.at())
  await notch(100)
  await t.done()
  check(t.name('one more notch after a pause turns, landing at the top'), (await t.at()) === '2/3' && Math.abs((await t.paper()).y - top) < 2, `${await t.at()} y ${(await t.paper()).y.toFixed(0)} vs ${top.toFixed(0)}`)
  await page.waitForTimeout(250)
  await notch(-100)
  await t.done()
  const back = await t.paper()
  check(t.name('rolling up goes back to the end of the page before'), (await t.at()) === '1/3' && back.y + back.h < size.height + 2, `${await t.at()} foot ${(back.y + back.h).toFixed(0)}`)
  await t.open(2, { at: 1 })
  await page.mouse.move(x, y)
  await notch(100, 30, 30)
  await page.waitForTimeout(250)
  await notch(100, 3, 220)
  check(t.name('the wheel never adds a page'), (await t.at()) === '2/2', await t.at())

  await t.open(3)
  await page.mouse.click(x, size.height * 0.75)
  await page.keyboard.press('ArrowRight')
  await t.done()
  await page.mouse.click(x, size.height * 0.75)
  await page.keyboard.press('PageDown')
  await t.done()
  check(t.name('arrow and page keys turn'), (await t.at()) === '3/3', await t.at())
  await page.mouse.click(x, size.height * 0.75)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  const was = await page.evaluate(() => window.__book.pages[2].scene.elements[0].x)
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(300)
  check(t.name('with something selected the arrows move it instead'), (await t.at()) === '3/3' && await page.evaluate(() => window.__book.pages[2].scene.elements[0].x) < was)
  await page.keyboard.press('PageUp')
  await t.done()
  check(t.name('PageUp still turns then'), (await t.at()) === '2/3', await t.at())

  // Write and leave at once: the stroke belongs to the page it was written on
  await t.open(2)
  await t.tool('Draw')
  await page.mouse.move(x - 60, size.height * 0.7)
  await page.mouse.down()
  for (let i = 0; i < 12; i++) await page.mouse.move(x - 60 + i * 8, size.height * 0.7 + (i % 3) * 6)
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(400)
  check(t.name('nothing turns in the middle of a stroke'), (await t.at()) === '1/2' && !(await page.locator('[data-turning]').count()), await t.at())
  await page.mouse.up()
  await page.keyboard.press('PageDown')
  await t.done()
  await page.waitForTimeout(500)
  check(t.name('a stroke written just before turning stays on its page'), (await t.files()) === 'new+p0s p1s', await t.files())
  await page.mouse.move(x - 60, size.height * 0.7)
  await page.mouse.down()
  for (let i = 0; i < 12; i++) await page.mouse.move(x - 60 + i * 8, size.height * 0.7)
  await page.mouse.up()
  await page.waitForTimeout(500)
  check(t.name('the pen writes on the new page without picking it again'), (await t.files()) === 'new+p0s new+p1s', await t.files())
  await t.tool('Hand')
  await page.mouse.move(size.width * 0.3, y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) { await page.mouse.move(size.width * (0.3 + 0.035 * i), y); await page.waitForTimeout(12) }
  await page.mouse.up()
  await t.done()
  check(t.name('dragging with the hand turns back'), (await t.at()) === '1/2', await t.at())

  await page.locator('.main-menu-trigger').click()
  await page.locator('.amx-bs').waitFor()
  const chips = await page.locator('.amx-bs-chip').allTextContents()
  await page.locator('.amx-bs-chip', { hasText: 'Cornell' }).click()
  await page.waitForTimeout(200)
  check(t.name('the panel offers the five papers, not flow or infinite'), ['Lined', 'Grid', 'Dotted', 'Cornell', 'Blank'].every((c) => chips.includes(c)) && !chips.includes('Infinite') && !chips.includes('Left to right'), chips.join(' '))
  check(t.name('choosing one changes this page only'), await page.evaluate(() => window.__book.pages.map((p) => p.settings.pattern).join()) === 'cornell,')
}

/** The page pill against the buttons in the bottom left, as the notebook's column gets narrower. */
async function narrow(t) {
  const { page } = t
  const layout = { left: ['hand', 'lock'], mid: ['selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser'], right: ['laser', 'frame'] }
  const expected = [...layout.left, ...layout.mid, ...layout.right]
  await page.evaluate((value) => localStorage.setItem('amx.boardToolbar', JSON.stringify(value)), layout)
  const toolbarGeometry = () => page.evaluate(() => {
    const host = document.querySelector('.amx-boardhost').getBoundingClientRect()
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    const buttons = [...bar.querySelectorAll(':scope > .amx-toolbar-seg > button.amx-tool, :scope > button.amx-tool')]
    const rects = buttons.map((button) => { const r = button.getBoundingClientRect(); return { button, r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } } })
    const complete = rects.every(({ r }) => r.left >= host.left - 0.5 && r.right <= host.right + 0.5 && r.top >= host.top - 0.5 && r.bottom <= host.bottom + 0.5)
    const overlap = rects.some(({ r }, i) => rects.slice(i + 1).some(({ r: q }) => r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5))
    const hits = rects.every(({ button, r }) => { const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === button || button.contains(hit) })
    return { narrow: document.querySelector('.amx-boardhost').hasAttribute('data-toolbar-narrow'), complete, overlap, hits, visible: buttons.map((button) => button.dataset.tool || (button.hasAttribute('data-zoomwrite') ? 'zoomwrite' : button.hasAttribute('data-more') ? 'more' : '')) }
  })
  const waitToolbar = async (width) => page.waitForFunction((w) => {
    const host = document.querySelector('.amx-boardhost')
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    if (!host || !bar || Math.abs(host.clientWidth - w) > 1) return false
    const state = `${host.hasAttribute('data-toolbar-narrow')}:${bar.getBoundingClientRect().width}`
    const previous = window.__toolbarStable
    window.__toolbarStable = { width: w, state }
    return previous?.width === w && previous.state === state
  }, width, { timeout: 5000 })
  const waitPanel = async (open) => page.waitForFunction((want) => !!document.querySelector('.amx-board-more') === want, open, { timeout: 5000 })
  const expectedToolbar = () => page.evaluate(() => {
    const host = document.querySelector('.amx-boardhost')
    const bar = document.querySelector('.amx-toolbar:not(.amx-toolbar-measure)')
    const all = ['hand', 'lock', 'selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser', 'laser', 'frame']
    const hasZoom = !!bar?.querySelector('[data-zoomwrite]')
    if (!host?.hasAttribute('data-toolbar-narrow')) return [...all, ...(hasZoom ? ['zoomwrite'] : [])]
    const menu = bar?.closest('.App-menu_top')
    const hr = host.getBoundingClientRect()
    const left = menu?.querySelector(':scope > .App-menu_top__left')?.getBoundingClientRect()
    const right = menu?.querySelector(':scope > .layer-ui__wrapper__top-right, :scope > .mobile-misc-tools-container')?.getBoundingClientRect()
    const available = host.clientWidth - (left ? Math.max(0, left.right - hr.left) : 0) - (right?.width ? Math.max(0, hr.right - right.left) : 0)
    const current = [...bar.querySelectorAll('[data-tool][aria-pressed="true"]')].map((button) => button.dataset.tool).find((id) => id !== 'lock') || 'selection'
    const visible = new Set(['selection', 'hand', 'freedraw', 'eraser', current])
    const width = (set) => {
      const buttons = set.size + 1 + (hasZoom ? 1 : 0)
      const separators = 1 + (hasZoom ? 1 : 0)
      return buttons * 36 + separators * 11 + (buttons + separators - 1) * 2
    }
    for (const id of all) {
      if (visible.has(id)) continue
      const next = new Set(visible)
      next.add(id)
      if (width(next) > available) break
      visible.add(id)
    }
    return [...all.filter((id) => visible.has(id)), ...(hasZoom ? ['zoomwrite'] : []), 'more']
  })
  for (const width of [900, 640, 510, 480, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await t.open(3)
    if (width !== 640) {
      const seen = await page.evaluate(() => {
        const pill = document.querySelector('.amx-pagepill').getBoundingClientRect()
        const buttons = [...document.querySelectorAll('.layer-ui__wrapper__footer-left button')].map((e) => e.getBoundingClientRect()).filter((r) => r.height)
        return {
          buttons: buttons.length,
          covered: buttons.filter((r) => r.left < pill.right && r.right > pill.left && r.top < pill.bottom && r.bottom > pill.top).length,
          inside: pill.left >= 0 && pill.right <= innerWidth && pill.bottom <= innerHeight,
        }
      })
      check(t.name(`at ${width}px the page pill covers no button`), seen.buttons > 0 && !seen.covered && seen.inside, JSON.stringify(seen))
    }
    const zoomBefore = await page.locator('.amx-tool[data-zoomwrite]').count()
    await page.locator('.amx-pagepill-n').dispatchEvent('pointerdown', { pointerType: 'pen', pointerId: 9, bubbles: true })
    await waitToolbar(width)
    if (width === 900) check(t.name('Zoom writing appears once a pen has been used'), zoomBefore === 0 && await page.locator('.amx-tool[data-zoomwrite]').count() === 1)
    const toolbarSeen = await toolbarGeometry()
    const expectedVisible = await expectedToolbar()
    check(t.name(`at ${width}px every visible toolbar button is inside and hittable`), toolbarSeen.complete && !toolbarSeen.overlap && toolbarSeen.hits, JSON.stringify({ ...toolbarSeen, width }))
    check(t.name(`at ${width}px the visible toolbar list follows the saved prefix`), toolbarSeen.visible.join(',') === expectedVisible.join(','), JSON.stringify({ actual: toolbarSeen.visible, expected: expectedVisible }))
    check(t.name(`at ${width}px the stored toolbar order is unchanged`), await page.evaluate(() => localStorage.getItem('amx.boardToolbar')) === JSON.stringify(layout), JSON.stringify(layout))
    if (width < 640) {
      const more = page.locator('.amx-tool[data-more]')
      const moreCount = await more.count()
      check(t.name(`at ${width}px the narrow toolbar has More tools`), moreCount === 1 && await more.getAttribute('aria-expanded') === 'false')
      if (moreCount !== 1) continue
      await more.click()
      await waitPanel(true)
      const panel = page.locator('.amx-board-more')
      const panelSeen = await panel.evaluate((el) => { const r = el.getBoundingClientRect(); const host = el.closest('.amx-boardhost').getBoundingClientRect(); return { inside: r.left >= host.left && r.right <= host.right && r.top >= host.top && r.bottom <= host.bottom, count: el.querySelectorAll('[data-more-tool]').length } })
      check(t.name(`at ${width}px More tools opens inside the board`), panelSeen.inside && panelSeen.count > 0, JSON.stringify(panelSeen))
      if (width === 510) {
        await page.mouse.click(2, 400)
        await waitPanel(false)
        check(t.name('clicking outside the board toolbar closes More tools'), !(await page.locator('.amx-board-more').count()), String(width))
        await more.click()
        await waitPanel(true)
      }
      if (width === 390 && await page.locator('.amx-board-more [data-more-tool="lock"]').count()) {
        await page.locator('.amx-board-more [data-more-tool="lock"]').click()
        await waitPanel(false)
        await page.waitForFunction(() => document.activeElement?.matches('.amx-tool[data-more]'), null, { timeout: 5000 })
        check(t.name('choosing a hidden lock closes More tools and focuses More tools'), await page.locator('.amx-tool[data-more]').evaluate((el) => document.activeElement === el), String(width))
        await more.click()
        await waitPanel(true)
      }
      const chosen = page.locator('.amx-board-more [data-more-tool]:not([data-more-tool="lock"])').first()
      const chosenId = await chosen.getAttribute('data-more-tool')
      if (width === 480) {
        await chosen.click()
        await waitPanel(false)
        await page.waitForFunction((id) => document.activeElement?.matches(`[data-tool="${id}"]`), chosenId, { timeout: 5000 })
        check(t.name('a tool chosen from More tools becomes visible, active, and focused'), await page.locator(`.amx-toolbar:not(.amx-toolbar-measure) [data-tool="${chosenId}"]`).getAttribute('aria-pressed') === 'true' && await page.evaluate((id) => document.activeElement?.matches(`[data-tool="${id}"]`), chosenId), chosenId)
      } else {
        await page.keyboard.press('Escape')
        await waitPanel(false)
        await page.waitForFunction(() => document.activeElement?.matches('.amx-tool[data-more]'), null, { timeout: 5000 })
        check(t.name(`at ${width}px Escape closes More tools and focuses its button`), await page.locator('.amx-tool[data-more]').evaluate((el) => document.activeElement === el), String(width))
      }
    } else {
      check(t.name(`at ${width}px the full toolbar has no More tools`), await page.locator('.amx-tool[data-more]').count() === 0 && !toolbarSeen.narrow)
    }
    if (width === 480) {
      await page.locator('.amx-tool[data-zoomwrite]').click()
      await page.locator('.amx-zw').waitFor()
      check(t.name('Zoom writing opens from the visible narrow toolbar'), await page.locator('.amx-zw').count() === 1)
      await page.locator('[data-zoom=close]').click()
      await page.waitForFunction(() => !document.querySelector('.amx-zw'), null, { timeout: 5000 })
    }
  }
  await page.setViewportSize({ width: 900, height: 820 })
  await t.open(3)
  await page.locator('.amx-pagepill-n').dispatchEvent('pointerdown', { pointerType: 'pen', pointerId: 9, bubbles: true })
  await waitToolbar(900)
  const restored = await toolbarGeometry()
  check(t.name('restoring a wide window returns the original toolbar'), !restored.narrow && restored.visible.slice(0, -1).join(',') === expected.join(',') && restored.visible.at(-1) === 'zoomwrite', JSON.stringify(restored.visible))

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
  check(t.name('dragging in the wide toolbar changes the saved order'), await page.evaluate((before) => localStorage.getItem('amx.boardToolbar') !== before, wideOrderBefore))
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
  check(t.name('dragging in the narrow toolbar does not change the saved order'), await page.evaluate((before) => localStorage.getItem('amx.boardToolbar') === before, narrowOrderBefore))

  const jitter = async (label) => {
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
    // Arrive from the narrow side and start 10px below the edge: the way back to wide needs 8px more room than the way in.
    const start = high - 10
    await page.setViewportSize({ width: 390, height: 820 })
    await waitToolbar(390)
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
      window.__toolbarNarrowTrace = trace
    })
    for (let width = start + 1; width <= start + 20; width++) {
      await page.setViewportSize({ width, height: 820 })
      await waitToolbar(width)
      await page.waitForFunction(() => !window.__toolbarNarrowTrace.pending, null, { timeout: 5000 })
    }
    for (let width = start + 19; width >= start; width--) {
      await page.setViewportSize({ width, height: 820 })
      await waitToolbar(width)
      await page.waitForFunction(() => !window.__toolbarNarrowTrace.pending, null, { timeout: 5000 })
    }
    const trace = await page.evaluate(() => {
      const t = window.__toolbarNarrowTrace
      const perWidth = t.changes.reduce((map, width) => { map[width] = (map[width] || 0) + 1; return map }, {})
      t.observer.disconnect()
      return { count: t.count, changes: t.changes, maxPerWidth: Math.max(0, ...Object.values(perWidth)) }
    })
    check(t.name(`${label} narrow-mode changes only at the two crossings`), trace.count === 2 && trace.maxPerWidth <= 1, JSON.stringify(trace))
  }
  await jitter('notebook')

  await page.setViewportSize({ width: 480, height: 820 })
  await t.open(3)
  await page.locator('.amx-pagepill-n').dispatchEvent('pointerdown', { pointerType: 'pen', pointerId: 9, bubbles: true })
  await waitToolbar(480)
  await page.evaluate(() => { window.__toolbarCanvas = document.querySelector('.excalidraw canvas.interactive') || document.querySelector('.excalidraw canvas') })
  await page.setViewportSize({ width: 900, height: 820 })
  await waitToolbar(900)
  check(t.name('narrow to wide updates the toolbar without remounting the canvas'), await page.evaluate(() => !document.querySelector('.amx-boardhost').hasAttribute('data-toolbar-narrow') && window.__toolbarCanvas === (document.querySelector('.excalidraw canvas.interactive') || document.querySelector('.excalidraw canvas'))))

  await t.h.mountCanvas(scene([strokes(0)[0]]), {})
  await page.waitForFunction(() => !document.querySelector('.amx-tool[data-zoomwrite]'), null, { timeout: 5000 })
  const paperToolbar = await toolbarGeometry()
  check(t.name('leaving the notebook removes Zoom writing and recomputes narrow layout'), !paperToolbar.visible.includes('zoomwrite') && paperToolbar.visible.join(',') === (await expectedToolbar()).join(','), JSON.stringify(paperToolbar.visible))
  await t.open(3)
  await page.locator('.amx-pagepill-n').dispatchEvent('pointerdown', { pointerType: 'pen', pointerId: 9, bubbles: true })
  await waitToolbar(900)
  check(t.name('returning to the notebook restores Zoom writing'), await page.locator('.amx-tool[data-zoomwrite]').count() === 1)
}

/** Zoom writing: the enlarged pad under the page. */
/** What the zoom writing groups share. */
function padTools(t) {
  const { page } = t
  const button = page.locator('.amx-tool[data-zoomwrite]')
  const open = async () => {
    if (!(await button.count())) await page.locator('.amx-tool[data-more]').click()
    await button.click()
    await page.locator('.amx-zw .amx-grid').waitFor()
    await page.waitForTimeout(350)
    for (let last = '', now; last !== (now = JSON.stringify(await patch())); last = now) await page.waitForTimeout(150) // a busy machine is still sliding the page into view
  }
  /** Where the patch is on the page, in page units. */
  const patch = () => page.evaluate(() => {
    const layer = [...document.querySelectorAll('.layer')].at(-1)
    const [g, r] = [layer.querySelector('.amx-grid').getBoundingClientRect(), layer.querySelector('.amx-zw-region').getBoundingClientRect()]
    const k = g.width / 793.7
    return { x: (r.x - g.x) / k, y: (r.y - g.y) / k, w: r.width / k, top: r.y, foot: r.bottom }
  })
  const pad = () => page.evaluate(() => { const r = [...document.querySelectorAll('.layer')].at(-1).querySelector('.amx-zw-pad').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
  const write = async (from, to, y = 0.5) => {
    const p = await pad()
    await page.mouse.move(p.x + p.w * from, p.y + p.h * y)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(p.x + p.w * (from + (to - from) * i / 10), p.y + p.h * y + (i % 3) * 6)
    await page.mouse.up()
  }
  const live = (n) => page.evaluate((i) => window.__book.pages[i].scene.elements.filter((e) => !e.isDeleted).map((e) => ({ id: e.id, x: e.x, y: e.y, w: e.width, color: e.strokeColor })), n)
  const fresh = async (n) => (await live(n)).filter((e) => !/^p\d+s/.test(e.id))

  return { button, open, patch, pad, write, live, fresh }
}

async function zoom(t) {
  const { page, size } = t
  const { button, open, patch, pad, write, live, fresh } = padTools(t)
  await t.open(2)
  if (size.width === 1280) {
    check(t.name('a computer that never saw a pen has no zoom writing'), !(await button.count()))
    await page.evaluate(() => document.querySelector('.amx-pagepill-n').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', pointerId: 9, bubbles: true })))
    await button.waitFor({ timeout: 2000 }).catch(() => {})
    check(t.name('a computer that has seen a pen has it'), await button.count() === 1)
  }
  await open()
  const at = await patch()
  check(t.name('opens under what is written, in view above the pad'), at.y > 290 && at.y < 340 && at.top >= 0 && at.foot <= (await pad()).y + 1, JSON.stringify(at))
  const pill = await page.evaluate(() => { const [a, b] = ['.amx-pagepill', '.amx-zw'].map((s) => document.querySelector(s).getBoundingClientRect()); return b.top - a.bottom })
  check(t.name('the page pill sits above the pad'), pill >= 0, String(pill))
  const bars = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.layer-ui__wrapper__footer-left, .App-bottom-bar .App-toolbar, .amx-pagepill')].map((e) => e.getBoundingClientRect()).filter((r) => r.height).map((r) => r.top)))
  check(t.name('no bottom button covers the patch'), at.foot <= bars, `${at.foot} vs ${bars}`)

  await write(0.1, 0.4)
  await page.waitForTimeout(700)
  const one = (await fresh(0))[0]
  const [p, scale] = [await pad(), (await patch()).w]
  check(t.name('a stroke lands on the page where the pad shows it, that much smaller'), one && Math.abs(one.x - (at.x + scale * 0.1)) < 3 && Math.abs(one.w - scale * 0.3) < 4, JSON.stringify({ one, at, p }))
  check(t.name('and the patch stays'), Math.abs((await patch()).x - at.x) < 1)
  await write(0.6, 0.9)
  await page.waitForTimeout(900)
  const moved = await patch()
  // The page sits on whole screen pixels, and one of those is up to 2 page units here
  check(t.name('writing at the right moves half a patch on'), Math.abs(moved.x - at.x - at.w / 2) < 2 && Math.abs(moved.y - at.y) < 2, JSON.stringify(moved))
  await page.locator('[data-zoom=line]').click()
  await page.waitForTimeout(400)
  const line = await patch()
  check(t.name('New line goes one ruled line down, back to the start'), Math.abs(line.x - at.x) < 1 && Math.abs(line.y - at.y - 32) < 2, JSON.stringify(line))

  // Undo belongs to the page
  const before = (await fresh(0)).length
  await write(0.1, 0.3, 0.3)
  await page.waitForTimeout(300)
  const written = (await fresh(0)).length
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await page.waitForTimeout(500)
  check(t.name('undo takes back the last stroke only'), written === before + 1 && (await fresh(0)).length === before, `${before} ${written} ${(await fresh(0)).length}`)
  await write(0.1, 0.3, 0.3)
  await page.waitForTimeout(500)
  check(t.name('and it does not come back with the next one'), (await fresh(0)).length === before + 1, String((await fresh(0)).length))

  // Down the page until it is full: the next page takes over, pad still open, at its top
  const rows = Math.ceil((1123 - (await patch()).y) / 32) + 1
  for (let i = 0; i < rows && (await t.at()) === '1/2'; i++) { await page.locator('[data-zoom=line]').last().click(); await page.waitForTimeout(40) }
  await t.done()
  await page.waitForTimeout(400)
  const next = await patch()
  check(t.name('a full page goes on to the next, from its top'), (await t.at()) === '2/2' && Math.abs(next.y - 104) < 2 && Math.abs(next.x - 92) < 2, `${await t.at()} ${JSON.stringify(next)}`)
  const first = await t.files()
  await write(0.1, 0.4)
  await page.waitForTimeout(500)
  check(t.name('writing there goes into that page alone'), first === 'new+p0s p1s' && (await t.files()) === 'new+p0s new+p1s' && (await fresh(1)).length === 1, `${first} → ${await t.files()}`)
  for (let i = 0; i < 40 && (await t.at()) === '2/2'; i++) { await page.locator('[data-zoom=line]').last().click(); await page.waitForTimeout(40) }
  await t.done()
  check(t.name('after the last page it adds one'), (await t.at()) === '3/3', await t.at())

  // The eraser works in the pad too
  await page.locator('[data-page=prev]').last().click()
  await t.done()
  await page.waitForTimeout(300)
  check(t.name('turning keeps the pad open'), await page.locator('.amx-zw').count() === 1)
  await page.locator('[data-zoom=close]').last().click()
  await page.waitForTimeout(300)
  check(t.name('closing gives the page its room back'), !(await page.locator('.amx-zw').count()) && await page.evaluate(() => Math.abs(document.querySelector('.excalidraw').getBoundingClientRect().height - innerHeight) < 1))
  check(t.name('every page kept its own strokes'), (await live(0)).filter((e) => /^p0s/.test(e.id)).length === 12 && (await live(1)).filter((e) => /^p1s/.test(e.id)).length === 12)
  await t.open(1, { blank: 0 })
  await open()
  check(t.name('a blank page opens at its top'), Math.abs((await patch()).y - 104) < 2)
  await write(0.1, 0.3)
  await page.waitForTimeout(400)
  await t.tool('Eraser').catch(async () => { await page.keyboard.press('e') })
  await write(0.05, 0.35)
  await page.waitForTimeout(500)
  check(t.name('the eraser erases there'), !(await fresh(0)).length, JSON.stringify(await fresh(0)))
}

/** Ink and pages survive what can interrupt a stroke in the pad. */
async function zoomSafety(t) {
  const { page, size } = t
  const { open, patch, pad, write, live, fresh } = padTools(t)
  const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
  const at = async (fx, fy) => { const p = await pad(); return [p.x + p.w * fx, p.y + p.h * fy] }
  /** Press and drag without lifting. */
  const begin = async (y = 0.4) => {
    await page.mouse.move(...await at(0.1, y))
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(...await at(0.1 + i * 0.03, y + (i % 2) * 0.05))
  }
  const turning = () => page.evaluate(() => document.querySelector('.amx-boardhost').hasAttribute('data-turning'))
  const remote = (edit) => page.evaluate((src) => {
    const p = window.__book.pages[0]
    const elements = p.scene.elements.map((e) => ({ ...e }))
    new Function('els', src)(elements)
    p.apply({ ...p.scene, elements })
  }, edit)

  // The other device writes while a stroke is under way here
  await t.open(2)
  await open()
  await begin()
  await remote(`Object.assign(els.find(e => e.id === 'p0s0'), { x: 300, version: 9, versionNonce: 777 }); els.push({ ...els.find(e => e.id === 'p0s1'), id: 'far', y: 700, version: 1, versionNonce: 5, index: undefined })`)
  await page.waitForTimeout(100)
  await page.mouse.up()
  await page.waitForTimeout(400)
  const mixed = await live(0)
  check(t.name('a stroke keeps what another device changed meanwhile'), mixed.find((e) => e.id === 'p0s0')?.x === 300 && mixed.some((e) => e.id === 'far') && mixed.length === 14, JSON.stringify({ n: mixed.length, x: mixed.find((e) => e.id === 'p0s0')?.x }))
  await write(0.1, 0.3, 0.7)
  await page.waitForTimeout(400)
  check(t.name('and so does the next one'), (await live(0)).length === 15 && (await live(0)).some((e) => e.id === 'far'), String((await live(0)).length))

  // Two quick strokes are two undo steps
  const had = (await live(0)).length
  await write(0.1, 0.2, 0.3)
  await write(0.25, 0.35, 0.3)
  await page.waitForTimeout(400)
  const two = (await live(0)).length
  await page.keyboard.press(undo)
  await page.waitForTimeout(400)
  check(t.name('two quick strokes undo one at a time'), two === had + 2 && (await live(0)).length === had + 1, `${had} ${two} ${(await live(0)).length}`)

  // The lift never arrives
  await begin(0.6)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForTimeout(300)
  check(t.name('leaving the window ends the stroke and keeps it'), (await live(0)).length === had + 2, String((await live(0)).length))
  await page.evaluate(() => document.querySelector('[data-page=next]').click()) // the button of the mouse is still down
  await t.done()
  check(t.name('and pages turn again'), (await t.at()) === '2/2' && !(await turning()), await t.at())
  await page.mouse.up()

  // Closing, and the canvas going away, with the pen still down
  await begin()
  await page.evaluate(() => document.querySelector('[data-zoom=close]').click())
  await page.waitForTimeout(400)
  await page.mouse.up()
  const kept = await fresh(1)
  check(t.name('closing in the middle of a stroke keeps it whole'), !(await page.locator('.amx-zw').count()) && kept.length === 1 && kept[0].w > 40, JSON.stringify(kept))
  await open()
  await begin(0.7)
  await page.evaluate(() => { window.__canvasRoot.unmount(); window.__canvasRoot = null })
  const left = await fresh(1)
  check(t.name('so does unmounting the canvas'), left.length === 2 && left.every((e) => e.w > 40), JSON.stringify(left))
  check(t.name('nothing else on that page is gone'), (await live(1)).length === 14, String((await live(1)).length))
  await page.mouse.up()

  // A smaller page next, and the edges of the paper
  await t.open(2, { papers: [{}, { paper: 'A5' }] })
  await open()
  for (let i = 0; i < 18; i++) { await page.locator('[data-zoom=line]').click(); await page.waitForTimeout(20) }
  await page.waitForTimeout(300)
  await page.locator('.amx-zw-pad canvas.interactive').focus().catch(() => {})
  await page.locator('[data-page=next]').last().click()
  await t.done()
  await page.waitForTimeout(500)
  const small = await page.evaluate(() => { const [g, r] = ['.amx-grid', '.amx-zw-region'].map((q) => document.querySelector(q).getBoundingClientRect()); const h = document.querySelector('.excalidraw').getBoundingClientRect(); return { over: r.bottom - g.bottom, seen: r.top >= h.top - 1 && r.bottom <= h.bottom + 1 } })
  check(t.name('a smaller next page keeps the patch on the paper and in view'), (await t.at()) === '2/2' && small.over < 1 && small.seen, JSON.stringify(small))
  // In a wide window the last step along a line reaches past the right edge of the paper
  if (size.width > 600) {
    await page.setViewportSize({ width: 1560, height: 820 })
    await t.open(1)
    await open()
    await write(0.7, 0.8, 0.3)
    await page.waitForTimeout(900)
    const off = await page.evaluate(() => {
      const [grid, pad] = ['.amx-zw [data-zoom-lines]', '.amx-zw-pad'].map((q) => document.querySelector(q).getBoundingClientRect())
      return { past: pad.right - grid.right, hit: document.elementFromPoint((grid.right + pad.right) / 2, pad.y + pad.height / 2)?.className }
    })
    check(t.name('no stroke starts beside the paper'), off.past > 6 && off.hit === 'amx-zw-off', JSON.stringify(off))
    await page.setViewportSize(size)
    await page.waitForTimeout(300)
    await t.open(2)
    await page.locator('[data-page=next]').last().click()
    await t.done()
    await open()
  }

  // Files dropped on the pad, and a right drag there
  const drop = await page.evaluate(() => document.querySelector('.amx-zw canvas.interactive').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })))
  check(t.name('the pad takes no dropped files'), !drop)
  const camera = () => page.evaluate(() => { const r = document.querySelector('.amx-grid').getBoundingClientRect(); return `${r.x | 0},${r.y | 0}` })
  const still = await camera()
  await page.mouse.move(...await at(0.5, 0.3))
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(...await at(0.3, 0.8), { steps: 5 })
  await page.mouse.up({ button: 'right' })
  await page.waitForTimeout(200)
  check(t.name('a right drag in the pad does not move the page'), (await camera()) === still, `${still} ${await camera()}`)
  if (size.width > 600) {
    await t.tool('Highlighter')
    await write(0.1, 0.3, 0.3)
    await page.waitForTimeout(400)
    const order = await live(1)
    check(t.name('a highlighter stroke goes under the writing, as on the page'), order.length === 13 && !/^p1s/.test(order[0].id), order.slice(0, 2).map((e) => e.id).join())
    await write(0.1, 0.2)
    const from = parseInt(await t.at())
    await page.keyboard.press('PageUp')
    await t.done()
    check(t.name('Page Up works after writing'), parseInt(await t.at()) === from - 1, `${from} → ${await t.at()}`)
  }
}

/** Where a page's picture puts things, measured on a block outside every frame. */
async function picture(t) {
  const { page } = t
  const block = (id, x, y, more) => ({ ...INK, type: 'rectangle', id, x, y, width: 60, height: 40, strokeColor: '#000000', backgroundColor: '#000000', versionNonce: 1, ...more })
  const frame = (name = 'Frame') => ({ ...block('frame', 200, 100), type: 'frame', width: 300, height: 200, strokeColor: '#bbbbbb', backgroundColor: 'transparent', name })
  const INSIDE = { frameId: 'frame' }
  const mark = block('mark', 500, 700)
  const shot = (elements, dots) => page.evaluate(async ([scene, around, dots]) => {
    const settings = { gridH: 0, gridV: 0, paper: 'A4', landscape: false, flow: 'v', gridOpacity: 100, gridDir: 'both', pageFirst: 0, pageLast: 0, pattern: null }
    const pic = await createImageBitmap(await window.__xuan.pages.image(scene, settings, { width: 794 }))
    const canvas = document.createElement('canvas')
    canvas.width = pic.width
    canvas.height = pic.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(pic, 0, 0)
    // Only around the block, so a frame's outline and name stay out of it
    const [x0, y0] = around
    const { data, width, height } = ctx.getImageData(x0, y0, 180, 160)
    let [x, y] = [Infinity, Infinity]
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) if (data[4 * (j * width + i)] < 80) { x = Math.min(x, i); y = Math.min(y, j) }
    return { x: x + x0, y: y + y0, dots: dots.map(([a, b]) => ctx.getImageData(a, b, 1, 1).data[0] < 80) }
  }, [scene(elements), [mark.x - 60, mark.y - 60], dots])
  /** `inside` / `outside`: a spot of the framed block that shows, and one the frame clips away. */
  const placed = async (name, elements, inside, outside) => {
    const at = await shot(elements, inside ? [inside, outside] : [])
    check(t.name(name), Math.abs(at.x - mark.x) <= 2 && Math.abs(at.y - mark.y) <= 2 && (!inside || (at.dots[0] && !at.dots[1])), `${JSON.stringify(at)}, wanted ${mark.x},${mark.y}`)
  }
  await placed('a page without a frame is in place', [mark])
  await placed('with a frame at the top', [frame(), mark])
  await placed('with a two-line frame name at the top', [frame('A\nB'), mark])
  await placed('with something sticking out of a frame on the left', [frame(), block('child', 160, 200, INSIDE), mark], [210, 220], [180, 220])
  await placed('with something sticking out of a frame at the top', [frame(), block('child', 300, 80, INSIDE), mark], [330, 110], [350, 90])
  await placed('with something reaching very far out of a frame', [frame(), block('child', -100000, 150, { ...INSIDE, width: 100250 }), mark], [225, 170], [100, 170])
}

async function main() {
  await Promise.all([
    device('phone', { phone: true }, { width: 390, height: 844 }, async (t) => { await pill(t); await fingers(t) }),
    device('tablet', { touch: { width: 1180, height: 820 } }, { width: 1180, height: 820 }, async (t) => { await pill(t); await fingers(t) }),
    device('desktop', {}, { width: 1280, height: 820 }, async (t) => { await pill(t); await mouse(t) }),
    device('narrow window', {}, { width: 480, height: 820 }, narrow),
    device('page picture', {}, { width: 1280, height: 820 }, picture),
  ])
  // In two halves: with every browser open at once the wheel checks see their notches arrive too far apart
  await Promise.all([
    device('zoom phone', { phone: true }, { width: 390, height: 844 }, zoom),
    device('zoom tablet', { touch: { width: 1180, height: 820 } }, { width: 1180, height: 820 }, zoom),
    device('zoom desktop', {}, { width: 1280, height: 820 }, zoom),
    device('zoom safety phone', { phone: true }, { width: 390, height: 844 }, zoomSafety),
    device('zoom safety tablet', { touch: { width: 1180, height: 820 } }, { width: 1180, height: 820 }, zoomSafety),
  ])
}

/** Runs the groups, prints the verdict and sets the exit code. */
async function report(groups) {
  try {
    await groups()
    if (!results.length) throw new Error(`No group name contains "${only}"`)
    const bad = results.filter((ok) => !ok).length
    console.log(bad ? `${bad} of ${results.length} failed` : `${results.length} checks passed`)
    if (bad) process.exitCode = 1
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}

module.exports = { device, check, report, zoom, INK, strokes, scene }

if (require.main === module) report(main)
