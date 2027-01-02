/** The stylus buttons and the grid density on a real canvas: an Android page, pen pointer events, and the events the
 *  Android shell sends. Usage: node build/pen-button-smoke.cjs [assets dir]   SHOT=dir saves pictures. */
const assert = require('node:assert/strict')
const path = require('node:path')
const { openAgentPage } = require('./agent-page.cjs')

const stroke = (id, y) => ({ id, type: 'freedraw', x: 60, y, width: 200, height: 2, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
  roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  points: Array.from({ length: 21 }, (_, i) => [i * 10, i % 2]), pressures: [], simulatePressure: true })

async function main() {
  const h = await openAgentPage({ assetsDir: process.argv[2] && path.resolve(process.argv[2]), phone: true })
  const { page } = h
  const shot = (name) => process.env.SHOT && page.screenshot({ path: path.join(process.env.SHOT, `${name}.png`) })
  const wait = (ms = 120) => page.waitForTimeout(ms)
  const native = async (id, down) => { await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('forsion:penbutton', { detail })), { id, down }); await wait(60) }
  const tool = () => page.evaluate(() => { const on = document.querySelector('[data-testid=board-penbox] [data-pen-tool][aria-pressed=true]') ?? document.querySelector('.amx-toolbar[data-phone] [data-tool][aria-pressed=true]'); return on?.dataset.penTool ?? on?.dataset.tool })
  /** A pen stroke through the browser's own input pipeline. `barrel` = the button is held: it arrives as a right press. */
  const cdp = await page.context().newCDPSession(page)
  const pen = async (points, barrel = false) => {
    const button = barrel ? 'right' : 'left'
    const buttons = barrel ? 2 : 1
    const fire = (type, [x, y], more) => cdp.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', force: 0.5, ...more })
    await fire('mousePressed', points[0], { button, buttons, clickCount: 1 })
    for (const p of points.slice(1)) { await fire('mouseMoved', p, { button, buttons }); await wait(10) }
    await fire('mouseReleased', points.at(-1), { button, buttons: 0, clickCount: 1 })
    await wait()
  }
  const alive = async () => (await h.canvasScene()).elements.filter((e) => !e.isDeleted).map((e) => e.id)
  const open = async (opts) => {
    await page.addStyleTag({ content: '#canvas{width:100vw;height:100vh}' })
    await h.mountCanvas({ type: 'excalidraw', version: 2, elements: [stroke('a', 200), stroke('b', 300), stroke('c', 400)], appState: {}, files: {} }, { viewport: { x: 0, y: 0, z: 1 }, ...opts })
    await page.locator('.amx-boardhost[data-phone]').waitFor()
    await wait(300)
  }
  const line = (y) => Array.from({ length: 12 }, (_, i) => [120 + i, y - 30 + i * 5])
  try {
    await page.evaluate(() => { window.__want = []; window.addEventListener('forsion:penbutton-want', (e) => window.__want.push(e.detail.on)) })
    await open()
    assert.deepEqual(await page.evaluate(() => window.__want), [true], 'an open board asks for the presses')
    await page.locator('[data-tool=freedraw]').click()
    await pen([[150, 600], [180, 610], [220, 605]])
    assert.equal(await tool(), 'freedraw')
    const drawn = (await alive()).filter((id) => !['a', 'b', 'c'].includes(id))
    assert.equal(drawn.length, 1, 'the pen draws')

    // The button held while the tip is down, as a browser without the shell reports it.
    await pen(line(200), true)
    assert.ok(!(await alive()).includes('a'), 'held: the stroke erases')
    assert.equal(await tool(), 'freedraw', 'released: the pen is back')

    // The shell's presses.
    await native('primary', true); await native('primary', false)
    assert.equal(await tool(), 'eraser', 'a tap keeps the eraser')
    await shot('eraser')
    await pen(line(300))
    assert.ok(!(await alive()).includes('b'))
    await native('primary', true); await native('primary', false)
    assert.equal(await tool(), 'freedraw', 'the next tap returns')
    await native('primary', true)
    await pen(line(400), true)
    await native('primary', false)
    assert.ok(!(await alive()).includes('c'))
    assert.equal(await tool(), 'freedraw')
    assert.equal((await alive()).length, 1, 'no stray stroke was left by a held press')
    await native('secondary', true); await native('secondary', false)
    await wait(200)
    assert.ok((await alive()).includes('c'), 'the second button undoes')

    // Density: endless board, then paper.
    await page.evaluate(() => localStorage.getItem('amx.penButtonSeen') === '1' || Promise.reject(new Error('the press was not noted')))
    await page.locator('.main-menu-trigger, [data-testid=main-menu-trigger]').first().click()
    const density = page.locator('[data-grid-density]')
    await density.scrollIntoViewIfNeeded()
    await shot('menu')
    const before = Number(await density.getAttribute('data-grid-density'))
    await density.getByRole('button').last().click()
    await wait(300)
    const grid = async () => { const s = (await h.canvasScene()).appState; return [s.gridModeEnabled, s.gridSize] }
    const after = Number(await density.getAttribute('data-grid-density'))
    assert.ok(after < before, `${before} → ${after}`)
    assert.deepEqual(await grid(), [true, after], 'a denser grid, and it shows')
    await density.locator('input[type=range]').fill('0')
    await wait(300)
    assert.deepEqual(await grid(), [true, 96])
    await page.locator('[data-pen-button=primary] button').nth(2).click()
    assert.equal(await page.evaluate(() => localStorage.getItem('amx.penButtons')), '{"primary":"hand"}', 'only the button that was set is stored')
    await page.keyboard.press('Escape')
    await native('primary', true)
    assert.equal(await page.evaluate(() => document.querySelector('.amx-boardhost').hasAttribute('data-draws')), false, 'the new choice applies at once')
    await wait(500); await native('primary', false)
    assert.equal(await tool(), 'freedraw')

    await open({ paper: 'A4', settings: { gridH: 32, gridV: 0 } })
    await page.locator('.main-menu-trigger, [data-testid=main-menu-trigger]').first().click()
    await density.scrollIntoViewIfNeeded()
    assert.equal(await density.getAttribute('data-grid-density'), '32')
    await density.getByRole('button').last().click()
    await wait(300)
    assert.equal(await density.getAttribute('data-grid-density'), '28', 'ruled paper gets closer lines')
    await shot('paper')
    assert.deepEqual(h.errors, [])
    console.log('Pen buttons and grid density: ok')
  } finally {
    await h.close()
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
