const { openAgentPage } = require('./agent-page.cjs')
const assert = require('node:assert/strict')
;(async () => {
  const h = await openAgentPage()
  const p = h.page
  p.setDefaultTimeout(3000)
  p.on('pageerror', (e) => console.error(e))
  const click = async (q) => {
    await p.locator(q).first().click()
    await p.waitForTimeout(160)
  }
  const tool = (id) => click('[data-tool=' + id + ']')
  const state = () => p.evaluate(() => window.__tools)
  const active = () => p.locator('.ink-strip .ink-swatch[aria-pressed=true]').getAttribute('title')
  const draw = async (y) => {
    await p.mouse.move(220, y)
    await p.mouse.down()
    await p.mouse.move(410, y + 10, { steps: 10 })
    await p.mouse.up()
    await p.waitForTimeout(150)
  }
  const shot = (name) => p.screenshot({ path: '/tmp/xuan-' + name + '.png', clip: { x: 0, y: 0, width: 1200, height: 630 } })
  const scene = { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }
  try {
    await h.mountCanvas(scene)
    await tool('freedraw')
    await click('.ink-strip [title="#1971c2"]')
    await tool('freedraw')
    await shot('pen')
    await draw(540)
    await tool('highlighter')
    await tool('highlighter')
    await shot('high')
    await click('.ink-menu .ink-row:nth-of-type(2) button:last-child')
    await draw(590)
    await tool('freedraw')
    assert.equal(await active(), '#1971c2')
    const strokes = (await h.canvasScene()).elements.filter((e) => !e.isDeleted)
    assert.deepEqual(
      strokes.sort((a, b) => a.y - b.y).map((e) => e.strokeColor.toLowerCase()),
      ['#1971c2', '#ffd43b'],
    )
    await click('.ink-strip button:nth-child(6)')
    await p.fill('.ink-menu input[aria-label=HEX]', '#18786A')
    await click('.ink-menu .ink-row:has(input) button')
    await click('.ink-strip button:nth-child(5)')
    assert.equal(await active(), '#18786a')
    await tool('highlighter')
    assert.equal(await active(), '#ffd43b')
    await click('.ink-strip button:nth-child(6)')
    await shot('pool')
    await p.waitForSelector('.ink-menu [title="#18786a"]')
    await p.keyboard.press('Escape')
    const saved = await state()
    await h.mountCanvas(await h.canvasScene(), { tools: saved })
    await p.waitForTimeout(450)
    await tool('freedraw')
    assert.equal(await active(), '#18786a')
    const reopened = (await h.canvasScene()).elements.filter((e) => !e.isDeleted)
    assert.deepEqual(
      reopened.sort((a, b) => a.y - b.y).map((e) => [e.id, e.strokeColor]),
      strokes.map((e) => [e.id, e.strokeColor]),
    )
    await tool('shape')
    await click('.ink-strip button:first-child')
    await click('.ink-menu [title="#18786a"]')
    await click('.ink-menu button:has(.ink-dot):not(.ink-swatch)')
    await tool('line')
    await tool('shape')
    assert.equal((await state()).currentItemStrokeColor, '#18786a')
    await tool('highlighter')
    assert.equal(await active(), '#ffd43b')
    assert.equal((await state()).roundCap, true)
    await tool('freedraw')
    await p.evaluate(() => localStorage.setItem('amx.inkPalette.v1', 'bad data'))
    await click('.ink-strip button:nth-child(6)')
    await click('.ink-menu .ink-row:has(input) button')
    assert.equal(await p.evaluate(() => localStorage.getItem('amx.inkPalette.v1')), 'bad data')
    await p.keyboard.press('Escape')
    const legacy = {
      tool: 'rectangle',
      pen: 'highlighter',
      parkedPen: { currentItemStrokeColor: '#f898b6', currentItemStrokeWidthKey: 'bold' },
      roundCap: true,
    }
    await h.mountCanvas(scene, { tools: legacy })
    await p.waitForTimeout(250)
    await tool('highlighter')
    assert.equal(await active(), '#f898b6')
    assert.equal((await state()).currentItemStrokeWidthKey, 'bold')
    assert.equal((await state()).roundCap, true)
    const damaged = { color: '#ffa96e', width: 999, round: true }
    await h.mountCanvas(scene, { tools: { tool: 'selection', ink_highlight: damaged } })
    await p.waitForTimeout(250)
    await tool('highlighter')
    assert.deepEqual((await state()).ink_highlight, damaged)
    assert.equal(await active(), '#ffa96e')
    assert.equal((await state()).roundCap, true)
    const mobile = await openAgentPage({ phone: true })
    try {
      const page = mobile.page
      page.setDefaultTimeout(3000)
      await page.evaluate(() => {
        document.querySelector('#canvas').style.cssText = 'width:390px;height:844px'
      })
      await mobile.mountCanvas(scene)
      await page.locator('.amx-toolbar[data-phone] [data-tool=freedraw]').tap()
      await page.locator('.ink-strip [title="#1971c2"]').tap()
      await page.locator('.amx-toolbar [data-tool=freedraw]').tap()
      await page.waitForSelector('.ink-menu')
      await page.screenshot({ path: '/tmp/xuan-mobile.png' })
      const rect = await page.locator('.ink-strip').boundingBox()
      assert(rect.y > 400 && rect.x >= 0 && rect.x + rect.width <= 390)
    } finally {
      await mobile.close()
    }
    console.log('PASS')
  } finally {
    await h.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
