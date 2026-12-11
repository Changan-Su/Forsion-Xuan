import type { BoardSettings } from './geometry'
import type { SceneLike } from './reconcile'

export interface CanvasProps {
  initialData: Record<string, unknown>
  initialTools?: Record<string, unknown>
  initialViewport?: { x: number; y: number; z: number } | null
  onViewportChange?: (view: { x: number; y: number; z: number }) => void
  theme: 'light' | 'dark'
  langCode: string
  settings: BoardSettings
  /** 只传**改动的字段**:两次点击间设置还没落盘,传整份会把上一次改回去(见 drawingStore.setSettings)。 */
  onSettings: (patch: Partial<BoardSettings>) => void
  onSceneChange: (readScene: () => string, penDown: boolean) => void
  /** Right-click "Send to Tangu" (agentMenu.tsx): with a selection, the element / canvas menu gets that item on top and
   *  clicking it hands the host a BoardSelectionRef. Absent = no item (older hosts unchanged). */
  onSendToAgent?: (ref: BoardSelectionRef) => void
  /** drawingStore 的远端应用器挂钩:外部变更(watcher/SSE)到达时把远端场景元素级合并进活画布。
   *  The second argument marks a write made by the agent (see RemoteApplyOptions); without it the merge stays out of
   *  the board's undo history, as remote edits always have. */
  registerApplier?: (fn: (remote: SceneLike, opts?: RemoteApplyOptions) => void) => () => void
  /** 只读(公开分享页):引擎的 viewModeEnabled —— 能平移缩放看,不能画;onSceneChange 也不会因用户操作而来。 */
  viewMode?: boolean
  /** Desk 磁贴的只读缩略:引擎界面全收(CSS 按 data-preview),尺寸 / 内容一变就重新适配全图。 */
  preview?: boolean
}

/** Second argument of the registerApplier callback.
 *
 *  Pass it only when fanning out a scene the agent just wrote (board_edit, after the confirmed disk write), on that
 *  first application; watcher / SSE echoes of the same write come without it and are no-ops once converged.
 *  With it, the merge is recorded in the open board's undo history, so Ctrl+Z in that board reverts the agent's write
 *  like any local edit (the undo itself is then saved as an ordinary user edit).
 *
 *  Granularity: one undo step per agent write. Several writes of one turn (same `agentTurn`) are separate steps: the
 *  fork's store only records changes as version increases against the live scene and exposes no way to merge history
 *  entries, so coalescing would need re-bumped versions on disk (changing the board revision the agent just got) or
 *  undo-and-reapply (writing intermediate states). `agentTurn` is carried so coalescing can be added without a
 *  contract change. If the canvas has already converged to the scene (nothing to merge), nothing is recorded. */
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
