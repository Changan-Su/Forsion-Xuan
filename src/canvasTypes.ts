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
  /** 宿主画外壳(方案 B + D)。给了:画布藏掉自己的汉堡钮和素材库钮,出选区浮条与四边「+」,并注册一个句柄;
   *  没给:老的画布内外壳(嵌入卡就是这样)。手机档 / preview / viewMode 忽略它。返回值 = 注销。 */
  registerShell?: (shell: BoardShell) => () => void
  /** 浮条「⋯」:请宿主在右栏开完整属性。没给 = 浮条「⋯」改成在画布左侧露出引擎属性面板(开关)。 */
  onRequestProps?: () => void
}

/** 画布交给宿主外壳的句柄(registerShell 的参数)。 */
export interface BoardShell {
  /** 原汉堡菜单在 anchor 下方开 / 关(anchor = 宿主头行的「⋯」)。 */
  toggleMenu(anchor: HTMLElement): void
  /** 右栏属性面板的容器;null = 收起。给了:引擎完整属性面板画进去,画布左侧那块不再出。 */
  setPropsHost(el: HTMLElement | null): void
  /** 把本画布的素材库界面挂进 el(右栏标签),返回卸载。素材库就是引擎这块画布自己那份(每块白板一份、不落盘)。 */
  mountLibrary(el: HTMLElement): () => void
}
