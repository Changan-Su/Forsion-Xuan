// Measure a stroke while it extends the edge of an empty drawing. Run after npm run build.
const assert = require('node:assert/strict')
const { openAgentPage } = require('./agent-page.cjs')

async function main() {
  const h = await openAgentPage()
  const { page } = h
  try {
    const cdp = await page.context().newCDPSession(page)
    await page.evaluate(() => {
      window.clears = window.watches = 0
      window.ResizeObserver = class extends ResizeObserver {
        observe(el, options) {
          if (el.matches('.amx-boardhost')) window.watches++
          super.observe(el, options)
        }
      }
      const clear = CanvasRenderingContext2D.prototype.clearRect
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.className === 'excalidraw__canvas') window.clears++
        return clear.apply(this, args)
      }
      window.addEventListener('pointerdown', e => { if (e.pointerType === 'pen') window.pen = e.pointerId }, true)
    })
    const contact = (down, x) => cdp.send('Input.dispatchMouseEvent', {
      type: down ? 'mousePressed' : 'mouseReleased', x, y: 350, pointerType: 'pen',
      button: 'left', buttons: down ? 1 : 0, force: down ? 0.65 : 0, clickCount: 1,
    })
    const rows = []
    for (const paper of [null, 'A4']) {
      await h.mountCanvas({ elements: [], appState: {}, files: {} }, { paper })
      await h.canvasCamera()
      await page.locator('.amx-toolbar [data-tool="freedraw"]').click()
      await page.locator('.amx-toolbar [data-tool="freedraw"][data-on]').waitFor()
      await contact(true, 400)
      const count = 72
      const stats = await page.evaluate(async count => {
        const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())))
        const canvas = document.querySelector('canvas.interactive')
        await frame()
        let last = await frame()
        window.clears = window.watches = 0
        const matte = document.querySelector('.amx-matte')
        const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth').get
        let reads = 0
        Object.defineProperty(matte, 'offsetWidth', { configurable: true, get() { reads++; return width.call(this) } })
        const frames = [], paints = []
        for (let i = 1; i <= count; i++) {
          const before = window.clears
          const samples = [1, 2, 3, 4].map(j => new PointerEvent('pointermove', {
            clientX: 400 + (i - 1) * 4 + j, clientY: 350 + 15 * Math.sin(i / 5),
            pointerId: window.pen, pointerType: 'pen', buttons: 1, isPrimary: true, pressure: 0.25 + j / 8, bubbles: true,
          }))
          const move = samples.at(-1)
          Object.defineProperty(move, 'getCoalescedEvents', { value: () => samples })
          canvas.dispatchEvent(move)
          const now = await frame()
          paints.push(window.clears - before)
          frames.push(now - last)
          last = now
        }
        frames.sort((a, b) => a - b)
        delete matte.offsetWidth
        return { watches, clears, reads, minPaints: Math.min(...paints), maxPaints: Math.max(...paints),
          p95: +frames[Math.ceil(count * 0.95) - 1].toFixed(2) }
      }, count)
      await contact(false, 400 + count * 4)
      await page.waitForFunction(() => window.__readScene && JSON.parse(window.__readScene()).elements.some(e => e.type === 'freedraw'))
      const strokes = (await h.canvasScene()).elements.filter(e => e.type === 'freedraw' && !e.isDeleted)
      assert.equal(strokes.length, 1)
      const points = strokes[0].points.length
      console.log({ paper, ...stats, points })
      assert.equal(points, count * 4 + 2)
      assert.equal(strokes[0].pressures.length, points)
      for (let i = 1; i < points - 1; i++) {
        assert.ok(strokes[0].points[i][0] > strokes[0].points[i - 1][0], 'coalesced samples must stay in order')
        assert.equal(strokes[0].pressures[i], 0.25 + ((i - 1) % 4 + 1) / 8)
      }
      rows.push(stats)
    }
    assert.deepEqual(h.errors, [])
    for (const row of rows) {
      assert.equal(row.minPaints, 1, 'no movement should miss a live paint')
      assert.equal(row.maxPaints, 1, 'no movement should paint the live stroke twice')
      assert.ok(row.reads <= 2, 'the paper mask should stay put during a stroke')
      assert.ok(row.watches <= 2, 'writing inside a page must not keep reinstalling the board resize observer')
    }
  } finally { await h.close() }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
