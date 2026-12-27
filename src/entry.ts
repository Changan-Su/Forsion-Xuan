import './prepare'
import { engineReady } from '@xuan/host'
import { createAgentCore } from './agent'

export async function open() {
  await engineReady()
  const [canvas, surface, image] = await Promise.all([import('./ExcalidrawCanvas'), import('./boardSurface'), import('./pageImage')])
  return {
    Canvas: canvas.default,
    mountPluginBoard: surface.mountPluginBoard,
    pluginBoardToSvg: surface.pluginBoardToSvg,
    /** Tangu whiteboard tools (board_edit / board_look); the host feature-detects `agent?.version === 1`. */
    agent: createAgentCore(),
    /** Notebook pages: Canvas takes `book`, and `image` pictures one page. The host feature-detects `pages?.version === 1`,
     *  and `pages?.vertical === 1` before it passes `book.strip`: scrolling up and down, writing on a page that has no canvas
     *  yet, and canvases that sleep. */
    pages: { version: 1 as const, vertical: 1 as const, image: image.pageImage },
  }
}
