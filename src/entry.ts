import './prepare'
import { engineReady } from '@xuan/host'
import { createAgentCore } from './agent'

export async function open() {
  await engineReady()
  const [canvas, surface] = await Promise.all([import('./ExcalidrawCanvas'), import('./boardSurface')])
  return {
    Canvas: canvas.default,
    mountPluginBoard: surface.mountPluginBoard,
    pluginBoardToSvg: surface.pluginBoardToSvg,
    /** Tangu whiteboard tools (board_edit / board_look); the host feature-detects `agent?.version === 1`. */
    agent: createAgentCore(),
  }
}
