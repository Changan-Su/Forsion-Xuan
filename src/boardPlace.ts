import { flushSync } from 'react-dom'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

/** The engine turns a touch into a place on the board with the board's own position on the page, and it reads that
 *  position when the board's size changes. A board that moves at the same size keeps the old one: the phone's page
 *  slides in by a transform, a drawer pushes it aside, a rotation settles. Every touch and every stroke then lands
 *  that far away, until the size changes again. Nothing announces such a move, so the position is checked here, ahead
 *  of the engine, on the events it converts. A press comes before the double tap, the double click and the context
 *  menu that follow from it.
 *
 *  `flushSync`: the engine reads its state while it handles this very event. */
export function keepBoardPlace(host: HTMLElement, api: ExcalidrawImperativeAPI): () => void {
  const check = (): void => {
    const box = host.querySelector('.excalidraw')?.getBoundingClientRect()
    if (!box?.width) return
    const { offsetLeft, offsetTop } = api.getAppState()
    if (box.left !== offsetLeft || box.top !== offsetTop) flushSync(() => api.refresh())
  }
  const converted = ['pointerdown', 'pointermove', 'wheel', 'drop'] as const
  for (const type of converted) host.addEventListener(type, check, { capture: true, passive: true })
  return () => { for (const type of converted) host.removeEventListener(type, check, { capture: true }) }
}
