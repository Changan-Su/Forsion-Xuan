/** 主指针此刻按没按着(window 捕获阶段记账)。
 *  引擎的 appState.cursorButton 在右键菜单之后会卡在 'down':右键按下引擎记了 down,抬起落在菜单上,引擎收不到 ——
 *  直到下一次在画布上按下抬起。只信它的话,用过右键菜单(比如「添加到素材库」)浮条和「+」就一直不出。
 *  所以「按着」= 引擎说按着 **且** 真的有主指针按着(见 selection.busy 的 held 参数)。 */
let held = false
const subs = new Set<() => void>()
let installed = false

const set = (v: boolean): void => {
  if (held === v) return
  held = v
  for (const f of subs) f()
}
const down = (e: PointerEvent): void => {
  if (e.isPrimary) set(true)
}
const up = (e: PointerEvent): void => {
  if (e.isPrimary) set(false)
}

export const pointerHeld = (): boolean => held

export function subscribePointerHeld(f: () => void): () => void {
  if (!installed && typeof window !== 'undefined') {
    installed = true
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', () => set(false))
  }
  subs.add(f)
  return () => subs.delete(f)
}
