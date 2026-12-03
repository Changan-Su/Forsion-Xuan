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
  /** drawingStore 的远端应用器挂钩:外部变更(watcher/SSE)到达时把远端场景元素级合并进活画布。 */
  registerApplier?: (fn: (remote: SceneLike) => void) => () => void
  /** 只读(公开分享页):引擎的 viewModeEnabled —— 能平移缩放看,不能画;onSceneChange 也不会因用户操作而来。 */
  viewMode?: boolean
  /** Desk 磁贴的只读缩略:引擎界面全收(CSS 按 data-preview),尺寸 / 内容一变就重新适配全图。 */
  preview?: boolean
}
