const assert = require('node:assert/strict')
const { openAgentPage } = require('./agent-page.cjs')

async function checkSelection(elementY, shouldMove) {
  const board = await openAgentPage({ phone: true })
  try {
    const { page } = board
    await page.addStyleTag({ content: '#canvas { width: 100vw; height: 100vh; }' })
    const rectangle = {
      id: 'target', type: 'rectangle', x: 135, y: elementY, index: 'a0', width: 150, height: 100,
      angle: 0, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', fillStyle: 'solid',
      strokeWidth: 2, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [],
      frameId: null, roundness: null, seed: 7, version: 1, versionNonce: 7,
      isDeleted: false, boundElements: null, updated: 1, locked: false,
    }
    await board.mountCanvas({ elements: [rectangle], appState: {}, files: {} }, {
      tools: { tool: 'selection' }, viewport: { x: 0, y: 0, z: 1 },
    })
    const canvas = await page.locator('canvas.interactive').boundingBox()
    const drawer = page.getByTestId('board-phone-drawer')
    const measureDrawer = async () => {
      await drawer.waitFor()
      await drawer.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      return drawer.boundingBox()
    }
    const pick = camera => page.touchscreen.tap(
      canvas.x + (camera.x + rectangle.x + rectangle.width / 2) * camera.z,
      canvas.y + (camera.y + rectangle.y + rectangle.height / 2) * camera.z,
    )

    const before = await board.canvasCamera()
    await pick(before)
    const panel = await measureDrawer()
    const after = await board.canvasCamera()
    if (shouldMove) {
      const shapeBottom = canvas.y + (after.y + rectangle.y + rectangle.height) * after.z
      assert.ok(after.y < before.y, 'the drawer reveals the lower selection')
      assert.ok(Math.abs(panel.y - shapeBottom - 24) < 1, 'the drawer leaves 24 px of clearance')
      await drawer.locator('.amx-sheet-grip').tap()
      await drawer.waitFor({ state: 'detached' })
      await pick(after)
      await measureDrawer()
      assert.deepEqual(await board.canvasCamera(), after, 'reopening the selection does not move it again')
    } else {
      assert.deepEqual(after, before, 'the drawer leaves the higher selection in place')
    }
  } finally {
    await board.close()
  }
}

async function main() {
  await checkSelection(645, true)
  await checkSelection(320, false)
  console.log('Phone selection drawer smoke passed')
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
