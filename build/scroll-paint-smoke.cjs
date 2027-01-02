/** Moving the board on a real canvas: a frame that only scrolled draws the strokes at the edge that came into view, not
 *  all of them, and what it leaves on the canvas is what a full drawing would have left. Screens of 1, 2 and 2.625 device
 *  pixels; endless board, endless board with a grid, paper. Usage: node build/scroll-paint-smoke.cjs [assets dir] */
const assert = require('node:assert/strict')
const path = require('node:path')
const { openAgentPage } = require('./agent-page.cjs')

const stroke = (id, x, y) => ({ id, type: 'freedraw', x, y, width: 60, height: 12, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
  roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  points: Array.from({ length: 13 }, (_, i) => [i * 5, i % 2 ? 12 : 0]), pressures: [], simulatePressure: true })
const strokes = Array.from({ length: 240 }, (_, i) => stroke(`s${i}`, 20 + (i % 8) * 90, 20 + Math.floor(i / 8) * 50))
const scene = (appState) => ({ type: 'excalidraw', version: 2, elements: strokes, appState, files: {} })
const size = { width: 800, height: 700 }

async function on(scale) {
  const h = await openAgentPage({ assetsDir: process.argv[2] && path.resolve(process.argv[2]), touch: size, scale })
  const { page } = h
  try {
    await page.addStyleTag({ content: '#canvas{width:100vw;height:100vh}' })
    await page.evaluate(() => {
      const hooks = globalThis.__forsionScrollPaint
      const own = hooks.paintStatic
      window.__drawn = []
      hooks.paintStatic = (args, draw) => {
        let n = 0
        const done = own(args, (a) => { n += a.visibleElements.length; draw(a) })
        window.__grid = !!args.renderConfig.renderGrid
        window.__drawn.push([n, args.visibleElements.length])
        window.__again = () => { const before = take(args.canvas); args.canvas.dispatchEvent(new Event('contextlost')); own(args, draw); return [before, take(args.canvas)] }
        return done
      }
      const take = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    })
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    for (const [name, appState, settings] of [['endless', {}, {}], ['endless with a grid', { gridModeEnabled: true, gridSize: 20, gridStep: 5 }, { grid: true }], ['paper', {}, { paper: 'A4' }]]) {
      await h.mountCanvas(scene(appState), { viewport: { x: 0, y: 0, z: 1 }, settings })
      await page.locator('canvas.excalidraw__canvas.static').first().waitFor()
      await page.waitForTimeout(400)
      await page.locator('.amx-toolbar [data-tool=hand]').first().click()
      await page.evaluate(() => { window.__drawn = [] })
      for (const [dx, dy] of [[0, -7.3], [-3.7, 5.1], [2.9, -9.4]]) {
        await touch('touchStart', [{ x: 400, y: 400, id: 1 }])
        for (let i = 1; i <= 20; i++) { await touch('touchMove', [{ x: 400 + dx * i, y: 400 + dy * i, id: 1 }]); await page.waitForTimeout(12) }
        await touch('touchEnd', [])
        await page.waitForTimeout(700)
      }
      const r = await page.evaluate(() => {
        const [a, b] = window.__again()
        let [off, most] = [0, 0]
        for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > 24) off++; if (d > most) most = d }
        let ink = 0
        for (let i = 3; i < b.length; i += 4) if (b[i]) ink++
        return { off, most, ink, frames: window.__drawn.length, drawn: window.__drawn.reduce((n, f) => n + f[0], 0), all: window.__drawn.reduce((n, f) => n + f[1], 0) }
      })
      console.log(`x${scale} ${name}`, JSON.stringify(r))
      assert.equal(await page.evaluate(() => window.__grid), name.includes('grid'), 'the engine draws the grid')
      assert.ok(r.frames > 30 && r.ink > 1000, 'it moved and there is ink')
      assert.ok(r.drawn < r.all * 0.5, `only the edge is drawn: ${r.drawn} of ${r.all} strokes`)
      assert.ok(r.off < r.ink * 0.001, `same picture as a full drawing: ${r.off} values differ, by up to ${r.most}`)
    }
    assert.deepEqual(h.errors, [])
  } finally {
    await h.close()
  }
}

Promise.all([1, 2, 2.625].map(on)).then(() => console.log('Scroll painting: ok'), (e) => { console.error(e); process.exit(1) })
