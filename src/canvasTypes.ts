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
  /** 外壳。缺省 'full' = 整页白板的全套界面。'embed' = 笔记里白板卡片的原地编辑:宿主 div 打 `data-chrome="embed"`,
   *  工具岛只出精简六颗 + 「⋯」(点开换成完整三段布局),收掉主菜单、提示行、缩放岛、视图岛(含全屏)、
   *  右侧素材库触发钮,只留左下撤销 / 重做;挂载那一刻按全部内容适配一次(同 preview 的算法与边距),
   *  之后尺寸 / 内容再变都不重新适配,也不读 initialViewport。滚轮照引擎缺省。 */
  chrome?: 'full' | 'embed'
}
