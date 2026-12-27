#!/usr/bin/env node
// How a full notebook feels on a slow tablet: 900 strokes a page, the processor slowed down four times. Prints numbers, checks nothing.
// After `npm run build`: node build/strip-perf.cjs [strokes per page] [slowdown]
const { device, report, scene, strokes } = require('./book-smoke.cjs')

const [N, SLOW] = [Number(process.argv[2]) || 900, Number(process.argv[3]) || 4]
const A4 = { w: 794, h: 1123 }
const full = (page) => Array.from({ length: N }, (_, i) => ({
  ...strokes(0)[0], id: `b${page}s${i}`, x: 50 + (i % 30) * 24, y: 40 + Math.floor(i / 30) * 34, width: 18, height: 12,
  points: Array.from({ length: 24 }, (_, k) => [k * 0.8, Math.sin(k / 2 + i) * 6]), pressures: Array.from({ length: 24 }, () => 0.5),
}))
const p = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))]) : NaN }

const run = () => device('perf tablet', { touch: { width: 1180, height: 820 } }, { width: 1180, height: 820 }, async (t) => {
  const { page, size } = t
  const cdp = await page.context().newCDPSession(page)
  await t.h.mountBook([0, 1, 2].map((k) => scene(full(k))), { strip: true })
  await page.waitForTimeout(1500)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW })
  await page.evaluate(() => {
    const w = window.__perf = { gaps: [], on: true, last: performance.now() }
    const tick = (now) => { w.gaps.push(now - w.last); w.last = now; if (w.on) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  const take = () => page.evaluate(() => window.__perf.gaps.splice(0))
  const now = () => page.evaluate(() => ({ at: window.__book.at, layers: window.__book.layers.length, y: document.querySelector('.layer .amx-grid').getBoundingClientRect().y }))
  const rest = async () => { for (let i = 0, last = ''; i < 80; i++) { await page.waitForTimeout(250); const k = JSON.stringify(await now()); if (k === last && (await now()).layers === 1) return; last = k } }
  await rest()
  const swipe = async (dy, steps = 24) => (await t.finger([[[size.width / 2, size.height / 2 - dy / 2], [size.width / 2, size.height / 2 + dy / 2]]], steps, 16))()
  if (await page.locator('.amx-tool[title^="Hand"]').last().isVisible()) await t.tool('Hand')
  await take()
  await swipe(-200)
  const same = await take()
  console.log(`scrolling inside a page: frame ${p(same, 0.5)} ms median, ${p(same, 0.95)} p95, ${p(same, 1)} worst`)
  await rest()
  await take()
  const began = Date.now()
  for (let i = 0; i < 3; i++) await swipe(-420)
  const moving = await take()
  console.log(`scrolling on to the next page: frame ${p(moving, 0.5)} median, ${p(moving, 0.95)} p95, ${p(moving, 1)} worst`)
  await rest()
  const over = await take()
  console.log(`handing over: page ${(await now()).at + 1} in charge after ${Date.now() - began} ms in all, longest pause ${p(over, 1)} ms`)

  // The gap in the middle of the screen, then ink on the picture page
  const bottom = () => page.evaluate(() => { const r = [...document.querySelectorAll('.layer')].at(-1).querySelector('.amx-grid').getBoundingClientRect(); return r.bottom })
  for (let i = 0; i < 12; i++) {
    const d = size.height * 0.62 - await bottom()
    if (Math.abs(d) < 60) break
    await swipe(Math.max(-420, Math.min(420, d)), 12)
    await page.waitForTimeout(60)
  }
  await rest()
  const own = await now()
  await t.tool('Draw')
  const faces = await page.evaluate(() => [...document.querySelectorAll('.amx-strip-face')].map((f) => ({ i: +f.dataset.stripPage, ...(({ x, y, width, height }) => ({ x, y, width, height }))(f.getBoundingClientRect()) })))
  const face = faces.filter((f) => f.i !== own.at).map((f) => ({ ...f, top: Math.max(f.y, 90), bottom: Math.min(f.y + f.height, size.height - 90) })).sort((a, b) => (b.bottom - b.top) - (a.bottom - a.top))[0]
  if (!face || face.bottom - face.top < 40) return console.log('no picture page on screen to write on', JSON.stringify(faces))
  const [x, y] = [face.x + face.width * 0.3, (face.top + face.bottom) / 2]
  const send = (type, px, py, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', buttons, clickCount: 1, pointerType: 'pen', force: 0.5 })
  await take()
  const down = Date.now()
  await send('mousePressed', x, y, 1)
  const first = Date.now() - down
  for (let i = 1; i <= 40; i++) { await send('mouseMoved', x + i * 5, y + Math.sin(i / 3) * 12, 1); await page.waitForTimeout(8) }
  await send('mouseReleased', x + 200, y, 0)
  const wrote = await take()
  await rest()
  await page.waitForTimeout(800)
  const kept = await page.evaluate(() => window.__book.pages.flatMap((q, i) => q.scene.elements.filter((e) => !/^b\d/.test(e.id)).map((e) => [i, e.points.length])))
  console.log(`a stroke on the picture of page ${face.i + 1}: pen down took ${first} ms, frame ${p(wrote, 0.5)} median, ${p(wrote, 1)} worst; kept as [page, points] ${JSON.stringify(kept)} of 41`)
})
report(run)
