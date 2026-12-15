const assert = require('node:assert/strict')
const path = require('node:path')
const { openAgentPage } = require('./agent-page.cjs')

async function main() {
  const assetsDir = process.argv[2] ? path.resolve(process.argv[2]) : undefined
  const harness = await openAgentPage({ assetsDir, phone: true })
  const { page } = harness
  const penBox = page.getByTestId('board-penbox')
  const fingerPan = page.getByTestId('board-fingerpan')
  const tools = page.locator('.amx-toolbar[data-phone]')
  const preference = () => page.evaluate(() => localStorage.getItem('amx.phonePen'))

  async function openBoard() {
    await page.addStyleTag({ content: '#canvas{width:100vw;height:100vh}' })
    await harness.mountCanvas({ elements: [], appState: {}, files: {} })
    await page.locator('.amx-boardhost[data-phone]').waitFor()
  }

  try {
    await page.evaluate(() => localStorage.setItem('amx.phonePen', 'on'))
    await openBoard()
    await fingerPan.waitFor({ timeout: 5000 })
    assert.equal(await penBox.isVisible(), true, 'the saved on preference restores the pen box')
    assert.equal(await tools.isVisible(), false)

    await fingerPan.click()
    await page.waitForFunction(() => localStorage.getItem('amx.phonePen') === 'off')
    await tools.waitFor()
    assert.equal(await penBox.isVisible(), false)

    await page.reload()
    await page.evaluate(() => window.__xuanReady)
    await openBoard()
    await tools.waitFor()
    assert.equal(await preference(), 'off', 'reopening preserves the saved off preference')
    assert.equal(await penBox.isVisible(), false)
    assert.equal(await fingerPan.isVisible(), false)
    console.log('Saved phone pen mode restores on open, and turning it off persists across reload.')
  } finally {
    await harness.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})