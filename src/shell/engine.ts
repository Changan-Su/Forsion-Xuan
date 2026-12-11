/** 外壳补丁(build/engine.cjs 的 SHELL_PATCHES)在 api 上挂的句柄,和右栏属性容器的登记表。
 *  老引擎副本没有这个句柄:`shellEngine(api)` 返回 null,外壳里依赖它的部件(浮条 / 「+」/ 右栏属性 / 素材库)不出。 */
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { CaptureUpdateAction } from '../forkRuntime'

/** 流程图按键事件:引擎的 resolveKeyboardEventToOperation 先看 `type`,再看方向键与 ⌘ / Ctrl。 */
export type FlowKey = {
  type: 'keydown' | 'keyup'
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  preventDefault(): void
}

export type LibraryItem = { id: string; status?: string; elements: readonly { id: string; type: string; isDeleted?: boolean }[]; created?: number; name?: string }

export interface ShellEngine {
  /** App 实例。LayerUI 拿到的 app 就是它,右栏容器按它登记。 */
  key: object
  /** 按名字执行引擎动作(来源 "ui":查看模式下不改)。没有这个动作 = false。 */
  run(name: string, value?: unknown): boolean
  flow(e: FlowKey): boolean
  editText(o: { sceneX: number; sceneY: number; container?: unknown }): void
  insert(o: { elements: readonly unknown[]; position: 'center' | 'cursor' | { clientX: number; clientY: number }; files: null }): void
  /** 读本画布的素材库(不触发 onLibraryChange,不像 updateLibrary 那样会回声)。 */
  library(): Promise<readonly LibraryItem[]>
}

export const shellEngine = (api: ExcalidrawImperativeAPI | null): ShellEngine | null =>
  (api as unknown as { __forsionShell?: ShellEngine } | null)?.__forsionShell ?? null

/** 从主菜单里跑一个异步的引擎动作(copyAsPng)。这类动作在执行那一刻拿走整份 appState、完成后原样写回 ——
 *  菜单还开着(openMenu:'canvas')时跑,复制完菜单又被它重新打开(Codex 评审 P2)。
 *  所以先关菜单,等引擎真的关了(最多约半秒)再跑;白板没了就不跑。 */
export function runAfterMenuCloses(api: ExcalidrawImperativeAPI, name: string, alive: () => boolean): void {
  api.updateScene({ appState: { openMenu: null }, captureUpdate: CaptureUpdateAction.NEVER })
  let frames = 0
  const go = (): void => {
    if (!alive()) return
    if (api.getAppState().openMenu) {
      if (frames++ < 30) requestAnimationFrame(go)
      return
    }
    shellEngine(api)?.run(name)
  }
  requestAnimationFrame(go)
}

/** 右栏属性容器登记表:App → portal 目标。引擎每次画属性面板都问一遍 `globalThis.__forsionBoardProps(app)`。 */
const propsSlots = new WeakMap<object, HTMLElement>()

declare global {
  // eslint-disable-next-line no-var
  var __forsionBoardProps: ((app: object) => HTMLElement | null) | undefined
}
globalThis.__forsionBoardProps = (app) => propsSlots.get(app) ?? null

export function setPropsSlot(key: object, slot: HTMLElement | null): void {
  if (slot) propsSlots.set(key, slot)
  else propsSlots.delete(key)
}
