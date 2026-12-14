import { CaptureUpdateAction } from './forkRuntime'
import { type PenStyle, type PenType } from './pens'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ObsidianResetCustomPenState } from '@excalidraw/excalidraw/obsidianTypes'
/** 线宽:0.25/0.5/1/2/4 走引擎的 5 档键,其它值落 currentItemStrokeWidth 这个自由数(fork 保留的旧字段)。 */
const WIDTH_KEYS: Record<number, string> = { 0.25: 'extraThin', 0.5: 'thin', 1: 'medium', 2: 'bold', 4: 'extraBold' }
export const widthPatch = (w: number): Partial<AppState> => {
  const key = WIDTH_KEYS[w]
  // ⚠️ 没用上的那个必须显式写 null 把它清掉,否则和上一支笔的设定混在一起。
  return key
    ? ({ currentItemStrokeWidthKey: key, currentItemStrokeWidth: null } as unknown as Partial<AppState>)
    : ({ currentItemStrokeWidthKey: null, currentItemStrokeWidth: w } as unknown as Partial<AppState>)
}

/** 荧光笔档下的「快选色」:把引擎默认那排最后一颗橙 `#f08c00` 换成黄,其余四颗照旧(用户口径)。
 *
 *  ⚠️ 这是**唯一**的通道:`appState.colorPalette.topPicks.elementStroke`(fork 专门给 Obsidian 宿主
 *  留的口子)。`<Excalidraw>` 的 props / UIOptions / ImperativeAPI 里一个相关口子都没有,
 *  `getDefaultColorPalette` 是只读 getter 不是 setter。好处是它**不进存档** ——
 *  存储表里 `colorPalette: {browser:false, export:false, server:false}`,改它不污染 .excalidraw。
 *  ⚠️ 用户自己 pin 过的 `colorTopPicks` 优先级**高于**我们这份(引擎的三级设计:用户 > 宿主 > 默认)。
 *     pin 过的人看不到这颗黄,那是对的,别去压他。
 *  ⚠️ 紧凑档根本不画这条快选色(引擎判据:面板形态不是 full/tray 就不渲染),
 *     所以它只在**常规档**与紧凑档的「Stroke」合并弹层里露面。
 *  类型上 colorPalette 要求四个键齐全,但引擎读的时候每一层都是 `?.` + `??` 兜底 —— 只给 topPicks
 *  是运行时合法的,故这里带一个断言。 */
export const highlighterPalette = {
  topPicks: { elementStroke: ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#ffd43b'] },
} as unknown as AppState['colorPalette']

function penDefaults(st: AppState): ObsidianResetCustomPenState {
  return {
    currentItemStrokeWidthKey: st.currentItemStrokeWidthKey ?? null,
    currentItemStrokeWidth: st.currentItemStrokeWidth ?? null,
    currentItemStrokeVariability: st.currentItemStrokeVariability ?? null,
    currentItemBackgroundColor: st.currentItemBackgroundColor ?? null,
    currentItemStrokeColor: st.currentItemStrokeColor ?? null,
    currentItemFillStyle: st.currentItemFillStyle ?? null,
    currentItemRoughness: st.currentItemRoughness ?? null,
  }
}

export function applyPen(pen: PenStyle, api: ExcalidrawImperativeAPI, parked?: ObsidianResetCustomPenState | null): void {
  const st = api.getAppState()
  api.updateScene({
    appState: {
      // ⚠️ 必须传**副本**:引擎把 currentStrokeOptions 按引用烘焙进每条笔画的 customData
      //    —— 直接把模块级常量塞进去,以后谁原地改一下 PENS,已经画过的笔全会跟着变。
      currentStrokeOptions: (parked && st.currentStrokeOptions) || { ...pen.penOptions, options: { ...pen.penOptions.options } },
      // 只有荧光笔换调色盘;其余笔显式写回 undefined,免得从荧光笔切过去还留着黄。
      colorPalette: pen.type === 'highlighter' ? highlighterPalette : undefined,
      ...(pen.strokeWidth ? widthPatch(pen.strokeWidth) : null),
      currentItemStrokeVariability: pen.penOptions?.constantPressure ? 'constant' : 'variable',
      ...(pen.backgroundColor ? { currentItemBackgroundColor: pen.backgroundColor } : null),
      ...(pen.strokeColor ? { currentItemStrokeColor: pen.strokeColor } : null),
      ...(pen.fillStyle ? { currentItemFillStyle: pen.fillStyle } : null),
      ...(pen.roughness !== null ? { currentItemRoughness: pen.roughness } : null),
      ...parked,
      // 只在**第一次**套笔时记快照 —— 已经有快照说明当前这套是笔的,再记就把笔自己记进去了。
      ...(!st.resetCustomPen
        ? {
            resetCustomPen: penDefaults(st),
          }
        : null),
    } as Partial<AppState> as Pick<AppState, keyof AppState>,
    captureUpdate: CaptureUpdateAction.NEVER, // 换笔不是场景变更,别进 undo 栈
  })
}

function resetPen(snapshot: ObsidianResetCustomPenState | null, api: ExcalidrawImperativeAPI, clearStrokeOptions: boolean): void {
  api.updateScene({
    appState: {
      ...(snapshot
        ? {
            currentItemStrokeWidthKey: snapshot.currentItemStrokeWidthKey ?? null,
            currentItemStrokeWidth: snapshot.currentItemStrokeWidth ?? null,
            currentItemStrokeVariability: snapshot.currentItemStrokeVariability ?? null,
            currentItemBackgroundColor: snapshot.currentItemBackgroundColor ?? null,
            currentItemStrokeColor: snapshot.currentItemStrokeColor ?? null,
            currentItemFillStyle: snapshot.currentItemFillStyle ?? null,
            currentItemRoughness: snapshot.currentItemRoughness ?? null,
          }
        : null),
      resetCustomPen: null,
      ...(clearStrokeOptions ? { currentStrokeOptions: null, colorPalette: undefined } : null),
    } as Partial<AppState> as Pick<AppState, keyof AppState>,
    captureUpdate: CaptureUpdateAction.NEVER,
  })
}

/** 选中的笔 + 「刚点下、工具还没切过来」那一拍的挡板。
 *  ⚠️ **必须由画布持有,不能是组件自己的 ref**:笔排在面板里,而面板每次换工具都会重挂;
 *  ref 归零而引擎里的 `resetCustomPen`/`currentStrokeOptions` 还在 —— 结果是笔看着没选中、
 *  离开自由画笔也不还原(画个矩形还是荧光黄)。工具栏那颗荧光笔按钮读的也是这一份。 */
export type PenState = { active: PenType | null; pending: boolean; parked: ObsidianResetCustomPenState | null }
export const newPenState = (active: PenType | null = null, parked: PenState['parked'] = null): PenState => ({ active, parked, pending: false })

/** 端头:方(`cap:false`,平切)/ 圆(`cap:true`)。
 *
 *  ⚠️⚠️ **`thinning` 必须一起钉成 0,否则这个开关是死的** —— 实测(2026-08-14,像素剖面):
 *    thinning=1 时 `cap:true` 与 `cap:false` 画出来**逐像素相同**,末端那段收拢是 thinning 造成的;
 *    thinning=0 之后才分得出「一刀切到 0」与「多一段圆顶」。所以这里显式写死,
 *    别改成「只翻 cap 不动别的」—— 那样万一预设里 thinning 被改回去,按钮就静默失效了。
 *  ⚠️ `taper` 同样钉 0:`cap:false` 配非零 taper 出来的是**尖头**不是方头。 */
export function setPenCap(api: ExcalidrawImperativeAPI, round: boolean): void {
  const cur = api.getAppState().currentStrokeOptions
  if (!cur?.options) return
  api.updateScene({
    appState: {
      currentStrokeOptions: {
        ...cur,
        options: {
          ...cur.options,
          thinning: 0,
          start: { ...cur.options.start, cap: round, taper: 0 },
          end: { ...cur.options.end, cap: round, taper: 0 },
        },
      },
    } as Partial<AppState> as Pick<AppState, keyof AppState>,
    captureUpdate: CaptureUpdateAction.NEVER, // 换端头不是场景变更
  })
}

/** 无条件把笔卸掉(主工具栏点「笔」时用:笔 ≠ 荧光笔,不能带着荧光参数进普通自由画笔)。 */
export function clearPen(api: ExcalidrawImperativeAPI, state: React.RefObject<PenState>): void {
  const s = state.current
  if (!s.active) return
  s.parked = null
  s.active = null
  s.pending = false
  resetPen(api.getAppState().resetCustomPen as ObsidianResetCustomPenState | null, api, true)
}
