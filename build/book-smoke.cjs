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

async function device(name, options, size, run) {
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
      await page.waitForFunction(() => document.querySelectorAll('.layer').length === 1 && !document.querySelector('[data-turning]') && !document.querySelector('.amx-face:not([style*="display: none"])'), null, { timeout: 8000 }).catch(() => {})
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
    check(t.name('ran to the end'), false, String(e).split('\n')[0])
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
  for (const width of [900, 510, 480, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await t.open(3)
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
}

async function main() {
  await Promise.all([
    device('phone', { phone: true }, { width: 390, height: 844 }, async (t) => { await pill(t); await fingers(t) }),
    device('tablet', { touch: { width: 1180, height: 820 } }, { width: 1180, height: 820 }, async (t) => { await pill(t); await fingers(t) }),
    device('desktop', {}, { width: 1280, height: 820 }, async (t) => { await pill(t); await mouse(t) }),
    device('narrow window', {}, { width: 480, height: 820 }, narrow),
  ])
  const bad = results.filter((ok) => !ok).length
  console.log(bad ? `${bad} of ${results.length} failed` : `${results.length} checks passed`)
  if (bad) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
