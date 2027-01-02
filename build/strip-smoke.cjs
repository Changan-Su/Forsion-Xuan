// Notebook pages scrolling up and down in the real canvas: what stays put, which page takes over, and what each file gets.
// Run after `npm run build`: npm run smoke:strip, or `node build/strip-smoke.cjs pinch` for the groups with "pinch" in their name.
const { device, check, report, zoom, INK, strokes, scene } = require('./book-smoke.cjs')

const GAP = 48
const A4 = { w: 794, h: 1123 }
// Bars at uneven heights, a colour per page: they tell where the canvas really drew the page, whatever the page rectangle says
const BARS = [100, 260, 450, 670, 920]
const COLOURS = ['#e00000', '#00a000', '#0000e0', '#c000c0', '#c08000', '#00a0a0']
const bars = (k) => BARS.map((y, i) => ({ ...INK, type: 'rectangle', id: `b${k}-${i}`, x: 377, y, width: 40, height: 12, strokeColor: COLOURS[k % 6], backgroundColor: COLOURS[k % 6], versionNonce: 900 + k * 10 + i }))

/** Runs in the page: watches every painted frame until told to stop. */
function watch({ bars: BARS, initialIds }) {
  // Generated stroke and text IDs can start with p or b and a digit too.
  // Keep the original IDs with each page so inserting a page cannot move the filter.
  window.__book.pages.forEach((p, i) => { p.initialIds = new Set(initialIds[i]) })
  const w = window.__watch = { frames: [], paints: 0, on: true }
  if (!window.__paintHook) {
    const proto = CanvasRenderingContext2D.prototype
    const clear = proto.clearRect
    const fill = proto.fillRect
    const seen = (c) => { if (c.canvas.classList?.contains('static') && c.canvas.isConnected) window.__watch.paints++ }
    proto.clearRect = function (...a) { seen(this); return clear.apply(this, a) }
    proto.fillRect = function (...a) { if (a[2] > 200) seen(this); return fill.apply(this, a) }
    window.__paintHook = true
  }
  const read = () => {
    const layers = [...document.querySelectorAll('.layer')]
    const layer = layers.findLast((l) => l.style.opacity === '1') ?? layers[0]
    const paper = layer?.querySelector('.amx-grid')?.getBoundingClientRect()
    if (!paper) return
    const frame = { t: performance.now(), id: layer.dataset.id, layers: layers.length, x: paper.x, y: paper.y, w: paper.width, h: paper.height, moving: !!layer.querySelector('[data-strip-scrolling]') || layer.hasAttribute('data-strip-scrolling'), pill: layer.querySelector('.amx-pagepill')?.textContent, faces: {}, off: 0, bars: 0 }
    for (const f of layer.querySelectorAll('.amx-strip-face')) if (f.style.display !== 'none') { const r = f.getBoundingClientRect(); frame.faces[f.dataset.stripPage] = { x: r.x, y: r.y, w: r.width, h: r.height, img: !!f.querySelector('img') } }
    const c = layer.querySelector('canvas.static')
    if (c && c.width) {
      const r = c.getBoundingClientRect()
      const k = c.width / r.width
      const zoom = paper.width / 794
      const col = Math.round((paper.x + 397 * zoom - r.x) * k)
      if (col >= 0 && col < c.width) {
        const { data } = c.getContext('2d').getImageData(col, 0, 1, c.height)
        for (let y = 1, from = -1; y < c.height - 1; y++) {
          const p = y * 4
          const lit = data[p + 3] > 200 && Math.max(data[p], data[p + 1], data[p + 2]) - Math.min(data[p], data[p + 1], data[p + 2]) > 90
          if (lit && from < 0) from = y
          if (!lit && from >= 0) {
            if (from > 2 && y - from > 6 * zoom * k) {
              const middle = r.y + (from + y) / 2 / k
              frame.off = Math.max(frame.off, Math.min(...BARS.map((b) => Math.abs(paper.y + (b + 6) * zoom - middle))))
              frame.bars++
            }
            from = -1
          }
        }
      }
    }
    w.frames.push(frame)
  }
  const tick = () => requestAnimationFrame(() => {
    if (!w.on) return
    // After the paint: what the reader sees, not what a later callback of the same frame still changes
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => { if (w.on) { read(); tick() } }
    port2.postMessage(0)
  })
  tick()
}

/** A device plus the helpers the strip groups share. */
function strip(name, kind, run) {
  const options = kind === 'phone' ? { phone: true } : kind === 'tablet' ? { touch: { width: 1180, height: 820 } } : {}
  const size = kind === 'phone' ? { width: 390, height: 844 } : kind === 'tablet' ? { width: 1180, height: 820 } : { width: 1280, height: 820 }
  return device(`${name} ${kind}`, options, size, async (t) => {
    const { page } = t
    const touch = kind !== 'desktop'
    const cdp = await page.context().newCDPSession(page)
    page.setDefaultTimeout(6000)
    Object.assign(t, {
      touch,
      cdp,
      open: async (n, opts) => {
        const pages = Array.from({ length: n }, (_, k) => scene(k === opts?.blank ? [] : [...strokes(k), ...bars(k)]))
        await page.evaluate(() => { if (window.__watch) window.__watch.on = false })
        await t.h.mountBook(pages, { strip: true, ...opts })
        await page.locator('.amx-grid').first().waitFor()
        await page.waitForTimeout(350)
        // Once a phone has seen a pen its bar has no hand: there a finger always moves the page
        if (touch && await page.locator('.amx-tool[title^="Hand"]').last().isVisible()) await t.tool('Hand')
        await page.evaluate(watch, { bars: BARS, initialIds: pages.map(p => p.elements.map(e => e.id)) })
      },
      frames: () => page.evaluate(() => window.__watch.frames),
      clear: () => page.evaluate(() => { window.__watch.frames.length = 0; window.__watch.paints = 0; window.__book.viewports.length = 0; window.__book.goes.length = 0; window.__book.saves.length = 0 }),
      /** What one reader sees now: the page in charge, the top of every page drawn, and what the host was asked. */
      now: () => page.evaluate(() => {
        const layers = [...document.querySelectorAll('.layer')]
        const layer = layers.findLast((l) => l.style.opacity === '1') ?? layers[0]
        const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
        const own = window.__book.pages.findIndex((p) => p.id === layer.dataset.id)
        const pages = { [own]: box(layer.querySelector('.amx-grid')) }
        for (const f of layer.querySelectorAll('.amx-strip-face')) if (f.style.display !== 'none' && Number(f.dataset.stripPage) !== own) pages[f.dataset.stripPage] = box(f)
        const b = window.__book
        return { own, pages, layers: layers.length, pill: layer.querySelector('.amx-pagepill')?.textContent, goes: b.goes.map((g) => g.to), saves: b.saves.length, views: b.viewports.length, paints: window.__watch.paints, count: b.pages.length }
      }),
      /** Nothing moved for 450 ms and one canvas is left. */
      rest: (max = 9000) => page.evaluate((max) => new Promise((done) => {
        const start = performance.now()
        let [last, since] = ['', start]
        const step = () => {
          const layers = [...document.querySelectorAll('.layer')]
          const r = layers.at(-1).querySelector('.amx-grid')?.getBoundingClientRect()
          const key = [layers.length, r?.x.toFixed(2), r?.y.toFixed(2), !!document.querySelector('[data-strip-scrolling]')].join()
          const now = performance.now()
          if (key !== last) [last, since] = [key, now]
          if ((now - since > 450 && layers.length === 1) || now - start > max) return done(layers.length === 1)
          requestAnimationFrame(step)
        }
        step()
      }), max),
      /** Moves the strip by dy pixels in one go (positive = content down). `held` keeps the finger on the glass. */
      by: async (dy, { held = false, x = size.width / 2, dx = 0 } = {}) => {
        if (!touch) {
          await page.mouse.move(size.width / 2, size.height / 2)
          const n = Math.max(1, Math.ceil(Math.max(Math.abs(dy), Math.abs(dx)) / 90))
          for (let i = 0; i < n; i++) await page.mouse.wheel(-dx / n, -dy / n)
          return () => {}
        }
        const y = size.height / 2
        const lift = await t.finger([[[x - dx / 2, y - dy / 2], [x + dx / 2, y + dy / 2]]], Math.max(4, Math.ceil(Math.abs(dy) / 45)), 8)
        if (held) return lift
        await lift()
        return () => {}
      },
      /** Brings the top of page i to y without ever coming to rest on the way. */
      to: async (i, y) => {
        for (let n = 0, stuck = 0, last; n < 40 && stuck < 3; n++) {
          const s = await t.now()
          const top = s.pages[i]?.y
          const key = `${s.own} ${s.pages[s.own].y.toFixed(1)}`
          stuck = key === last ? stuck + 1 : 0
          last = key
          const d = top === undefined ? (i > s.own ? -1 : 1) * size.height * 0.5 : y - top
          if (Math.abs(d) < 2) return
          const cap = size.height * 0.55
          await t.by(Math.max(-cap, Math.min(cap, d)))
        }
      },
      pen: async (points, wait = 6) => {
        const send = (type, [x, y], buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, clickCount: 1, pointerType: 'pen', force: 0.5 })
        await send('mousePressed', points[0], 1)
        for (const p of points.slice(1)) { await send('mouseMoved', p, 1); await page.waitForTimeout(wait) }
        return () => send('mouseReleased', points.at(-1), 0)
      },
      /** What stands on the canvas at the bottom, and where. */
      covers: () => page.evaluate(() => [...document.querySelectorAll('.layer')].at(-1).querySelectorAll('.App-bottom-bar .App-toolbar, .layer-ui__wrapper__footer-left, .amx-pagepill, .App-menu_top > *').values().map((e) => { const r = e.getBoundingClientRect(); return [e.className, Math.round(r.top), Math.round(r.bottom)].join(' ') }).toArray()),
      /** Phones have no keys. */
      undo: async () => {
        if (kind === 'phone') await page.evaluate(() => [...document.querySelectorAll('.layer')].findLast((l) => l.style.opacity === '1').querySelector('[data-testid="button-undo"]').click())
        else await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
        await page.waitForTimeout(400)
      },
      /** New elements per page, including those written on a page created during the check. */
      written: () => page.evaluate(() => window.__book.pages.map(p => p.scene.elements
        .filter(e => !e.isDeleted && !p.initialIds?.has(e.id))
        .map(e => ({ type: e.type, x: e.x, y: e.y, n: e.points?.length, text: e.text })))),
    })
    await run(t)
  })
}

const steady = (frames, tol = 1.6) => frames.filter((f) => f.off > tol)

/** While the strip moves the engine draws nothing; at rest it catches up once, and no frame shows the page and its ink apart. */
async function camera(t) {
  await t.open(3)
  await t.rest() // on a busy machine the first report comes late
  await t.clear()
  const before = await t.now()
  // Never far enough for the next page to take over; two of them fit a phone's screen
  const d = t.size.width < 600 ? 90 : 200
  const lift = await t.by(-d, { held: true })
  const mid = await t.now()
  await lift()
  await t.rest()
  const after = await t.now()
  const frames = await t.frames()
  check(t.name('the page follows'), Math.abs(before.pages[0].y - after.pages[0].y - d) < 12, `${before.pages[0].y} → ${after.pages[0].y}`)
  check(t.name('the engine draws nothing on the way'), mid.paints === 0, String(mid.paints))
  check(t.name('one report of the new place, once it stops'), mid.views === 0 && after.views === 1, `${mid.views} ${after.views}`)
  check(t.name('ink and page never part in any frame'), frames.length > 10 && frames.some((f) => f.bars) && !steady(frames).length, JSON.stringify({ n: frames.length, bad: steady(frames).slice(0, 3).map((f) => f.off.toFixed(1)) }))
  const last = frames.findLastIndex((f) => f.moving)
  check(t.name('nothing jumps when it stops'), last > 0 && Math.abs(frames[last].y - after.pages[0].y) < 1.1, `${frames[last]?.y} → ${after.pages[0].y}`)
  check(t.name('staying on the page asks the host for nothing'), !after.goes.length, String(after.goes))
}

/** From page 1 to page 3 in one go. */
async function turn(t) {
  const { page, size } = t
  await t.open(5)
  await t.clear()
  await t.to(2, 60)
  const held = await t.now()
  await t.rest()
  const s = await t.now()
  const frames = await t.frames()
  check(t.name('one stop, one request, the page that fills the screen'), s.own === 2 && (t.touch ? s.goes.at(-1) === 2 : String(s.goes) === '2'), JSON.stringify([s.own, s.goes]))
  check(t.name('no canvas is mounted while it moves'), !frames.some((f, i) => i && f.moving && frames[i - 1].moving && f.layers > frames[i - 1].layers))
  check(t.name('the new canvas is where the picture was'), Math.abs(held.pages[2].y - s.pages[2].y) < 1.6 && Math.abs(held.pages[2].x - s.pages[2].x) < 1.6, JSON.stringify([held.pages[2], s.pages[2]]))
  check(t.name('the pill said so all along'), held.pill?.includes('3') && s.pill?.includes('3'), `${held.pill} ${s.pill}`)
  check(t.name('ink and page never part'), !steady(frames).length, JSON.stringify(steady(frames).slice(0, 3)))
  // Neighbours on every frame: no blank gap where a page belongs
  const holes = frames.filter((f) => { const own = Number(f.id.slice(1)); const foot = f.y + f.h; return own < 4 && foot + GAP < size.height - 5 && !f.faces[own + 1] })
  check(t.name('a page on screen is always drawn'), !holes.length, String(holes.length))
  check(t.name('no picture is missing its ink'), !frames.some((f) => Object.values(f.faces).some((r) => !r.img)))
  // At rest between two pages nothing pulls the view back to one of them
  await t.to(2, -A4.h * (s.pages[2].w / A4.w) + size.height * 0.62)
  await t.rest()
  const between = await t.now()
  await page.mouse.move(size.width / 2 + 30, size.height * 0.3)
  await page.mouse.move(size.width / 2 - 30, size.height * 0.35)
  await page.waitForTimeout(400)
  const later = await t.now()
  check(t.name('resting between two pages stays there'), Math.abs(between.pages[2].y - later.pages[2].y) < 1, `${between.pages[2]?.y} → ${later.pages[2]?.y}`)
}

/** The strip keeps moving while the next canvas is on its way. */
async function follow(t) {
  const { page } = t
  await t.open(5, { delay: 250 })
  await t.clear()
  await t.to(1, 80)
  await page.waitForFunction(() => window.__book.goes.length === 1, null, { timeout: 5000 }).catch(() => {})
  let lift = await t.by(-120, { held: true })
  const held = await t.now()
  if (t.touch) {
    await page.waitForTimeout(900)
    const waiting = await t.now()
    check(t.name('a finger on the glass keeps the old canvas in charge'), waiting.own === 0 && Math.abs(waiting.pages[1].y - held.pages[1].y) < 1, JSON.stringify([waiting.own, waiting.pages[1]?.y, held.pages[1]?.y]))
  }
  await lift()
  await t.rest()
  const s = await t.now()
  check(t.name('the new canvas joins where the strip is now'), s.own === 1 && Math.abs(s.pages[1].y - held.pages[1].y) < (t.touch ? 1.6 : 125), JSON.stringify([s.own, held.pages[1]?.y, s.pages[1]?.y]))
  let frames = await t.frames()
  const tops = frames.map((f) => (f.id === 'p1' ? f.y : f.faces[1]?.y)).filter((y) => y !== undefined)
  const back = tops.slice(1).filter((y, i) => y - tops[i] > 2)
  check(t.name('nobody is pulled back'), !back.length, JSON.stringify(back.slice(0, 3)))
  await t.clear()
  await t.to(2, 80)
  await page.waitForFunction(() => window.__book.goes.length === 1, null, { timeout: 5000 }).catch(() => {})
  await t.to(3, 80)
  await t.rest()
  const far = await t.now()
  check(t.name('the last stop wins'), far.own === 3 && Math.abs(far.pages[3].y - 80) < 3, JSON.stringify([far.own, far.goes, far.pages[3]?.y]))
  await t.clear()
  await t.to(4, 80)
  await page.waitForFunction(() => window.__book.goes.length === 1, null, { timeout: 5000 }).catch(() => {})
  await t.to(3, 60)
  await t.rest()
  const home = await t.now()
  check(t.name('changing your mind ends on the first page again'), home.own === 3 && home.layers === 1 && Math.abs(home.pages[3].y - 60) < 3, JSON.stringify([home.own, home.goes, home.layers]))
}

/** The host says no, or never answers. */
async function refuse(t) {
  const { page, size } = t
  await t.open(3, { refuse: true })
  await t.clear()
  await t.to(1, 80)
  await t.rest(3000)
  const s = await t.now()
  check(t.name('refused: nothing slides back and the pill is honest'), s.own === 0 && Math.abs(s.pages[1].y - 80) < 2 && s.pill?.includes('2'), JSON.stringify([s.own, s.pages[1]?.y, s.pill]))
  await t.to(0, 60)
  await t.rest(3000)
  await t.tool('Draw')
  await (await t.pen(Array.from({ length: 12 }, (_, i) => [size.width * 0.35 + i * 6, size.height * 0.4])))()
  await page.waitForTimeout(500)
  const w = await t.written()
  check(t.name('refused: the old canvas still writes'), w[0].length === 1 && !w[1].length, JSON.stringify(w.map((p) => p.length)))
  await t.open(3, { never: true })
  await t.clear()
  await t.to(1, 80)
  await page.waitForTimeout(600)
  await t.by(-20)
  await page.waitForTimeout(600)
  const early = (await t.now()).goes.length
  await page.waitForTimeout(8000)
  await t.by(20)
  await page.waitForTimeout(600)
  const late = await t.now()
  check(t.name('no answer: asks again only after eight seconds'), early === 1 && late.goes.length === 2 && late.own === 0, `${early} ${late.goes.length}`)
}

/** Pen down while the strip still runs, on a picture and between two pages. */
async function pen(t) {
  const { page, size } = t
  await t.open(3)
  await t.tool('Draw')
  const line = (x, y, n = 14) => Array.from({ length: n }, (_, i) => [x + i * 6, y + (i % 3)])
  const at = [size.width * 0.35, size.height * (size.width < 600 ? 0.2 : 0.45)]
  // Pen seen: from here on a finger scrolls under the pen tool
  await page.evaluate(() => { window.__motion = true })
  await (await t.pen(line(at[0], at[1] - 60, 6)))()
  await page.waitForTimeout(400)
  if (t.touch) await (await t.finger([[[size.width / 2, size.height * 0.6], [size.width / 2, size.height * 0.6 - 50]]], 5, 14))()
  else await t.by(-160)
  const moving = await t.now()
  const lift = await t.pen(line(...at))
  const down = await t.now()
  await lift()
  await page.waitForTimeout(500)
  const s = await t.now()
  const [, stroke] = (await t.written())[0]
  const k = s.pages[0].w / A4.w
  const seen = stroke && [s.pages[0].x + stroke.x * k, s.pages[0].y + stroke.y * k]
  check(t.name('a stroke that stops the glide lands under the pen'), stroke && Math.abs(seen[0] - at[0]) < 1.5 && Math.abs(seen[1] - at[1]) < 3 && stroke.n >= 12, JSON.stringify({ seen, at, n: stroke?.n }))
  check(t.name('and the page holds still under it'), Math.abs(down.pages[0].y - s.pages[0].y) < 1, `${moving.pages[0].y} ${down.pages[0].y} ${s.pages[0].y}`)
  // The canvas moved up with the page; the pen comes down on what that left bare at the bottom
  const foot = [at[0], (await t.now()).pages[0].y + A4.h * k > size.height - 150 ? size.height - 190 : at[1]]
  await t.by(-140, { held: t.touch }).then(async (lift) => { await lift() })
  await (await t.pen(line(...foot)))()
  await page.waitForTimeout(500)
  const low = await t.now()
  const last = (await t.written())[0].at(-1)
  const spot2 = last && [low.pages[0].x + last.x * k, low.pages[0].y + last.y * k]
  check(t.name('nor does it matter where on the page'), (await t.written())[0].length === 3 && Math.abs(spot2[0] - foot[0]) < 1.5 && Math.abs(spot2[1] - foot[1]) < 3, JSON.stringify([spot2, foot, (await t.written())[0].length]))
  await page.evaluate(() => { window.__motion = false })
  // Half and half: page 1 in charge above, page 2 a picture below
  await t.open(3)
  const zoom = (await t.now()).pages[0].w / A4.w
  await t.to(0, size.height * 0.66 - A4.h * zoom)
  await t.rest()
  await t.tool('Draw')
  const half = await t.now()
  const kept = JSON.stringify(await t.written())
  await t.clear()
  const gapY = half.pages[0].y + half.pages[0].h + (GAP * zoom) / 2
  await (await t.pen(line(at[0], gapY)))()
  await page.waitForTimeout(400)
  check(t.name('the gap takes no ink'), JSON.stringify(await t.written()) === kept, JSON.stringify(await t.written()))
  check(t.name('and asks for no other page'), !(await t.now()).goes.length)
  await t.rest()
  await t.tool('Hand').catch(() => {})
  const spot = [size.width / 2, (await t.now()).pages[1]?.y + 70]
  if (t.touch) await (await t.finger([[spot, spot]], 1, 10))()
  else await page.mouse.click(...spot)
  await t.rest()
  const tapped = await t.now()
  check(t.name('a tap on a picture makes it the page'), tapped.own === 1 && !(await t.written()).flat().length, JSON.stringify([tapped.own, await t.written()]))
}

/** Every other way of taking hold of the pages. */
async function grab(t) {
  const { page, size, cdp } = t
  await t.open(3)
  await t.clear()
  const [x, y] = [size.width / 2, size.height / 2]
  const top = async () => { await t.rest(); return (await t.now()).pages[0].y }
  const home = await top()
  if (t.touch) {
    // One finger moves the page, a second one joins: the pinch starts from where the page is now
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([px, py], id) => ({ id, x: px, y: py })) })
    await touch('touchStart', [[x, y]])
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x, y - i * 8]]); await page.waitForTimeout(12) }
    const held = (await t.now()).pages[0]
    await touch('touchStart', [[x, y - 64], [x + 40, y + 60]])
    await page.waitForTimeout(40)
    const joined = (await t.now()).pages[0]
    check(t.name('a second finger does not make the page jump'), Math.abs(held.y - joined.y) < 1.6 && Math.abs(held.w - joined.w) < 1, `${held.y} → ${joined.y}`)
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [[x, y - 64 - i * 6], [x + 40, y + 60 + i * 6]]); await page.waitForTimeout(14) }
    await touch('touchEnd', [])
    await t.rest()
    check(t.name('and then it pinches'), (await t.now()).pages[0].w > held.w * 1.3, `${held.w} → ${(await t.now()).pages[0].w}`)
    // The system takes the finger away (a back gesture, a call)
    await t.open(3)
    await touch('touchStart', [[x, y]])
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x, y - i * 8]]); await page.waitForTimeout(12) }
    const before = (await t.now()).pages[0].y
    await touch('touchCancel', [])
    check(t.name('a gesture the system takes over leaves the page where it is'), Math.abs(await top() - before) < 1.6, `${before} → ${(await t.now()).pages[0].y}`)
  } else {
    const drag = async (button) => {
      await page.mouse.move(x, y)
      await page.mouse.down({ button })
      for (let i = 1; i <= 10; i++) { await page.mouse.move(x, y - i * 10); await page.waitForTimeout(8) }
      await page.mouse.up({ button })
    }
    await t.tool('Hand')
    await drag('left')
    const hand = await top()
    check(t.name('the hand tool drags'), Math.abs(home - hand - 100) < 8, `${home} → ${hand}`)
    await t.tool('Selection')
    await drag('middle')
    const middle = await top()
    check(t.name('so does the middle button'), Math.abs(hand - middle - 100) < 8, `${hand} → ${middle}`)
    await page.keyboard.down('Space')
    await drag('left')
    await page.keyboard.up('Space')
    const space = await top()
    check(t.name('and the space bar'), Math.abs(middle - space - 100) < 8, `${middle} → ${space}`)
    check(t.name('none of them draws a box'), !(await t.written()).flat().length)
  }
  const bad = steady(await t.frames())
  check(t.name('ink and page never part'), !bad.length, JSON.stringify(bad.slice(0, 3)))
}

/** Where a page is drawn right now, for writing on it: `at` in page units. */
const spotOn = (s, page, [x, y]) => { const r = s.pages[page]; const k = r.w / A4.w; return [r.x + x * k, r.y + y * k] }
/** The end of page 1 above, in charge, the start of page 2 below as a picture, a pen in hand. */
async function halves(t, n = 3, opts = {}) {
  const { size } = t
  await t.open(n, opts)
  const k = (await t.now()).pages[0].w / A4.w
  await t.to(0, size.height * 0.58 - A4.h * k)
  await t.rest()
  await t.tool('Draw')
  if ((await t.now()).own !== 0) throw new Error('page 1 should be the one in charge')
  await t.clear()
  return k
}
/** As far out as it goes. */
const zoomOut = async (t) => {
  await t.page.mouse.move(t.size.width / 2, t.size.height / 2)
  await t.page.keyboard.down('Control')
  for (let i = 0; i < 12; i++) { await t.page.mouse.wheel(0, 120); await t.page.waitForTimeout(30) }
  await t.page.keyboard.up('Control')
  await t.rest()
}
const flat = (x, y, n = 14) => Array.from({ length: n }, (_, i) => [x + i * 6, y + (i % 3)])
/** Ink on both sides of the gap, in places no other stroke uses. */
const UPPER = [420, 1050]
const LOWER = [420, 60]

/** A stroke belongs to the page it was started on, from the first point to the last, whatever the host is doing. */
async function ink(t) {
  const { page } = t
  const k = await halves(t, 3, { delay: 350 })
  // Is there ink at this place on page 2 in what the reader sees? The writing layer, the canvas and the picture all count
  await page.evaluate(([x, y]) => {
    const seen = window.__seen = { frames: [], on: true }
    const pictures = new Map()
    const dark = (ctx, px, py) => { const { data } = ctx.getImageData(Math.max(0, px - 2), Math.max(0, py - 3), 5, 7); for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 120 && data[i] < 110) return true; return false }
    const onCanvas = (c, sx, sy) => { const r = c.getBoundingClientRect(); const q = c.width / r.width; return !!c.width && dark(c.getContext('2d'), Math.round((sx - r.x) * q), Math.round((sy - r.y) * q)) }
    const tick = () => requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        if (!seen.on) return
        const layers = [...document.querySelectorAll('.layer')].filter((l) => l.style.visibility !== 'hidden')
        const layer = layers.findLast((l) => l.style.opacity === '1')
        const own = layer.dataset.id === 'p1'
        const r = (own ? layer.querySelector('.amx-grid') : layer.querySelector('.amx-strip-face[data-strip-page="1"]')).getBoundingClientRect()
        const [sx, sy] = [r.x + (x * r.width) / 794, r.y + (y * r.width) / 794]
        const writer = layer.querySelector('.amx-strip-ink canvas.static')
        const img = layer.querySelector('.amx-strip-face[data-strip-page="1"] img')
        if (img?.complete && img.naturalWidth && !pictures.has(img.src)) {
          const c = document.createElement('canvas')
          Object.assign(c, { width: img.naturalWidth, height: img.naturalHeight })
          c.getContext('2d').drawImage(img, 0, 0)
          pictures.set(img.src, dark(c.getContext('2d'), Math.round((x * img.naturalWidth) / 794), Math.round((y * img.naturalWidth) / 794)))
        }
        const main = [...layer.querySelectorAll('canvas.static')].find((c) => !c.closest('.amx-strip-ink'))
        seen.frames.push([layer.dataset.id, !own && !!writer && onCanvas(writer, sx, sy), own && onCanvas(main, sx, sy), !own && !!pictures.get(img?.src)])
        tick()
      }
      port2.postMessage(0)
    })
    window.__see = tick
  }, [LOWER[0] + 40, LOWER[1] + 1])
  const from = spotOn(await t.now(), 1, LOWER)
  await (await t.pen(flat(...from)))()
  await page.waitForTimeout(40)
  await page.evaluate(() => window.__see())
  const early = await t.written()
  check(t.name('nothing lands on the page in charge'), !early[0].length, JSON.stringify(early))
  await page.waitForFunction(() => window.__book.goes.length === 1, null, { timeout: 4000 }).catch(() => {})
  // Two more while the other canvas is on its way
  await (await t.pen(flat(from[0], from[1] + 60 * k)))()
  await (await t.pen(flat(from[0], from[1] + 120 * k)))()
  await t.rest()
  await page.waitForTimeout(400)
  const s = await t.now()
  const w = await t.written()
  const frames = await page.evaluate(() => { window.__seen.on = false; return window.__seen.frames })
  check(t.name('all three are on the page they were written on'), s.own === 1 && !w[0].length && w[1].length === 3 && !w[2].length, JSON.stringify([s.own, w.map((p) => p.length)]))
  check(t.name('whole, and where the pen was'), w[1].length === 3 && w[1].every((e, i) => e.n >= 12 && Math.abs(e.x - LOWER[0]) < 2 && Math.abs(e.y - LOWER[1] - i * 60) < 4), JSON.stringify(w[1]))
  const blank = frames.filter(([, a, b, c]) => !a && !b && !c)
  check(t.name('the ink never leaves the screen'), frames.length > 20 && frames.some((f) => f[0] === 'p1') && !blank.length, JSON.stringify([frames.length, blank.length, blank[0]]))
  await t.undo()
  const u = await t.written()
  const originals = await page.evaluate(() => {
    const p = window.__book.pages[1]
    return p.scene.elements.filter(e => !e.isDeleted && e.type === 'freedraw' && p.initialIds.has(e.id)).length
  })
  check(t.name('undo takes back one stroke, the last one'), u[1].length === 2 && Math.abs(u[1].at(-1).y - LOWER[1] - 60) < 4 && originals === 12, JSON.stringify(u[1]))
  // Straight away: the stroke has not reached the other canvas yet. The button is only alive once page 1 has something to undo
  // The next canvas is mounted and waits for the picture of the page it leaves: until it takes over, the pen is still the old one's
  await halves(t, 3, { pictureDelay: 1500 })
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForFunction(() => window.__book.layers.length === 2 && document.querySelector('.layer:last-child canvas.interactive'), null, { timeout: 5000 })
  await page.waitForTimeout(250)
  const mid = await t.now()
  await (await t.pen(flat(...spotOn(mid, 0, [420, 1080]))))()
  await page.waitForTimeout(60)
  const held = await t.written()
  check(t.name('a canvas on its way takes no pen'), mid.own === 0 && mid.layers === 2 && (await t.now()).own === 0 && held[0].length === 2, JSON.stringify([mid.own, mid.layers, held.map((p) => p.length)]))
  await t.rest()
  await page.waitForTimeout(400)
  check(t.name('and nothing written meanwhile is lost'), String((await t.written()).map((p) => p.length)) === '2,1,0', JSON.stringify((await t.written()).map((p) => p.length)))
  await halves(t, 3, { delay: 600 })
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForTimeout(60)
  await t.undo()
  await t.rest()
  await page.waitForTimeout(300)
  check(t.name('undone before it got there, it never gets there'), String((await t.written()).map((p) => p.length)) === '1,0,0', JSON.stringify(await t.written()))
}

/** Writing back and forth faster than any canvas can follow. */
async function weave(t) {
  const { page } = t
  await halves(t, 3, { delay: 120 })
  for (let i = 0; i < 4; i++) {
    const s = await t.now()
    await (await t.pen(flat(...spotOn(s, 0, [420, 930 + i * 24]), 10), 4))()
    await (await t.pen(flat(...spotOn(s, 1, [420, 40 + i * 24]), 10), 4))()
    if (i === 1) await page.waitForTimeout(420) // long enough for one to take over in the middle
  }
  await t.rest()
  await page.waitForTimeout(700)
  await t.rest()
  const w = await t.written()
  const on = (list, y0) => list.length === 4 && list.map((e) => e.y).sort((a, b) => a - b).every((y, i) => Math.abs(y - y0 - i * 24) < 4)
  check(t.name('every stroke on its own page, none twice'), on(w[0], 930) && on(w[1], 40) && !w[2].length, JSON.stringify(w.map((p) => p.map((e) => Math.round(e.y)))))
  check(t.name('at most three canvases'), (await t.now()).layers <= 3, String((await t.now()).layers))
}

/** Another device adds or removes pages while ink waits for its canvas and while one is on its way. */
async function renumber(t) {
  const { page } = t
  const shift = (how) => page.evaluate((how) => {
    const b = window.__book
    const blank = { id: 'x', scene: { ...b.pages[0].scene, elements: [] }, settings: { ...b.pages[0].settings }, image: null }
    if (how === 'insert') { b.pages.unshift(blank); b.at++ }
    else if (how === 'between') b.pages.splice(1, 0, blank)
    else b.pages.splice(1, 1)
    b.tick()
  }, how)
  const onIds = async () => { const w = await t.written(); const ids = await page.evaluate(() => window.__book.pages.map((p) => p.id)); return Object.fromEntries(w.map((p, i) => [ids[i], p.length])) }
  await halves(t, 3, { delay: 600 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await shift('insert')
  await t.rest()
  await page.waitForTimeout(1500)
  const a = await onIds()
  check(t.name('a page put in front does not take the ink of the next'), a.p1 === 1 && !a.p0 && !a.x && !a.p2, JSON.stringify(a))
  await halves(t, 3, { delay: 600 })
  await page.waitForTimeout(400)
  const lift = await t.pen(flat(...spotOn(await t.now(), 1, LOWER)))
  await shift('insert')
  await lift()
  await t.rest()
  await page.waitForTimeout(1500)
  const b = await onIds()
  check(t.name('nor does it take a stroke still being written'), b.p1 === 1 && !b.p0 && !b.x && !b.p2, JSON.stringify(b))
  await halves(t, 3, { delay: 600 })
  const between = await t.pen(flat(...spotOn(await t.now(), 1, LOWER)))
  await shift('between')
  await between()
  await t.rest()
  await page.waitForTimeout(1500)
  const p1 = (await t.written())[2]
  check(t.name('a page put in between leaves the stroke where it was written'), p1.length === 1 && Math.abs(p1[0].x - LOWER[0]) < 4 && Math.abs(p1[0].y - LOWER[1]) < 4, JSON.stringify([await onIds(), p1]))
  await halves(t, 3, { delay: 600 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForTimeout(400)
  await shift('remove')
  await t.rest()
  await page.waitForTimeout(700)
  const c = await onIds()
  const s = await t.now()
  check(t.name('a page removed takes its ink with it'), !c.p0 && !c.p2 && s.count === 2 && s.layers === 1, JSON.stringify([c, s.count, s.layers]))
  const z = await t.now()
  await (await t.pen(flat(...spotOn(z, z.own, z.own ? LOWER : UPPER))))()
  await page.waitForTimeout(900)
  check(t.name('and writing goes on'), Object.values(await onIds()).reduce((x, y) => x + y) === 1, JSON.stringify([await onIds(), z.own, z.pages]))
}

/** The notebook goes away with a stroke still being written, or with ink no canvas has fetched. */
async function leave(t) {
  const { page } = t
  const inks = () => page.evaluate(() => window.__book.inks.map(([n, ids]) => [n, ids.length]))
  await halves(t, 3, { delay: 5000 })
  const at = spotOn(await t.now(), 1, LOWER)
  await (await t.pen(flat(...at)))()
  await page.waitForTimeout(30)
  await t.pen(flat(at[0], at[1] + 40)) // never lifted
  await page.evaluate(() => { window.__watch.on = false; window.__canvasRoot.unmount(); window.__canvasRoot = null })
  await page.waitForTimeout(300)
  const w = await t.written()
  check(t.name('closing in the middle of a stroke keeps it and the one before'), !w[0].length && w[1].length === 2 && w[1].every((e) => e.n >= 12), JSON.stringify([w.map((p) => p.map((e) => e.n)), await inks()]))
  await page.mouse.up().catch(() => {})
  await halves(t, 3, { delay: 5000 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForTimeout(30)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(200)
  check(t.name('so does the page being hidden'), (await t.written())[1].length === 1, JSON.stringify(await inks()))
  await halves(t, 3, { delay: 5000 })
  const spot = spotOn(await t.now(), 1, LOWER)
  await (await t.pen(flat(...spot)))()
  await page.waitForTimeout(30)
  await t.pen(flat(spot[0], spot[1] + 40)) // never lifted
  const given = await page.evaluate(() => { for (const f of window.__book.flushes) f(); return window.__book.inks.flatMap(([n, ids]) => ids.map(() => n)) })
  await page.waitForTimeout(200)
  check(t.name('the host asks for the ink and has it before the call returns'), String(given) === '1,1' && (await t.written())[1].length === 2, JSON.stringify([given, (await t.written()).map((p) => p.length)]))
  await page.mouse.up().catch(() => {})
  await halves(t, 3, { delay: 5000 })
  await t.pen(flat(...spotOn(await t.now(), 1, LOWER))) // never lifted
  await page.evaluate(() => { window.__book.options.strip = false; window.__book.tick() })
  await page.waitForTimeout(300)
  check(t.name('turning pages sideways again in the middle of a stroke keeps it'), (await t.written())[1].length === 1, JSON.stringify([await inks(), (await t.written()).map((p) => p.length)]))
  await page.mouse.up().catch(() => {})
  await halves(t, 3, { refuse: true, inkFails: 1 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForTimeout(900)
  const failed = (await t.written())[1].length
  await (await t.pen(flat(...spotOn(await t.now(), 1, [420, 100]))))()
  await page.waitForTimeout(900)
  const kept = await t.written()
  check(t.name('a host that cannot open the page gets the ink, again if it could not store it'), failed === 0 && !kept[0].length && kept[1].length === 2, JSON.stringify([failed, kept.map((p) => p.length), await inks()]))
}

/** Someone else writes on the same page meanwhile. */
async function remote(t) {
  const { page } = t
  const other = { ...INK, id: 'remote', type: 'freedraw', x: 200, y: 300, width: 55, height: 14, versionNonce: 77, points: Array.from({ length: 12 }, (_, j) => [j * 5, 0]), pressures: Array(12).fill(0.5) }
  // Filtering by prefix would hide these new strokes along with the built-in strokes and colour bars.
  const arrive = (n) => page.evaluate(([n, e]) => { const p = window.__book.pages[n]; p.scene = { ...p.scene, elements: [...p.scene.elements, e] }; p.apply?.(p.scene) }, [n, { ...other, id: n ? 'p1-new' : 'b0-new' }])
  await halves(t, 3, { delay: 350 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await arrive(1)
  await t.rest()
  await page.waitForTimeout(400)
  const w = await t.written()
  check(t.name('both strokes stay, on that page only'), w[1].length === 2 && !w[0].length && !w[2].length, JSON.stringify(w.map((p) => p.length)))
  // Page 1 sleeps now (nothing written) or is gone: page 2 in charge, ink arrives for page 1 from outside and from here
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await arrive(0)
  await t.rest()
  await page.waitForTimeout(400)
  const back = await t.written()
  check(t.name('and the other way round'), back[0].length === 2 && back[1].length === 2, JSON.stringify(back.map((p) => p.length)))
}

/** Undo belongs to the page, and outlives a look at the next one. */
async function history(t) {
  const { page, size } = t
  await halves(t, 6)
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await (await t.pen(flat(...spotOn(await t.now(), 0, [420, 1000]))))()
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await t.rest()
  await page.waitForTimeout(500)
  const mid = await t.now()
  await t.to(0, size.height * 0.5 - A4.h * (mid.pages[0].w / A4.w))
  await t.by(60)
  await t.rest()
  // The pen comes back to page 1; that wakes its canvas
  const s = await t.now()
  if (s.own !== 0) { await (await t.pen(flat(...spotOn(s, 0, [420, 940]))))(); await t.rest(); await page.waitForTimeout(500) }
  const before = (await t.written()).map((p) => p.length)
  await t.undo()
  await t.undo()
  const after = (await t.written()).map((p) => p.length)
  check(t.name('back on the page, its own strokes are undone and nobody else\'s'), (await t.now()).own === 0 && before[1] === 1 && after[1] === 1 && after[0] === before[0] - 2 && (await t.written())[0].every((e) => Math.abs(e.y - UPPER[1]) < 4), JSON.stringify([before, after]))
  let most = 0
  for (let i = 1; i < 6; i++) {
    await t.to(i, size.height * 0.3)
    await t.rest()
    await (await t.pen(flat(...spotOn(await t.now(), i, [420, 60]))))()
    await page.waitForTimeout(450)
    most = Math.max(most, (await t.now()).layers)
  }
  await t.rest()
  await page.waitForTimeout(300)
  const w = await t.written()
  check(t.name('writing on page after page keeps three canvases at most'), most <= 3 && w.slice(1).every((p) => p.length >= 1), JSON.stringify([most, w.map((p) => p.length)]))
}

/** Fingers that write, and the tools that do not. */
async function hands(t) {
  const { page, size } = t
  if (t.touch) {
    // No pen has been seen: with the pen tool a finger writes, on any page
    const k = await halves(t)
    const from = spotOn(await t.now(), 1, LOWER)
    await (await t.finger([[from, [from[0] + 90, from[1] + 4]]], 14, 8))()
    await t.rest()
    await page.waitForTimeout(400)
    const w = await t.written()
    check(t.name('a finger writes on the picture too'), w[1].length === 1 && !w[0].length && Math.abs(w[1][0].x - LOWER[0]) < 3, JSON.stringify(w))
    await halves(t)
    const s = await t.now()
    const [a, b] = [spotOn(s, 0, [420, 1040]), spotOn(s, 1, [420, 70])]
    await (await t.finger([[b, [b[0], b[1] + 70]], [a, [a[0], a[1] - 70]]], 14, 14))()
    await t.rest()
    await page.waitForTimeout(400)
    const after = await t.now()
    check(t.name('two fingers across two pages pinch and leave no ink'), Object.values(after.pages)[0].w > A4.w * k * 1.2 && !(await t.written()).flat().length, JSON.stringify([A4.w * k, Object.values(after.pages)[0].w, await t.written()]))
  }
  if (t.touch) {
    // With a tool that gives the picture nothing, the first finger is kept by the strip until the second one comes
    const k = await halves(t)
    await page.keyboard.press('v')
    const s = await t.now()
    const [a, b] = [spotOn(s, 0, [420, 1040]), spotOn(s, 1, [420, 70])]
    await (await t.finger([[b, [b[0], b[1] + 70]], [a, [a[0], a[1] - 70]]], 14, 14))()
    await t.rest()
    await page.waitForTimeout(400)
    const w = Object.values((await t.now()).pages)[0].w
    check(t.name('two fingers pinch with the arrow too'), w > A4.w * k * 1.2, JSON.stringify([A4.w * k, w]))
  }
  await halves(t)
  await t.tool('Eraser')
  const s = await t.now()
  const count = () => page.evaluate(() => window.__book.pages.map((p) => p.scene.elements.filter((e) => !e.isDeleted).length).join())
  const was = await count()
  const row = spotOn(s, 1, [80, 170])
  await (await t.pen(flat(row[0], row[1], 40)))()
  await page.waitForTimeout(500)
  check(t.name('the eraser does nothing to a picture'), await count() === was, `${was} → ${await count()} ${JSON.stringify([s, row, (await t.now()).own, (await t.now()).goes])}`)
  void size
  // Page 1 fell asleep with the pen in hand. What is in hand now goes along when it wakes
  await halves(t)
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForFunction(() => window.__book.layers.some((l) => l.asleep), null, { timeout: 6000 })
  await page.waitForTimeout(500)
  await t.tool('Eraser')
  await page.mouse.click(...spotOn(await t.now(), 0, [420, 1000])) // with this tool a click on a picture goes to that page
  await page.waitForFunction(() => window.__book.layers.findLast((l) => l.ready && !l.asleep).id === 'p0', null, { timeout: 6000 })
  const held = await page.evaluate(() => [...[...document.querySelectorAll('.layer')].findLast((l) => l.style.opacity === '1').querySelectorAll('.amx-tool[aria-pressed="true"]')].map((b) => b.title))
  check(t.name('a canvas that wakes has the tool of the one before'), held.some((x) => x.startsWith('Eraser')) && !held.some((x) => x.startsWith('Draw')), JSON.stringify(held))
  // The system swallowed a lift. The next stroke is its own, on its own page
  await t.open(3, { at: 1, papers: [{}, { paper: 'A5', landscape: true }, {}] })
  await zoomOut(t)
  await t.to(1, size.height / 2 - (await t.now()).pages[1].h / 2)
  await t.rest()
  await t.tool('Draw')
  const three = await t.now()
  await t.pen(flat(...spotOn(three, 0, [420, 1040]))) // never lifted
  await (await t.pen(flat(...spotOn(three, 2, [420, 90]))))()
  await page.waitForTimeout(900)
  await t.rest()
  const both = (await t.written()).map((p) => p.length)
  check(t.name('a lift that never came does not drag the next stroke along'), three.own === 1 && String(both) === '1,0,1' && (await t.now()).own === 2, JSON.stringify([three.own, both, (await t.now()).own]))
  // Undo takes back the last thing done, also when an earlier stroke still waits for its canvas
  await halves(t, 3, { delay: 5000 })
  await (await t.pen(flat(...spotOn(await t.now(), 1, LOWER))))()
  await page.waitForTimeout(60)
  await (await t.pen(flat(...spotOn(await t.now(), 0, UPPER))))()
  await page.waitForTimeout(60)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await page.waitForTimeout(100)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(200)
  const left = (await t.written()).map((p) => p.length)
  check(t.name('undo takes back the last stroke, not one waiting on another page'), String(left) === '0,1,0', JSON.stringify(left))
}

/** Reading back and forth gives the host nothing to write: a canvas reports whenever its view changes, always with the same text. */
async function reading(t) {
  await t.open(3)
  for (const i of [1, 2, 1, 0]) { await t.to(i, 60); await t.rest() }
  const s = await t.now()
  const texts = await t.page.evaluate(() => window.__book.pages.map((p) => (p.texts ?? []).length))
  check(t.name('four stops, four canvases'), s.own === 0 && s.layers === 1 && (t.touch || String(s.goes) === '1,2,1,0'), String(s.goes))
  check(t.name('every report of a page is the same text'), texts.every((n) => n === 1), JSON.stringify(texts))
  const ids = await t.page.evaluate(() => window.__book.pages.map((p) => p.scene.elements.filter((e) => !e.isDeleted).length))
  check(t.name('and every page keeps its ink'), ids.every((n) => n === 17), JSON.stringify(ids))
}

/** Pages of different paper. */
async function mixed(t) {
  const { size } = t
  const pages = { papers: [{}, { paper: 'A5', landscape: true }, {}, { paper: 'B5' }] }
  await t.open(4, { ...pages, blank: 3 }) // a blank last page cannot be pulled into a new one
  await t.clear()
  let gaps = []
  for (const i of [1, 2, 3, 2, 1, 0]) {
    await t.to(i, 90)
    const held = await t.now()
    await t.rest()
    const s = await t.now()
    const [own, was] = [s.pages[s.own], held.pages[s.own]]
    check(t.name(`page ${i + 1} stays put when its canvas takes over`), Math.abs(own.y - was.y) < 1.6 && Math.abs(own.x - was.x) < 1.6 && Math.abs(own.w - was.w) < 1.6, JSON.stringify([s.own, own, was, held.own, t.covers && await t.covers()]))
    const zoom = own.w / [794, 794, 794, 665][s.own]
    for (const [n, r] of Object.entries(s.pages)) {
      const next = s.pages[Number(n) + 1]
      if (next) gaps.push((next.y - r.y - r.h) / zoom)
      if (Math.abs(r.x + r.w / 2 - own.x - own.w / 2) > 1.5) gaps.push(-1)
    }
    if (own.w < size.width - 40 && Math.abs(own.x + own.w / 2 - size.width / 2) > 40) gaps.push(-2)
  }
  check(t.name('pages share one axis and one gap'), gaps.length && gaps.every((g) => Math.abs(g - GAP) < 2), JSON.stringify([...new Set(gaps.map((g) => Math.round(g)))]))
}

/** Pulling past the last page. */
async function add(t) {
  const { page, size } = t
  if (t.touch) {
    await t.open(2, { at: 1 })
    const foot = async () => { for (let i = 0; i < 40; i++) { const s = await t.now(); if (s.pages[1].y + s.pages[1].h < size.height) return; await t.by(-60) } }
    await foot()
    await t.rest()
    const y = (await t.now()).pages[1].y
    for (let i = 0; i < 3; i++) { await t.by(-70); await t.rest() }
    const still = await t.now()
    check(t.name('short pulls only bounce'), still.count === 2 && Math.abs(still.pages[1].y - y) < 80, JSON.stringify([still.count, y, still.pages[1].y]))
    const lift = await t.finger([[[size.width / 2, size.height * 0.8], [size.width / 2, size.height * 0.25]]], 14, 12)
    await page.waitForTimeout(120)
    const hint = await page.locator('[data-strip-pull]').first().textContent().catch(() => null)
    const before = (await t.now()).count
    await lift()
    await t.rest()
    const s = await t.now()
    check(t.name('a long pull says so and adds a page on release'), before === 2 && hint === 'Release to add a page' && s.count === 3 && s.own === 2, JSON.stringify([before, hint, s.count, s.own]))
    check(t.name('and shows its top'), s.pages[2]?.y >= 0 && s.pages[2]?.y < size.height * 0.4, String(s.pages[2]?.y))
    for (let i = 0; i < 3; i++) { await (await t.finger([[[size.width / 2, size.height * 0.9], [size.width / 2, size.height * 0.15]]], 14, 10))(); await t.rest() }
    check(t.name('a blank last page grows no other'), (await t.now()).count === 3, String((await t.now()).count))
    await page.evaluate(() => { window.__motion = true })
    await t.open(2)
    for (let i = 0; i < 4; i++) await (await t.finger([[[size.width / 2, size.height * 0.8], [size.width / 2, size.height * 0.45]]], 4, 8))()
    await t.rest()
    check(t.name('a throw stops at the end'), (await t.now()).count === 2, String((await t.now()).count))
  } else {
    await t.open(2)
    for (let i = 0; i < 8; i++) await t.by(-800)
    await t.rest()
    const s = await t.now()
    check(t.name('the wheel adds nothing'), s.count === 2 && s.own === 1, JSON.stringify([s.count, s.own]))
    await page.locator('[data-page=add]').last().click()
    await t.rest()
    const a = await t.now()
    check(t.name('the pill adds a page and goes there'), a.count === 3 && a.own === 2, JSON.stringify([a.count, a.own]))
  }
}

/** Two fingers, then one. */
async function pinch(t) {
  const { page, size } = t
  await t.open(3)
  const zoom = (await t.now()).pages[0].w
  if (t.touch) {
    const [x, y] = [size.width / 2, size.height / 2]
    await (await t.finger([[[x, y - 50], [x, y - 130]], [[x, y + 50], [x, y + 130]]], 14, 14))()
  } else {
    await page.mouse.move(size.width / 2, size.height / 2)
    await page.keyboard.down('Control')
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(30) }
    await page.keyboard.up('Control')
  }
  await t.rest()
  const big = await t.now()
  check(t.name('the page grows'), big.pages[0].w > zoom * 1.4, `${zoom} → ${big.pages[0].w}`)
  await t.clear()
  await t.to(1, size.height * 0.5)
  await page.waitForTimeout(40)
  const s = await t.now()
  const k = s.pages[0].w / A4.w
  check(t.name('pictures and gaps grow with it'), Math.abs(s.pages[1].w - s.pages[0].w) < 1 && Math.abs(s.pages[1].y - s.pages[0].y - s.pages[0].h - GAP * k) < 1.5, JSON.stringify(s.pages))
  await t.rest()
  if (s.pages[0].w > size.width) {
    for (let i = 0; i < 8; i++) await t.by(0, { dx: 300 })
    await t.rest()
    const left = Object.values((await t.now()).pages)[0].x
    for (let i = 0; i < 8; i++) await t.by(0, { dx: -300 })
    await t.rest()
    const right = Object.values((await t.now()).pages)[0]
    check(t.name('both sides of the page can be reached'), left >= 0 && left < 60 && right.x + right.w <= size.width + 1 && right.x + right.w > size.width - 60, JSON.stringify([left, right.x + right.w, size.width]))
  }
  const bad = steady(await t.frames())
  check(t.name('ink and page never part'), !bad.length, JSON.stringify(bad.slice(0, 3)))
}

/** The reader switches between turning and scrolling with the page open. */
async function toggle(t) {
  const { page } = t
  await t.open(3, { at: 1, strip: false })
  await t.clear()
  const before = await t.now()
  const set = (on) => page.evaluate((on) => { window.__book.options.strip = on; window.__book.tick() }, on)
  await set(true)
  await t.rest()
  const on = await t.now()
  check(t.name('scrolling starts on the same page, in place'), on.own === 1 && Math.abs(on.pages[1].y - before.pages[1].y) < 1.6 && Math.abs(on.pages[1].x - before.pages[1].x) < 1.6, JSON.stringify([before.pages[1], on.pages[1]]))
  await t.to(1, on.pages[1].y - 80)
  await t.rest()
  const moved = await t.now()
  check(t.name('and scrolls at once'), Math.abs(moved.pages[1].y - on.pages[1].y + 80) < 3, `${on.pages[1].y} → ${moved.pages[1].y}`)
  await set(false)
  await t.rest()
  const off = await t.now()
  check(t.name('turning comes back on the same page'), off.own === 1 && Object.keys(off.pages).length === 1 && !off.goes.length, JSON.stringify([off.own, Object.keys(off.pages), off.goes]))
  await page.locator('[data-page=next]').last().click()
  await t.done()
  check(t.name('and turns'), (await t.at()) === '3/3', await t.at())
  const frames = await t.frames()
  check(t.name('ink and page never part'), !steady(frames).length, JSON.stringify(steady(frames).slice(0, 2)))
}

/** Scrolling away from an open text box. */
async function typing(t) {
  const { page, size } = t
  await t.open(3)
  const box = (await t.now()).pages[0]
  await t.tool('Text')
  await page.mouse.click(box.x + box.w * 0.3, Math.max(120, size.height * 0.6))
  await page.waitForTimeout(200)
  await page.keyboard.type('hello')
  const open = await page.locator('textarea.excalidraw-wysiwyg').count()
  await t.by(-160)
  await t.rest()
  const s = await t.now()
  const w = await t.written()
  check(t.name('the words stay on their page'), open === 1 && w[0].some((e) => e.text === 'hello') && !w[1].length && !w[2].length && !(await page.locator('textarea.excalidraw-wysiwyg').count()), JSON.stringify([open, w]))
  // A finger with the text tool writes, it does not scroll
  if (!t.touch) check(t.name('and the page scrolls'), box.y - s.pages[0].y > 60, `${box.y} → ${s.pages[0].y}`)
}

/** Keys and the pill. */
async function keys(t) {
  const { page } = t
  await t.open(6)
  await t.tool('Hand') // the keys belong to the board that has the focus
  await t.clear()
  await page.keyboard.press('ArrowRight')
  await t.rest()
  check(t.name('left and right do not turn'), (await t.now()).own === 0)
  await page.keyboard.press('PageDown')
  await t.rest()
  const a = await t.now()
  check(t.name('Page Down goes to the next page, at its top'), a.own === 1 && a.pages[1].y >= 0 && a.pages[1].y < 140, JSON.stringify([a.own, a.pages[1]?.y]))
  await page.locator('[data-page=next]').last().click()
  await t.rest()
  const b = await t.now()
  check(t.name('so does the pill'), b.own === 2 && Math.abs(b.pages[2].y - a.pages[1].y) < 2, JSON.stringify([b.own, b.pages[2]?.y]))
  await page.locator('[data-page=prev]').last().click()
  await t.rest()
  check(t.name('and back'), (await t.now()).own === 1)
  const bad = steady(await t.frames())
  check(t.name('ink and page never part'), !bad.length, JSON.stringify(bad.slice(0, 3)))
}

/** The turning checks of zoom writing, with the pages in a strip. */
const zoomStrip = (t) => {
  const open = async (n, opts) => {
    await t.h.mountBook(Array.from({ length: n }, (_, k) => scene(k === opts?.blank ? [] : strokes(k))), { strip: true, ...opts })
    await t.page.locator('.amx-grid').first().waitFor()
    await t.page.waitForTimeout(350)
  }
  return zoom({ ...t, open })
}

async function main() {
  for (const groups of [[camera, turn, follow], [refuse, pen, grab, reading], [mixed, add, pinch], [ink, weave, leave], [remote, renumber, history, hands], [toggle, typing, keys, zoomStrip]]) {
    await Promise.all(groups.flatMap((run) => ['phone', 'tablet', 'desktop'].map((kind) => strip(run.name, kind, run))))
  }
}

report(main)
