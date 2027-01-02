/** 自建工具胶囊。**为什么不改引擎自带的那条**:引擎是预编译的 IIFE(见 forkRuntime.ts),
 *  它的 ShapesSwitcher 在 bundle 里改不动,而 `UIOptions.tools` 只能开关 image 一项。
 *  所以这里整条自己画,经 `api.setActiveTool()` 驱动引擎;引擎那条用 CSS 藏掉(amadeus-host.css),
 *  但**壳还留着** —— 它那张 Island 的定位/圆角/投影/HintViewer 全部白捡,我们只换内容。
 *
 *  三段 = 两条分隔竖线。**只有中段有数字快捷键**,按位置从左到右 1..9、第 10 个 0;
 *  拖动会改快捷键,这是用户明确要的语义。顺序存在 toolbarOrder.ts(全局,localStorage)。
 *  键位不再画成按钮右下的数字角标(12-11 方案 A),写进悬停提示:「矩形 R · 2」= 名字 + 字母键 + 数字键。
 *  按钮上的 `data-digit` / `aria-keyshortcuts` 是给仪器和读屏的稳定钩子。
 *
 *  选中底是一块滑块(.amx-tool-thumb),不画在按钮上:切工具时左右两条边各自滑过去、后沿晚出发
 *  (照侧栏分段胶囊 .t2s-vaultseg-thumb 那套,--seg-edge-duration / --seg-edge-lag)。锁是开关不是工具,
 *  它的选中底照旧画在自己身上,滑块只跟当前工具。
 *
 *  ⚠️ 数字键必须在 **window 捕获阶段**截下(见 ExcalidrawCanvas 的 useDigitKeys):引擎自己也绑了
 *     1..0,不 stopImmediatePropagation 就会两边都动,表现是「按 2 跳到别的工具」。
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowRight,
  Circle,
  Diamond,
  Ellipsis,
  Eraser,
  Frame,
  Hand,
  Highlighter,
  Lock,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  Type,
  Zap,
} from 'lucide-react'
import type { PenState } from './PenRow'
import {
  digitFor,
  getToolbarLayout,
  moveTool,
  setToolbarLayout,
  subscribeToolbarLayout,
  type Segment,
  type ToolId,
  type ToolbarLayout,
} from './toolbarOrder'
import { registerMessages, translate, useI18n } from '@xuan/host'
import { TOOL_LETTERS } from './toolKeys'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardUi } from './boardUi'

registerMessages({
  'boardtoolbar.shapeRectangle': { zh: '矩形', en: 'Rectangle' },
  'boardtoolbar.shapeDiamond': { zh: '菱形', en: 'Diamond' },
  'boardtoolbar.shapeEllipse': { zh: '椭圆', en: 'Ellipse' },
  'boardtoolbar.lineArrow': { zh: '箭头', en: 'Arrow' },
  'boardtoolbar.lineSegment': { zh: '线段', en: 'Line' },
  'boardtoolbar.toolLock': { zh: '保持工具选中', en: 'Keep tool selected' },
  'boardtoolbar.toolHand': { zh: '抓手', en: 'Hand' },
  'boardtoolbar.toolSelection': { zh: '选择', en: 'Selection' },
  'boardtoolbar.toolShape': { zh: '形状', en: 'Shape' },
  'boardtoolbar.toolLine': { zh: '线', en: 'Line' },
  'boardtoolbar.toolFreedraw': { zh: '画笔', en: 'Draw' },
  'boardtoolbar.toolHighlighter': { zh: '荧光笔', en: 'Highlighter' },
  'boardtoolbar.toolText': { zh: '文字', en: 'Text' },
  'boardtoolbar.toolEraser': { zh: '橡皮', en: 'Eraser' },
  'boardtoolbar.toolFrame': { zh: '画框', en: 'Frame' },
  'boardtoolbar.toolLaser': { zh: '激光笔', en: 'Laser pointer' },
  'boardtoolbar.more': { zh: '更多工具', en: 'More tools' },
})

/** 合并按钮的成员。用户选的语义是「记忆最近用过的那个 + 数字键不循环」——
 *  换成员只能去左侧属性面板(见 PanelExtras),所以这里只需要记住当前是哪个。 */
export const SHAPE_MEMBERS = ['rectangle', 'diamond', 'ellipse'] as const
export const LINE_MEMBERS = ['arrow', 'line'] as const
export type ShapeMember = (typeof SHAPE_MEMBERS)[number]
export type LineMember = (typeof LINE_MEMBERS)[number]
export type GroupState = { shape: ShapeMember; line: LineMember }
export const newGroupState = (): GroupState => ({ shape: 'rectangle', line: 'arrow' })

const SHAPE_ICON: Record<ShapeMember, typeof Square> = { rectangle: Square, diamond: Diamond, ellipse: Circle }
const LINE_ICON: Record<LineMember, typeof Square> = { arrow: ArrowRight, line: Minus }

/** ⚠️ 这两张表**必须惰性求值**(getter),不能是字面量:模块作用域的字面量在加载那一刻就冻住,
 *  切语言不会跟着变。写成 getter 后类型仍是 `Record<…, string>`,消费方(PanelExtras)按下标读
 *  的写法一字不用改,只是取值时机挪到了渲染那一刻。 */
export const SHAPE_LABELS: Record<ShapeMember, string> = {
  get rectangle() { return translate('boardtoolbar.shapeRectangle') },
  get diamond() { return translate('boardtoolbar.shapeDiamond') },
  get ellipse() { return translate('boardtoolbar.shapeEllipse') },
}
export const LINE_LABELS: Record<LineMember, string> = {
  get arrow() { return translate('boardtoolbar.lineArrow') },
  get line() { return translate('boardtoolbar.lineSegment') },
}

export type ToolRefs = {
  ink?: (highlight: boolean) => void
  pen: React.RefObject<PenState>
  group: React.RefObject<GroupState>
}

/** 存**键**不存文案:模块作用域的文案字面量会在加载时冻住,切语言不更新(见 SHAPE_LABELS 注释)。
 *  真正的文案在渲染时用 `t(LABEL_KEYS[id])` 求。 */
export const LABEL_KEYS: Record<ToolId, string> = {
  lock: 'boardtoolbar.toolLock',
  hand: 'boardtoolbar.toolHand',
  selection: 'boardtoolbar.toolSelection',
  shape: 'boardtoolbar.toolShape',
  line: 'boardtoolbar.toolLine',
  freedraw: 'boardtoolbar.toolFreedraw',
  highlighter: 'boardtoolbar.toolHighlighter',
  text: 'boardtoolbar.toolText',
  eraser: 'boardtoolbar.toolEraser',
  frame: 'boardtoolbar.toolFrame',
  laser: 'boardtoolbar.toolLaser',
}

/** 同一次点击里把工具交给引擎，下一次按下就能用。老引擎忽略额外选项。 */
export const toolbarActivation = { toggle: false, __forsionToolbar: true } as const

/** 点一颗工具。工具栏按钮和数字快捷键**共用这一份** —— 分两处写迟早会分叉。 */
export function activateTool(id: ToolId, api: ExcalidrawImperativeAPI, refs: ToolRefs): void {
  const st = api.getAppState()
  switch (id) {
    case 'lock':
      // 锁 = 「画完保持工具选中」,不是一个工具。原样把当前工具再设一遍、只翻 locked。
      // 展开 activeTool 是为了带上自定义工具的 customType(联合类型里它是必填)。
      api.setActiveTool({ ...st.activeTool, locked: !st.activeTool.locked } as Parameters<ExcalidrawImperativeAPI['setActiveTool']>[0], toolbarActivation)
      return
    case 'shape':
      api.setActiveTool({ type: refs.group.current.shape }, toolbarActivation)
      return
    case 'line':
      api.setActiveTool({ type: refs.group.current.line }, toolbarActivation)
      return
    case 'freedraw':
    case 'highlighter':
      refs.ink?.(id === 'highlighter')
      return
    default:
      api.setActiveTool({ type: id }, toolbarActivation)
  }
}

/** 这颗按钮此刻代表的字母键(合并按钮按当前成员;荧光笔没有字母键)。 */
function letterOf(id: ToolId, g: GroupState): string | null {
  const member = id === 'shape' ? g.shape : id === 'line' ? g.line : id
  return (TOOL_LETTERS as Record<string, string>)[member] ?? null
}

/** 悬停提示「矩形 R · 2」= 名字 + 字母键 + 数字键,和按钮上的 aria-keyshortcuts 同源。
 *  合并按钮的提示写当前成员,读屏名(label)照旧是这颗按钮本身(「形状」)。工具条和嵌入精简条(EmbedToolbar)共用。 */
export function toolHint(id: ToolId, g: GroupState, digit: string | null, label: string): { title: string; keys: string[] } {
  const name = id === 'shape' ? SHAPE_LABELS[g.shape] : id === 'line' ? LINE_LABELS[g.line] : label
  const keys = [letterOf(id, g), digit].filter(Boolean) as string[]
  return { title: [name, keys.join(' · ')].filter(Boolean).join(' '), keys }
}

export function iconOf(id: ToolId, g: GroupState): typeof Square {
  switch (id) {
    case 'lock':
      return Lock
    case 'hand':
      return Hand
    case 'selection':
      return MousePointer2
    case 'shape':
      return SHAPE_ICON[g.shape]
    case 'line':
      return LINE_ICON[g.line]
    case 'freedraw':
      return Pencil
    case 'highlighter':
      return Highlighter
    case 'text':
      return Type
    case 'eraser':
      return Eraser
    case 'frame':
      return Frame
    case 'laser':
      return Zap
  }
}

export function isActive(id: ToolId, ui: BoardUi, pen: PenState): boolean {
  const t = ui.tool
  switch (id) {
    case 'lock':
      return ui.locked
    case 'shape':
      return (SHAPE_MEMBERS as readonly string[]).includes(t)
    case 'line':
      return (LINE_MEMBERS as readonly string[]).includes(t)
    case 'freedraw':
      return t === 'freedraw' && pen.active !== 'highlighter'
    case 'highlighter':
      return t === 'freedraw' && pen.active === 'highlighter'
    default:
      return t === id
  }
}

const SEGS: Segment[] = ['left', 'mid', 'right']
const NARROW_PINNED: readonly ToolId[] = ['selection', 'hand', 'freedraw', 'eraser']
const NARROW_HYSTERESIS = 8

// Only the toolbar whose menu owns the open panel may consume its Escape key.
// A page can contain more than one board, so document-level listeners need an owner.
const openMoreRoots = new Set<HTMLElement>()
let openMoreOwner: HTMLElement | null = null

function currentToolId(ui: BoardUi, pen: PenState): ToolId | null {
  if (ui.tool === 'lasso') return 'selection'
  if ((SHAPE_MEMBERS as readonly string[]).includes(ui.tool)) return 'shape'
  if ((LINE_MEMBERS as readonly string[]).includes(ui.tool)) return 'line'
  if (ui.tool === 'freedraw' && pen.active === 'highlighter') return 'highlighter'
  return (['lock', 'hand', 'selection', 'shape', 'line', 'freedraw', 'highlighter', 'text', 'eraser', 'frame', 'laser'] as readonly string[]).includes(ui.tool)
    ? ui.tool as ToolId
    : null
}

/** Narrow mode keeps the same 36px cells. Segment dividers are hidden there, so the visible set can keep the active tool at 390px. */
function narrowWidth(visible: Set<ToolId>, hasTrailing: boolean): number {
  const buttons = visible.size + 1 + (hasTrailing ? 1 : 0) // visible tools + More + zoom writing
  const separators = 1 + (hasTrailing ? 1 : 0) // More + zoom writing
  return buttons * 36 + separators * 11 + (buttons + separators - 1) * 2
}

function allTools(layout: ToolbarLayout): ToolId[] {
  return SEGS.flatMap((seg) => layout[seg])
}

/** 选中底滑块的落点。每次渲染后量一次当前工具那颗按钮(锁除外),只在位置真变了才写,
 *  按两条边(left / right)定位 —— 别改成 width:三者同时有值时 right 被忽略,后沿就不动了。
 *  - 第一次出现 / 引擎重挂了锚点(整条工具岛重建)/ 拖动排序中:不过渡,直接到位(data-snap)。
 *  - 往右走写 data-dir=r(左沿晚出发),往左走写 l;CSS 那边按它挑哪条边延迟。
 *  量 offsetLeft 而不是 getBoundingClientRect:后者带着宿主的界面缩放补偿,前者是本地 px。
 *  上下两条边也按按钮写(top / bottom):嵌入外壳的窄卡片里工具条会折成几行,只写左右的话滑块会竖着贯穿所有行;
 *  换了行就直接到位,不横着滑。单行时按钮顶天立地,写出来的就是 0 / 0,和原来一样。 */
export function useToolThumb(rootRef: React.RefObject<HTMLDivElement | null>, thumbRef: React.RefObject<HTMLSpanElement | null>, ready: boolean): void {
  const last = useRef<{ l: number; r: number; t: number; b: number; w: number } | null>(null)
  const place = (force = false): void => {
    const root = rootRef.current
    const thumb = thumbRef.current
    if (!root || !thumb) return
    const btn = root.querySelector<HTMLElement>('[data-tool][data-on]:not([data-tool="lock"])')
    if (!btn) {
      thumb.hidden = true
      last.current = null
      return
    }
    const w = root.clientWidth
    const l = btn.offsetLeft
    const r = w - (btn.offsetLeft + btn.offsetWidth)
    const t = btn.offsetTop
    const b = root.clientHeight - (btn.offsetTop + btn.offsetHeight)
    const prev = last.current
    if (!force && prev && prev.l === l && prev.r === r && prev.t === t && prev.b === b && !thumb.hidden) return
    const snap = force || !prev || thumb.hidden || root.hasAttribute('data-dragging') || prev.t !== t
    thumb.hidden = false
    if (snap) thumb.setAttribute('data-snap', '')
    else thumb.dataset.dir = l > prev.l ? 'r' : 'l'
    thumb.style.left = `${l}px`
    thumb.style.right = `${r}px`
    thumb.style.top = `${t}px`
    thumb.style.bottom = `${b}px`
    last.current = { l, r, t, b, w }
    // 到位之后再把过渡还回去:强制一次样式计算,下一次挪动才有动画
    if (snap) {
      void thumb.offsetWidth
      thumb.removeAttribute('data-snap')
    }
  }
  const placeRef = useRef(place)
  placeRef.current = place
  useLayoutEffect(() => place())
  // 宽度变了(字体晚到、合并按钮换了图标)直接到位,不滑。observe 时那一次回调宽度没变,不动 —— 否则会打断正在滑的那一下。
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const ro = new ResizeObserver(() => {
      if (last.current && last.current.w !== root.clientWidth) placeRef.current(true)
    })
    ro.observe(root)
    return () => ro.disconnect()
  }, [rootRef, ready])
}

export default function BoardToolbar({
  api,
  ui,
  refs,
  trailing,
  hostRef,
  measureTrailing = false,
  reorder = true,
}: {
  api: ExcalidrawImperativeAPI | null
  ui: BoardUi
  refs: ToolRefs
  /** 接在三段后面、同一条里的附加件(嵌入外壳的「⋯」,见 EmbedToolbar)。不属于任何段,不参与拖动排序。 */
  trailing?: React.ReactNode
  /** 桌面白板宿主。窄档按它的实际宽度收纳工具，不读取浏览器窗口宽度。 */
  hostRef?: React.RefObject<HTMLElement | null>
  /** `trailing` 是否包含放大书写按钮，供窄档测量完整布局。 */
  measureTrailing?: boolean
  /** false = 不能拖动排序(点按照旧)。嵌入外壳的展开态传 false:窄卡片里这条会折行,落点只按 x 算会掉进上一行的段,
   *  而顺序是全局的(toolbarOrder),排错了整页白板的数字键也跟着变。排序去整页白板里做。 */
  reorder?: boolean
}): React.JSX.Element | null {
  const { t } = useI18n()
  const saved = useSyncExternalStore(subscribeToolbarLayout, getToolbarLayout, getToolbarLayout)
  // 拖动中渲染的是**预览布局**:每次 pointermove 直接算出新布局并渲染,让位效果就自然有了,
  // 不用再单独做一套「占位槽」的几何。松手才落盘。
  const [drag, setDrag] = useState<{ id: ToolId; layout: ToolbarLayout } | null>(null)
  const start = useRef<{ x: number; y: number; id: ToolId; moved: boolean } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const metricsRef = useRef({ narrow: false, available: 0 })
  const [metrics, setMetrics] = useState(metricsRef.current)
  const [moreOpen, setMoreOpen] = useState(false)
  const layout = drag?.layout ?? saved
  useToolThumb(rootRef, thumbRef, !!api)

  const narrow = !!hostRef && metrics.narrow
  metricsRef.current = metrics

  useLayoutEffect(() => {
    const host = hostRef?.current
    const root = rootRef.current
    const measure = measureRef.current
    if (!host || !root || !measure || typeof ResizeObserver === 'undefined') return
    const update = (): void => {
      const menu = root.closest<HTMLElement>('.App-menu_top')
      const hostRect = host.getBoundingClientRect()
      const leftColumn = menu?.querySelector<HTMLElement>(':scope > .App-menu_top__left')
      const rightColumn = menu?.querySelector<HTMLElement>(':scope > .layer-ui__wrapper__top-right, :scope > .mobile-misc-tools-container')
      // Available is the host width minus the left top-menu column's actual occupied width
      // and the blank space from the right top-menu column to the host edge. The left column
      // includes the hamburger button when the shell shows it, and becomes zero when hidden.
      const leftOccupied = leftColumn ? Math.max(0, leftColumn.getBoundingClientRect().right - hostRect.left) : 0
      const rightRect = rightColumn?.getBoundingClientRect()
      const rightWhitespace = rightRect && rightRect.width > 0 ? Math.max(0, hostRect.right - rightRect.left) : 0
      const available = host.clientWidth - leftOccupied - rightWhitespace
      if (available <= 0) return
      const full = measure.getBoundingClientRect().width + 8
      const wasNarrow = metricsRef.current.narrow
      const next = wasNarrow
        ? full > available - NARROW_HYSTERESIS
        : full > available
      const previous = metricsRef.current
      if (previous.narrow !== next || Math.abs(previous.available - available) > 0.5) {
        const value = { narrow: next, available }
        metricsRef.current = value
        setMetrics(value)
      }
    }
    const ro = new ResizeObserver(update)
    const menu = root.closest<HTMLElement>('.App-menu_top')
    const leftColumn = menu?.querySelector<HTMLElement>(':scope > .App-menu_top__left')
    const rightColumn = menu?.querySelector<HTMLElement>(':scope > .layer-ui__wrapper__top-right, :scope > .mobile-misc-tools-container')
    for (const el of [host, root, measure, menu, leftColumn, rightColumn]) if (el) ro.observe(el)
    update()
    return () => ro.disconnect()
  }, [hostRef, measureTrailing, metrics.narrow])

  useLayoutEffect(() => {
    const host = hostRef?.current
    if (!host) return
    host.toggleAttribute('data-toolbar-narrow', narrow)
  }, [hostRef, narrow])

  useEffect(() => () => {
    hostRef?.current?.removeAttribute('data-toolbar-narrow')
  }, [hostRef])

  // This must be a layout effect on window. The board and zoom-writing engines
  // install their Escape handlers in passive effects, so this capture listener
  // closes the panel before that same Escape can reach either engine.
  useLayoutEffect(() => {
    if (!moreOpen) return
    const root = rootRef.current
    if (root) {
      openMoreRoots.add(root)
      openMoreOwner = root
    }
    const onPointerDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setMoreOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      const board = rootRef.current
      const host = hostRef?.current
      const target = e.target as Node | null
      const active = document.activeElement
      const belongsToBoard = !!board && openMoreOwner === board && (!!target && (host?.contains(target) || board.contains(target)) || active === document.body)
      if (!belongsToBoard) return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      setMoreOpen(false)
      requestAnimationFrame(() => moreRef.current?.focus({ preventScroll: true }))
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      if (root) {
        openMoreRoots.delete(root)
        if (openMoreOwner === root) openMoreOwner = [...openMoreRoots].at(-1) ?? null
      }
    }
  }, [hostRef, moreOpen])

  useEffect(() => {
    if (!narrow) setMoreOpen(false)
  }, [narrow])

  /** 从面板里选的工具要等引擎报回当前工具才露出来,露出来那次渲染再把焦点从「更多工具」移过去。
   *  焦点这时已经在别处就不抢;锁不会露出来,焦点留在「更多工具」。 */
  const focusNext = useRef<ToolId | null>(null)
  useLayoutEffect(() => {
    const id = focusNext.current
    if (!id || moreOpen) return
    if (document.activeElement !== moreRef.current) { focusNext.current = null; return }
    const target = rootRef.current?.querySelector<HTMLElement>(`[data-tool="${id}"]`)
    if (!target) return
    focusNext.current = null
    target.focus({ preventScroll: true })
  })

  if (!api) return null
  const g = refs.group.current
  const pen = refs.pen.current

  const visible = new Set<ToolId>(allTools(layout))
  if (narrow) {
    visible.clear()
    for (const id of NARROW_PINNED) visible.add(id)
    const current = currentToolId(ui, pen)
    if (current) visible.add(current)
    const optional = allTools(layout).filter((id) => !visible.has(id))
    for (const id of optional) {
      const next = new Set(visible)
      next.add(id)
      if (narrowWidth(next, measureTrailing) > metrics.available) break
      visible.add(id)
    }
  }

  /** 落点:先按 x 找段(命中段矩形,否则取最近的),段内再按各按钮中心线定下标。 */
  const dropAt = (clientX: number, id: ToolId): { seg: Segment; index: number } | null => {
    const root = rootRef.current
    if (!root) return null
    let seg: Segment | null = null
    let best = Infinity
    for (const s of SEGS) {
      const el = root.querySelector<HTMLElement>(`[data-seg="${s}"]`)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right) {
        seg = s
        break
      }
      const d = clientX < r.left ? r.left - clientX : clientX - r.right
      if (d < best) {
        best = d
        seg = s
      }
    }
    if (!seg) return null
    const btns = [...root.querySelectorAll<HTMLElement>(`[data-seg="${seg}"] [data-tool]`)]
    let index = btns.length
    for (let i = 0; i < btns.length; i++) {
      const r = btns[i].getBoundingClientRect()
      if (clientX < r.left + r.width / 2) {
        index = i
        break
      }
    }
    // 摘掉自己之后下标要往前挪一格(同段且在落点之前时)
    const from = btns.findIndex((b) => b.dataset.tool === id)
    if (from >= 0 && from < index) index--
    return { seg, index }
  }

  const onDown = (e: React.PointerEvent<HTMLButtonElement>, id: ToolId): void => {
    if (e.button !== 0 || !reorder || narrow) return
    // Narrow mode renders only a subset of the saved order, so a visible x-position
    // cannot be mapped safely back to the full order. Keep it click-only like EmbedToolbar.
    start.current = { x: e.clientX, y: e.clientY, id, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent<HTMLButtonElement>): void => {
    const s = start.current
    if (!s) return
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return
    s.moved = true
    const at = dropAt(e.clientX, s.id)
    if (!at) return
    setDrag({ id: s.id, layout: moveTool(saved, s.id, at.seg, at.index) })
  }
  // ⚠️ 激活走 **click**,不走 pointerup:pointerup 版本键盘回车点不动,`el.click()` 也点不动
  //    (只派发 click,不派发 pointer 事件)—— 无障碍和仪器双输。pointer 三件只负责拖拽,
  //    拖过就用 skipClick 把随后那个 click 吃掉。
  //    ⚠️ 这个「吃掉一次 click」的闸必须是**时间窗**,不能是布尔标志:拖拽结束时指针多半已经不在
  //       起手那颗按钮上了,而浏览器在 down/up 落在不同元素时**根本不派发 click** —— 布尔标志就没人
  //       清,于是拖完之后下一次点任何工具都被吞掉(2026-08-14 被 L19 抓到)。
  const skipClickAt = useRef(0)
  const onUp = (e: React.PointerEvent<HTMLButtonElement>): void => {
    const s = start.current
    start.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    skipClickAt.current = s?.moved ? Date.now() : 0
    if (s?.moved && drag) setToolbarLayout(drag.layout)
    setDrag(null)
  }
  const onClick = (id: ToolId): void => {
    if (Date.now() - skipClickAt.current < 400) {
      skipClickAt.current = 0
      return
    }
    activateTool(id, api, refs)
  }

  const button = (id: ToolId, seg: Segment, index: number, inMore = false): React.JSX.Element => {
    const Icon = iconOf(id, g)
    const on = isActive(id, ui, pen)
    const digit = seg === 'mid' ? digitFor(index) : null
    const label = t(LABEL_KEYS[id])
    const { title, keys } = toolHint(id, g, digit, label)
    return (
      <button
        key={id}
        type="button"
        data-tool={inMore ? undefined : id}
        data-more-tool={inMore ? id : undefined}
        data-on={on || undefined}
        data-drag={!inMore && drag?.id === id || undefined}
        data-digit={digit ?? undefined}
        className="amx-tool"
        title={title}
        aria-label={label}
        aria-keyshortcuts={keys.join(' ') || undefined}
        aria-pressed={on}
        role={inMore ? 'menuitem' : undefined}
        onPointerDown={inMore ? undefined : (e) => onDown(e, id)}
        onPointerMove={inMore ? undefined : onMove}
        onPointerUp={inMore ? undefined : onUp}
        onClick={() => {
          if (inMore) {
            activateTool(id, api, refs)
            moreRef.current?.focus({ preventScroll: true })
            focusNext.current = id
            setMoreOpen(false)
          } else {
            onClick(id)
          }
        }}
        onPointerCancel={inMore ? undefined : () => {
          start.current = null
          skipClickAt.current = 0
          setDrag(null)
        }}
      >
        <Icon size={17} />
      </button>
    )
  }

  const visibleSegments = SEGS.map((seg) => ({
    seg,
    ids: layout[seg].filter((id) => visible.has(id)),
  })).filter(({ ids }) => ids.length)
  const hiddenTools = allTools(layout).filter((id) => !visible.has(id))
  const more = t('boardtoolbar.more')
  const moreButton = narrow && (
    <>
      <span className="amx-toolbar-sep" aria-hidden />
      <button
        ref={moreRef}
        type="button"
        className="amx-tool"
        data-more=""
        title={more}
        aria-label={more}
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((open) => !open)}
      >
        <Ellipsis size={17} />
      </button>
      {moreOpen && (
        <div className="amx-board-more" role="menu" aria-label={more}>
          {hiddenTools.map((id) => button(id, layout.mid.includes(id) ? 'mid' : layout.left.includes(id) ? 'left' : 'right', layout.mid.indexOf(id), true))}
        </div>
      )}
    </>
  )

  return (
    <div className="amx-toolbar" ref={rootRef} data-dragging={drag ? '' : undefined}>
      <span className="amx-tool-thumb" ref={thumbRef} aria-hidden />
      {visibleSegments.map(({ seg, ids }, si) => (
        <div key={seg} className="amx-toolbar-seg" data-seg={seg}>
          {si > 0 && <span className="amx-toolbar-sep" aria-hidden />}
          {ids.map((id) => button(id, seg, layout[seg].indexOf(id)))}
        </div>
      ))}
      {trailing}
      {moreButton}
      <div ref={measureRef} className="amx-toolbar amx-toolbar-measure" aria-hidden>
        {SEGS.map((seg, si) => (
          <div key={seg} className="amx-toolbar-seg">
            {si > 0 && <span className="amx-toolbar-sep" />}
            {layout[seg].map((id) => <span key={id} className="amx-tool" />)}
          </div>
        ))}
        {measureTrailing && <><span className="amx-toolbar-sep" /><span className="amx-tool" /></>}
      </div>
    </div>
  )
}
