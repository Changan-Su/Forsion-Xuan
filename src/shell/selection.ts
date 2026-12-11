/** 浮条 / 四边「+」读的选区模型。纯函数:不碰 DOM、不碰引擎(包围盒函数从外面传进来),test/ 里直接打包来测。
 *
 *  「多选只显示所有选中元素都支持的属性」:每一项都要求**每个**选中元素都支持;值不一致是 null(混合),
 *  不支持是 undefined(这一项不出)。支持表照引擎 Lx 那几张类型表抄(换 fork 版本时对一下)。 */

export type El = {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  angle?: number
  isDeleted?: boolean
  locked?: boolean
  strokeColor?: string
  backgroundColor?: string
  strokeWidth?: number
  strokeStyle?: string
  fontFamily?: number
  fontSize?: number
  textAlign?: string
  containerId?: string | null
  boundElements?: readonly { id: string; type: string }[] | null
  points?: readonly (readonly [number, number])[]
}

/** 引擎 appState 里本模型读到的字段(都按可选读:fork 版本之间有增减)。 */
export type St = {
  selectedElementIds: Readonly<Record<string, boolean>>
  editingTextElement?: El | null
  cursorButton?: 'up' | 'down'
  selectionElement?: unknown
  newElement?: unknown
  multiElement?: unknown
  resizingElement?: unknown
  isResizing?: boolean
  isRotating?: boolean
  selectedElementsAreBeingDragged?: boolean
  selectedLinearElement?: { isEditing?: boolean } | null
  editingLinearElement?: unknown
  croppingElementId?: string | null
  contextMenu?: unknown
  openMenu?: unknown
  openPopup?: unknown
  openDialog?: unknown
  showHyperlinkPopup?: unknown
  viewModeEnabled?: boolean
  activeTool: { type: string }
}

export type Bounds = readonly [number, number, number, number]
export type BoundsOf = (els: readonly El[]) => Bounds

const set = (...a: string[]): ReadonlySet<string> => new Set(a)
/** 引擎 Um(描边色)。 */
export const STROKE_TYPES = set('rectangle', 'ellipse', 'diamond', 'freedraw', 'arrow', 'line', 'text', 'embeddable', 'autoshape')
/** 填充色只给形状(简报 2.3)。引擎的 ir 还含线 / 自由画笔 / 嵌入,那些在右栏完整属性里改。 */
export const FILL_TYPES = set('rectangle', 'ellipse', 'diamond')
/** 引擎 MR(线宽)。 */
export const WIDTH_TYPES = set('rectangle', 'iframe', 'embeddable', 'ellipse', 'diamond', 'freedraw', 'arrow', 'line', 'autoshape')
/** 引擎 Vy(线形)。 */
export const STYLE_TYPES = set('rectangle', 'iframe', 'embeddable', 'ellipse', 'diamond', 'arrow', 'line', 'autoshape')
/** 引擎 FQ(流程图节点):四边「+」只给它们。 */
export const FLOW_NODES = set('rectangle', 'diamond', 'ellipse')

export const WIDTH_KEYS = ['extraThin', 'thin', 'medium', 'bold', 'extraBold'] as const
export type WidthKey = (typeof WIDTH_KEYS)[number]
/** 引擎 $D / BmA:同一个键,自由画笔的宽度是别的一半。 */
const WIDTHS: Record<WidthKey, number> = { extraThin: 0.5, thin: 1, medium: 2, bold: 4, extraBold: 8 }
const FREE_WIDTHS: Record<WidthKey, number> = { extraThin: 0.25, thin: 0.5, medium: 1, bold: 2, extraBold: 4 }
export const widthKey = (el: El): WidthKey | null =>
  WIDTH_KEYS.find((k) => (el.type === 'freedraw' ? FREE_WIDTHS : WIDTHS)[k] === el.strokeWidth) ?? null

/** 浮条字体:引擎 FONT_FAMILY 的 Excalifont / Nunito / Comic Shanns。 */
export const FONTS = [5, 6, 8] as const
/** 文字浮条字号:引擎 FONT_SIZES 的 sm / md / lg / xl。 */
export const FONT_SIZES = [16, 20, 28, 36] as const

/** 选区之外的东西正在进行(按着、框选、新建、缩放旋转、改线条点、弹层开着):浮条与「+」都先不出。
 *  held = 真的有主指针按着(pointerHeld.ts):引擎的 cursorButton 用过右键菜单后会卡在 'down',两边都说按着才算。 */
export function busy(st: St, held = true): boolean {
  return (
    (st.cursorButton === 'down' && held) ||
    !!st.selectionElement ||
    !!st.newElement ||
    !!st.multiElement ||
    !!st.resizingElement ||
    !!st.isResizing ||
    !!st.isRotating ||
    !!st.selectedElementsAreBeingDragged ||
    !!st.selectedLinearElement?.isEditing ||
    !!st.editingLinearElement ||
    !!st.croppingElementId ||
    !!st.contextMenu ||
    !!st.openMenu ||
    !!st.openPopup ||
    !!st.openDialog ||
    st.showHyperlinkPopup === 'editor' ||
    !!st.viewModeEnabled
  )
}

/** 引擎左侧属性面板里的弹层:取色器(S / G)与字体(⇧F),快捷键和命令面板都会开。它们锚在面板里的触发钮上 ——
 *  面板被浮条藏着(display:none)时没有锚点、看不见。开着时让面板露出来(FloatBar 的 data-selbar)。
 *  画布背景色在主菜单里,不算。 */
const PANEL_POPUPS = set('elementStroke', 'elementBackground', 'fontFamily')
export const panelPopupOpen = (st: St): boolean => typeof st.openPopup === 'string' && PANEL_POPUPS.has(st.openPopup)

/** 有选区或在改字(浮条接手的时候)—— 不管此刻按没按着:拖动中左侧面板也别闪出来。 */
export const hasSelection = (st: St): boolean =>
  !!st.editingTextElement || Object.values(st.selectedElementIds).some(Boolean)

/** 全一样 → 那个值;有不一样的 → null(混合)。 */
function common<T>(els: readonly El[], f: (e: El) => T): T | null {
  const v = f(els[0])
  return els.every((e) => f(e) === v) ? v : null
}

export interface SelModel {
  mode: 'shape' | 'text'
  ids: string
  bounds: Bounds
  /** 单选时的那个元素(「+」、链接用) */
  single: El | null
  stroke?: string | null
  fill?: string | null
  width?: WidthKey | null
  style?: string | null
  font?: number | null
  size?: number | null
  align?: string | null
  /** 单选非线条 / 多选时引擎在选框上方画旋转手柄 */
  rotateHandle: boolean
  /** 单选流程图节点(没旋转、没锁):四边「+」 */
  plus: boolean
}

/** 选中元素绑定的文字(容器里的字):字体那一项按它算。 */
function boundText(el: El, byId: ReadonlyMap<string, El>): El | null {
  if (el.type === 'text') return el
  const t = el.boundElements?.find((b) => b.type === 'text')
  const hit = t && byId.get(t.id)
  return hit && !hit.isDeleted ? hit : null
}

export function selectionModel(st: St, all: readonly El[], boundsOf: BoundsOf): SelModel | null {
  const editing = st.editingTextElement
  const ids = Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k])
  if (!editing && !ids.length) return null
  const byId = new Map(all.map((e) => [e.id, e]))
  if (editing) {
    const live = byId.get(editing.id) ?? editing
    const box = (live.containerId && byId.get(live.containerId)) || live
    return {
      mode: 'text',
      ids: live.id,
      bounds: boundsOf([box]),
      single: live,
      stroke: live.strokeColor ?? null,
      size: live.fontSize ?? null,
      align: live.textAlign ?? null,
      rotateHandle: false,
      plus: false,
    }
  }
  // 容器选中时它的字不在选区里;反过来字和容器都在选区里时只算容器
  const els = ids.map((id) => byId.get(id)).filter((e): e is El => !!e && !e.isDeleted && !(e.containerId && ids.includes(e.containerId)))
  if (!els.length) return null
  const all2 = (s: ReadonlySet<string>): boolean => els.every((e) => s.has(e.type))
  const texts = els.map((e) => boundText(e, byId))
  const single = els.length === 1 ? els[0] : null
  const linear = !!single && (single.type === 'arrow' || single.type === 'line') && (single.points?.length ?? 0) <= 2
  return {
    mode: 'shape',
    ids: els.map((e) => e.id).join(','),
    bounds: boundsOf(els),
    single,
    stroke: all2(STROKE_TYPES) ? common(els, (e) => e.strokeColor ?? '') : undefined,
    fill: all2(FILL_TYPES) ? common(els, (e) => e.backgroundColor ?? '') : undefined,
    width: all2(WIDTH_TYPES) ? common(els, widthKey) : undefined,
    style: all2(STYLE_TYPES) ? common(els, (e) => e.strokeStyle ?? 'solid') : undefined,
    font: texts.every(Boolean) ? common(texts as El[], (e) => e.fontFamily ?? 0) : undefined,
    rotateHandle: !linear,
    plus: !!single && FLOW_NODES.has(single.type) && !single.locked && Math.abs(single.angle ?? 0) < 1e-3,
  }
}

/** 两次模型一样就不重渲(浮条订的是每一次 onChange,画一笔也来)。 */
export const sameModel = (a: SelModel | null, b: SelModel | null): boolean =>
  a === b ||
  (!!a && !!b && a.mode === b.mode && a.ids === b.ids && a.stroke === b.stroke && a.fill === b.fill && a.width === b.width &&
    a.style === b.style && a.font === b.font && a.size === b.size && a.align === b.align && a.plus === b.plus &&
    a.rotateHandle === b.rotateHandle && a.bounds.every((v, i) => v === b.bounds[i]))

/** 场景坐标 → 画布 `.excalidraw` 根里的局部 px(画布根净缩放 1:viewportX = (sceneX + scrollX) · zoom)。 */
export const sceneToLocal = (x: number, y: number, v: { scrollX: number; scrollY: number; zoom: number }): { x: number; y: number } => ({
  x: (x + v.scrollX) * v.zoom,
  y: (y + v.scrollY) * v.zoom,
})
