import './prepare'
import { engineReady } from '@xuan/host'

export async function open() {
  await engineReady()
  const [canvas, surface] = await Promise.all([import('./ExcalidrawCanvas'), import('./boardSurface')])
  return { Canvas: canvas.default, mountPluginBoard: surface.mountPluginBoard, pluginBoardToSvg: surface.pluginBoardToSvg }
}
