/** 只收笔的第二块画布(放大书写的格子、上下滚动时盖在图片页上的那块)跟着主画布换笔。 */
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { CaptureUpdateAction } from './forkRuntime'

/** 主画布选着笔或橡皮时照抄这些字段。选着别的工具时不抄,接着用刚才那支笔。 */
const PEN_KEYS = [
  'currentItemStrokeColor', 'currentItemBackgroundColor', 'currentItemFillStyle', 'currentItemStrokeWidth', 'currentItemStrokeWidthKey',
  'currentItemStrokeStyle', 'currentItemStrokeVariability', 'currentItemRoughness', 'currentItemOpacity', 'currentStrokeOptions',
] as const
/** 这几样不管什么工具都照抄。 */
const BOARD_KEYS = ['penMode', 'penDetected', 'viewBackgroundColor'] as const

/** 每次主画布的状态变了就调一次,只送变了的那几样。 */
export function penFollower(pad: ExcalidrawImperativeAPI, { background = true } = {}): (st: AppState) => void {
  const last = new Map<string, unknown>()
  return (st) => {
    const tools = st.activeTool.type === 'freedraw' || st.activeTool.type === 'eraser'
    const keys = [...BOARD_KEYS, ...(tools || !last.size ? PEN_KEYS : [])]
      .filter((k) => (background || k !== 'viewBackgroundColor') && (!last.has(k) || last.get(k) !== st[k]))
    if (!keys.length) return
    for (const k of keys) last.set(k, st[k])
    pad.updateScene({ appState: Object.fromEntries(keys.map((k) => [k, st[k]])) as unknown as Pick<AppState, keyof AppState>, captureUpdate: CaptureUpdateAction.NEVER })
  }
}

/** 第二块画布先见到笔:笔模式要让主画布也知道。 */
export function tellPenSeen(pad: AppState, api: ExcalidrawImperativeAPI): void {
  if (!pad.penDetected || api.getAppState().penDetected) return
  api.updateScene({ appState: { penDetected: true, penMode: pad.penMode } as unknown as Pick<AppState, keyof AppState>, captureUpdate: CaptureUpdateAction.NEVER })
}
