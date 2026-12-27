import type { BoardSettings } from './geometry'
import type { SceneLike } from './reconcile'

export interface CanvasProps {
  initialData: Record<string, unknown>
  initialTools?: Record<string, unknown>
  /** The view last reported by onViewportChange for this board. Hand back everything it held: `fit` marks a view saved by a
   *  canvas that opens paper boards at page width, so a 100% without it is not mistaken for the reader's own zoom. */
  initialViewport?: { x: number; y: number; z: number; fit?: number } | null
  onViewportChange?: (view: { x: number; y: number; z: number; fit?: number }) => void
  theme: 'light' | 'dark'
  langCode: string
  settings: BoardSettings
  /** 只传**改动的字段**:两次点击间设置还没落盘,传整份会把上一次改回去(见 drawingStore.setSettings)。 */
  onSettings: (patch: Partial<BoardSettings>) => void
  /** `inProgress` = a contact is down (drawing, dragging, erasing): keep the reader and call it when saving. Otherwise read now.
   *  Panning and zooming do not repeat the call per frame (sceneEmit.ts). */
  onSceneChange: (readScene: () => string, inProgress: boolean) => void
  /** Right-click "Send to Tangu" (agentMenu.tsx): with a selection, the element / canvas menu gets that item on top and
   *  clicking it hands the host a BoardSelectionRef. Absent = no item (older hosts unchanged). */
  onSendToAgent?: (ref: BoardSelectionRef) => void
  /** drawingStore 的远端应用器挂钩:外部变更(watcher/SSE)到达时把远端场景元素级合并进活画布。
   *  The second argument marks an agent write (see RemoteApplyOptions). Ordinary remote merges leave the camera
   *  and the board's undo history alone. */
  registerApplier?: (fn: (remote: SceneLike, opts?: RemoteApplyOptions) => void) => () => void
  /** 只读(公开分享页):引擎的 viewModeEnabled —— 能平移缩放看,不能画;onSceneChange 也不会因用户操作而来。 */
  viewMode?: boolean
  /** Desk 磁贴的只读缩略:引擎界面全收(CSS 按 data-preview),尺寸 / 内容一变就重新适配全图。 */
  preview?: boolean
  /** 外壳。缺省 'full' = 整页白板的全套界面。'embed' = 笔记里白板卡片的原地编辑:宿主 div 打 `data-chrome="embed"`,
   *  工具岛只出精简六颗 + 「⋯」(点开换成完整三段布局),收掉主菜单、提示行、缩放岛、视图岛(含全屏)、
   *  右侧素材库触发钮,只留左下撤销 / 重做;挂载那一刻按全部内容适配一次(同 preview 的算法与边距),
   *  之后尺寸 / 内容再变都不重新适配,也不读 initialViewport。滚轮照引擎缺省。 */
  chrome?: 'full' | 'embed'
  /** 宿主画外壳。给了:画布藏掉自己的汉堡钮和素材库钮,并注册一个句柄;没给:老的画布内外壳(嵌入卡就是这样)。
   *  画什么看 shellMode。preview / viewMode / 嵌入卡忽略它;手机档(引擎 formFactor 'phone')只认 shellMode 'page'。返回值 = 注销。 */
  registerShell?: (shell: BoardShell) => () => void
  /** 外壳交给宿主的哪种界面(只在给了 registerShell 时有意义)。
   *  'head'(缺省)= 桌面主区的视图头行「⋯」+ 右栏(方案 B + D:toggleMenu、右栏属性、素材库标签、选区浮条、四边「+」)。
   *  'page' = 手机单列壳的页面「⋯」(方案手机 B):画布藏掉自己顶上的汉堡钮 / 素材库钮 / 笔模式钮,菜单行经
   *  BoardShell.menuItems() 交给宿主画;浮条、四边「+」、右栏都不接。宿主只在它的页面「⋯」此刻真会列出这些行时才传 'page'
   *  (Genesis:usePhoneForm()),转成横屏 / 抽屉形态时撤掉,画布当场退回自己的汉堡钮。老画布不认这个值:手机上照旧自带汉堡钮。
   *  'page' 只在手机档生效:平板(宿主可能也当它是手机形态,比如竖屏)不注册句柄、汉堡钮照旧,宿主拿不到句柄就不列行。 */
  shellMode?: 'head' | 'page'
  /** The host's own rows in the canvas's main menu, above the canvas settings. Not in `menuItems()`: with shellMode 'page'
   *  the host draws that menu and puts its rows there itself. */
  menuRows?: readonly BoardMenuItem[]
  /** One page of a notebook; hosts check the renderer's `pages?.version === 1` first. The canvas shows that page alone.
   *  Pages turn by one-finger or hand-tool panning past the side the page already rested against, by the wheel past the
   *  top or bottom, by Page Up / Page Down, by the left and right arrows when nothing is selected, and by the page pill.
   *  Two fingers never turn a page, and nothing turns while a stroke is being drawn or an element is dragged.
   *
   *  A canvas is bound to one page file. It keeps its scene for life, so give every page file its own React `key`:
   *  reusing a canvas for another page would write the old page into the new file. */
  book?: BookProps
  /** 浮条「⋯」:请宿主在右栏开完整属性。没给 = 浮条「⋯」改成在画布左侧露出引擎属性面板(开关)。 */
  onRequestProps?: () => void
}

/** A neighbouring page as it shows while it slides in. */
export interface BookFace {
  settings: BoardSettings
  /** URL of the page's picture without its ruled lines (pages.image); absent = the paper alone. */
  image?: string
  /** The picture is older than what is written on the page. Missing = up to date. */
  stale?: boolean
}

/** Where the arriving page is on screen: hand it to the next canvas as initialViewport. */
export interface BookView { x: number; y: number; z: number; fit: 1 }

/** All pages of a notebook in one vertical strip: the current page is a canvas, the others are pictures. Make a new object
 *  whenever anything it answers has changed; what the pages look like is read again only then. */
export interface BookStrip {
  /** One id per page, in order. A page keeps its id while pages are added, removed or moved around it; that is how ink that
   *  has not been stored yet stays with its page. Numbers in the calls below are positions in the latest list. */
  ids: readonly string[]
  /** Paper and picture of page i, the mounted page included (its picture shows where its canvas has not drawn yet).
   *  null = not loaded yet: drawn as blank paper of this page's size. */
  page(i: number): BookFace | null
  /** The pages on screen plus one on each side, whenever that range changes: load them and their pictures. */
  onRange(first: number, last: number): void
  /** The strip came to rest on page i. Mount that page's canvas above this one, hidden, with `view` (the same object) as its
   *  initialViewport; unmount this one once the new one calls onReady. Until then this one keeps the input: the new one
   *  waits for it to stop moving and writing, so there is no point in showing it early. A later call replaces a page that
   *  has not called onReady yet. i = this canvas's own index: drop the page on its way. false or a throw: this canvas stays
   *  in charge and asks again at the next stop. */
  onGo(i: number, view: BookView): boolean | void | Promise<boolean | void>
  /** Strokes written on page i while it had no canvas, in that page's coordinates, that no canvas came to take. Store them
   *  after what the page already holds. The same element may be offered twice: an id the page already has changes nothing.
   *  Resolves true once they are safe; false or a throw keeps them here and they are offered again. */
  onInk(i: number, elements: readonly unknown[]): Promise<boolean>
  /** Takes a function that hands over all ink still waiting here, the stroke being written included: onInk has been called for
   *  it when the function returns. Call it before page files are read, closed or removed (quitting, another vault, deleting,
   *  copying or exporting a page). Returns how to unregister. Pass the same function every time. */
  registerFlush?(flush: () => void): () => void
}

export interface BookProps {
  /** 0-based position of this page. */
  index: number
  count: number
  prev?: BookFace | null
  next?: BookFace | null
  /** The neighbour has slid into place, and this canvas takes no more input. Mount that page's canvas above this one with
   *  `view` as its initialViewport, and unmount this one once the new one calls onReady. This canvas slides back when the
   *  callback resolves false, throws, or has not led to an unmount after 8 seconds. */
  onTurn?: (delta: -1 | 1, view: BookView) => boolean | void | Promise<boolean | void>
  /** The same for a page added after the last one, on this page's paper. Called by the pill, by pulling the last page
   *  sideways once it has something on it, and by zoom writing when the last page is full (New line works on an empty
   *  one too); never by the wheel or a key.
   *  Zoom writing stays open on the next page only if that page's `initialViewport` is this same `view` object. */
  onAdd: (view: BookView) => boolean | void | Promise<boolean | void>
  /** The page count in the pill was tapped. Absent = plain text. */
  onOverview?: () => void
  /** The first frame with content is on screen. */
  onReady?: () => void
  /** Pages scroll up and down instead of turning: prev, next and onTurn are not used. May come and go while mounted. */
  strip?: BookStrip
  /** Kept mounted only for its undo history while another page is in charge. The host hides it (visibility, not display: it
   *  keeps its size) and lets it take no input. It draws no pages and reports no view; edits from elsewhere still arrive. */
  asleep?: boolean
  /** Waking up: with `asleep` gone, go to this view, take the strokes that are waiting, then call onReady, as a canvas mounted
   *  with it as initialViewport would. null = the page's own resting place. */
  view?: BookView | null
}

/** 画布交给宿主外壳的句柄(registerShell 的参数)。 */
export interface BoardShell {
  /** 原汉堡菜单在 anchor 下方开 / 关(anchor = 宿主头行的「⋯」)。 */
  toggleMenu(anchor: HTMLElement): void
  /** 右栏属性面板的容器;null = 收起。给了:引擎完整属性面板画进去,画布左侧那块不再出。 */
  setPropsHost(el: HTMLElement | null): void
  /** 把本画布的素材库界面挂进 el(右栏标签),返回卸载。素材库就是引擎这块画布自己那份(每块白板一份、不落盘)。 */
  mountLibrary(el: HTMLElement): () => void
  /** shellMode 'page' 的菜单行(原汉堡菜单 + 素材库):宿主每次打开页面「⋯」时现取一次(开关的勾跟着变),点了调 run。
   *  'head' 外壳不给;老画布没有这个方法 —— 宿主按有无特征检测,没有就不列。 */
  menuItems?(): BoardMenuItem[]
}

/** 页面「⋯」里的一行(BoardShell.menuItems)。形状照 Genesis 的 NativeChromePageAction:原生半屏只画图标、文字和勾。 */
export interface BoardMenuItem {
  /** 稳定 id:export / copy-png / find / library / grid / snap / view / canvas(画布与纸张…) */
  id: string
  label: string
  icon?: import('react').ComponentType<{ size?: number }>
  /** 开关项此刻开着(画勾);不是开关项不给 */
  on?: boolean
  /** 同号一节,号小在前 */
  section?: number
  run(): void
}

/** Second argument of the registerApplier callback.
 *
 *  Pass it only when fanning out a scene the agent just wrote (board_edit, after the confirmed disk write), on that
 *  first application; watcher / SSE echoes of the same write come without it and are no-ops once converged.
 *  With it, the merge is recorded in the open board's undo history, so Ctrl+Z in that board reverts the agent's write
 *  like any local edit (the undo itself is then saved as an ordinary user edit).
 *
 *  On an empty view, the canvas can follow the first additions and keep all live additions from the same `agentTurn`
 *  in view until the user pans or zooms. Camera changes stay out of undo history.
 *
 *  Granularity: one undo step per agent write. Several writes of one turn (same `agentTurn`) are separate steps: the
 *  fork's store only records changes as version increases against the live scene and exposes no way to merge history
 *  entries, so coalescing would need re-bumped versions on disk (changing the board revision the agent just got) or
 *  undo-and-reapply (writing intermediate states). If the canvas has already converged to the scene (nothing to
 *  merge), nothing is recorded. */
export interface RemoteApplyOptions {
  /** The agent run / turn that made the write (e.g. the runId journaled for the chat card's undo). */
  agentTurn: string
}

/** What onSendToAgent hands the host: the current selection, built by boardSelectionRef (boardSelection.ts). */
export interface BoardSelectionRef {
  /** Selected elements in scene (z) order. A container's / arrow's label is folded into it (the bound text element is
   *  not listed on its own); a frame's children are not expanded (read them with board_read `frame`). */
  elements: BoardSelectionElement[]
  /** Axis-aligned box around the selection (shape labels and rotation included), board coordinates, rounded outward.
   *  Width or height is 0 for a purely horizontal / vertical line. */
  bounds: { x: number; y: number; width: number; height: number }
}

export interface BoardSelectionElement {
  id: string
  /** Engine element type: rectangle, ellipse, diamond, arrow, line, text, freedraw, image, frame, … */
  type: string
  /** Visible text: a text element's text, a shape's / arrow's label, a frame's name (trimmed, at most 1000 chars).
   *  Absent when there is none. */
  text?: string
}
