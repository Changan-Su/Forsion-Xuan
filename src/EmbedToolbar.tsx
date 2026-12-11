/** 嵌入精简外壳(`chrome="embed"`,笔记里白板卡片的原地编辑)用的工具岛。
 *
 *  精简态只出六颗:选择 / 形状 / 线 / 画笔 / 文字 / 橡皮,后面一条分隔线 + 「⋯」。
 *  点「⋯」= 原地换成用户完整的三段布局(就是 BoardToolbar 本体),再点收回。
 *  两态都不拖动排序(排序去整页白板里做);数字快捷键不归这里管(ExcalidrawCanvas 按完整布局的中段映射,一字没改)。
 *
 *  ⚠️ 展开与否由画布持有(`open` / `onToggle`):本组件 portal 进引擎的 `.App-toolbar`,
 *     引擎重挂那块 DOM 时这里会卸载重建,状态放组件里就会自己收回去(同 ExcalidrawCanvas 里笔 / 合并按钮的 ref)。
 *  ⚠️ 当前工具不在六颗里(荧光笔、抓手、画框…)时「⋯」亮起,当前工具不能从界面上消失。
 *     判据是「六颗都没亮」,不是「藏起来的某颗亮了」—— 锁是修饰而不是工具,文件里带着锁打开时
 *     后者会让「⋯」一直亮着。
 *  ⚠️ 两态之间整条换根(精简 div ↔ BoardToolbar),点下去的那颗「⋯」随之销毁,焦点掉到 body ——
 *     数字键(只认 .excalidraw 里的目标)和引擎快捷键(只听自己容器)就全哑了,键盘也没法再按一次收回。
 *     所以切换后把焦点交给新的「⋯」。
 *  精简条和整条工具胶囊长一个样:悬停提示「矩形 R · 2」走同一个 toolHint,选中底是同一块滑块(useToolThumb)。
 *  精简条单独成一个组件(CompactStrip),每次收起都重挂:滑块的「上一次落点」记在 hook 里,
 *  不重挂的话换了一块新的滑块节点却以为位置没变,就不给它写落点了。 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Ellipsis } from 'lucide-react'
import BoardToolbar, { LABEL_KEYS, activateTool, iconOf, isActive, toolHint, useToolThumb, type ToolRefs } from './BoardToolbar'
import { digitFor, getToolbarLayout, subscribeToolbarLayout, type ToolId } from './toolbarOrder'
import { registerMessages, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardUi } from './boardUi'

registerMessages({
  'boardtoolbar.more': { zh: '更多工具', en: 'More tools' },
})

/** 精简态的六颗,顺序即显示顺序(方案页 toolsMini)。 */
export const EMBED_TOOLS: readonly ToolId[] = ['selection', 'shape', 'line', 'freedraw', 'text', 'eraser']

export default function EmbedToolbar({
  api,
  ui,
  refs,
  open,
  onToggle,
}: {
  api: ExcalidrawImperativeAPI | null
  ui: BoardUi
  refs: ToolRefs
  open: boolean
  onToggle: () => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const moreRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    moreRef.current?.focus({ preventScroll: true })
  }, [open])
  if (!api) return null
  const hiddenOn = !EMBED_TOOLS.some((id) => isActive(id, ui, refs.pen.current))
  const more = t('boardtoolbar.more')
  // 「⋯」两态都接在同一条 .amx-toolbar 里(展开态经 BoardToolbar 的 trailing 槽),条的皮对两态一视同仁。
  // 它没有 data-tool,滑块不会落到它身上;亮起时的底由 board.css 末尾那块自己画。
  const tail = (
    <>
      <span className="amx-toolbar-sep" aria-hidden />
      <button
        ref={moreRef}
        type="button"
        className="amx-tool"
        data-more=""
        data-on={(!open && hiddenOn) || undefined}
        title={more}
        aria-label={more}
        aria-expanded={open}
        onClick={() => {
          refocus.current = true
          onToggle()
        }}
      >
        <Ellipsis size={17} />
      </button>
    </>
  )
  // 展开态不拖动排序(reorder={false}):窄卡片里会折行,拖错的顺序会存进全局、连整页白板的数字键一起改
  if (open) return <BoardToolbar api={api} ui={ui} refs={refs} trailing={tail} reorder={false} />
  return <CompactStrip api={api} ui={ui} refs={refs} tail={tail} />
}

function CompactStrip({
  api,
  ui,
  refs,
  tail,
}: {
  api: ExcalidrawImperativeAPI
  ui: BoardUi
  refs: ToolRefs
  tail: React.ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  const layout = useSyncExternalStore(subscribeToolbarLayout, getToolbarLayout, getToolbarLayout)
  const rootRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  useToolThumb(rootRef, thumbRef, true)
  const g = refs.group.current
  const pen = refs.pen.current
  return (
    <div className="amx-toolbar" ref={rootRef} data-embed="">
      <span className="amx-tool-thumb" ref={thumbRef} aria-hidden />
      {EMBED_TOOLS.map((id) => {
        const Icon = iconOf(id, g)
        const on = isActive(id, ui, pen)
        // 数字键照完整布局的中段(精简条里不连续,只进提示和 aria-keyshortcuts,同整条工具胶囊)
        const i = layout.mid.indexOf(id)
        const digit = i >= 0 ? digitFor(i) : null
        const label = t(LABEL_KEYS[id])
        const { title, keys } = toolHint(id, g, digit, label)
        return (
          <button
            key={id}
            type="button"
            data-tool={id}
            data-on={on || undefined}
            data-digit={digit ?? undefined}
            className="amx-tool"
            title={title}
            aria-label={label}
            aria-keyshortcuts={keys.join(' ') || undefined}
            aria-pressed={on}
            onClick={() => activateTool(id, api, refs)}
          >
            <Icon size={17} />
          </button>
        )
      })}
      {tail}
    </div>
  )
}
