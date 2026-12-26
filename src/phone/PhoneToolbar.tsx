/** 手机底部工具岛(方案手机 B):一条 8 格 —— 选择、抓手、形状、线、画笔、文字、橡皮、「⋯」。
 *  少用的(保持工具选中、荧光笔、画框、激光笔,见过笔的设备再加「笔模式」开关)进最后一格「⋯」:点开在岛上方弹一小条,
 *  选一颗就收。当前工具在「⋯」里时「⋯」亮起(当前工具不能从界面上消失,同嵌入精简条 EmbedToolbar 的判据)。
 *  不拖动排序、不出数字键提示(手机没有键盘);顺序固定,不读工具栏的全局顺序。
 *  ⚠️ 「⋯」开没开由画布持有(open / onToggle):本组件 portal 进引擎的 `.App-toolbar`,引擎重挂那块 DOM 时会卸载重建。 */
import { useEffect, useRef } from 'react'
import { Ellipsis, Lasso, PenLine } from 'lucide-react'
import { LABEL_KEYS, activateTool, iconOf, isActive, useToolThumb, type ToolRefs } from '../BoardToolbar'
import type { ToolId } from '../toolbarOrder'
import { useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardUi } from '../boardUi'

/** 岛上的七颗,顺序即显示顺序(方案页手机 B)。 */
export const PHONE_TOOLS: readonly ToolId[] = ['selection', 'hand', 'shape', 'line', 'freedraw', 'text', 'eraser']
/** 「⋯」里的。 */
export const PHONE_MORE: readonly ToolId[] = ['lock', 'highlighter', 'frame', 'laser']

/** 岛上这一格此刻亮不亮。手机档引擎的选择工具缺省是套索(笔一落也会切过去):「选择」那一格对两者都亮,图标跟着换。 */
export function phoneToolOn(id: ToolId, ui: BoardUi, pen: Parameters<typeof isActive>[2]): boolean {
  return isActive(id, ui, pen) || (id === 'selection' && ui.tool === 'lasso')
}

export default function PhoneToolbar({ api, ui, refs, open, onToggle, onPen, extra }: {
  api: ExcalidrawImperativeAPI | null
  ui: BoardUi
  refs: ToolRefs
  open: boolean
  onToggle: (open: boolean) => void
  /** 「笔模式」开关(只在见过笔的设备上出) */
  onPen: () => void
  /** 「⋯」里多出来的一颗(笔记本的放大书写)。 */
  extra?: React.ReactNode
}): React.JSX.Element | null {
  const { t } = useI18n()
  const rootRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  useToolThumb(rootRef, thumbRef, !!api)
  // 点在岛外收起「⋯」(岛自己的按钮各自处理)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent): void => {
      if (rootRef.current?.contains(e.target as Node)) return
      onToggle(false)
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [open, onToggle])
  if (!api) return null
  const g = refs.group.current
  const pen = refs.pen.current
  const hiddenOn = !PHONE_TOOLS.some((id) => phoneToolOn(id, ui, pen))
  const more = t('boardtoolbar.more')
  // 「⋯」里的那几颗不带 data-tool:岛的选中滑块(useToolThumb)只认岛上那七颗,「⋯」里的亮时由「⋯」替它亮
  const button = (id: ToolId, after?: () => void): React.JSX.Element => {
    const Icon = id === 'selection' && ui.tool === 'lasso' ? Lasso : iconOf(id, g)
    const on = phoneToolOn(id, ui, pen)
    const label = t(LABEL_KEYS[id])
    return (
      <button
        key={id}
        type="button"
        data-tool={after ? undefined : id}
        data-more-tool={after ? id : undefined}
        data-on={on || undefined}
        className="amx-tool"
        title={label}
        aria-label={label}
        aria-pressed={on}
        onClick={() => {
          activateTool(id, api, refs)
          after?.()
        }}
      >
        <Icon size={18} />
      </button>
    )
  }
  return (
    <div className="amx-toolbar" ref={rootRef} data-phone="">
      <span className="amx-tool-thumb" ref={thumbRef} aria-hidden />
      {PHONE_TOOLS.map((id) => button(id))}
      <button
        type="button"
        className="amx-tool"
        data-more=""
        data-on={(!open && hiddenOn) || undefined}
        title={more}
        aria-label={more}
        aria-expanded={open}
        onClick={() => onToggle(!open)}
      >
        <Ellipsis size={18} />
      </button>
      {open && (
        <div className="amx-phone-more" role="menu" aria-label={more}>
          {PHONE_MORE.map((id) => button(id, () => onToggle(false)))}
          {extra && <span style={{ display: 'contents' }} onClick={() => onToggle(false)}>{extra}</span>}
          {ui.penDetected && (
              <button
                type="button"
                className="amx-tool"
                data-more-tool="pen"
                data-on={ui.pen || undefined}
                title={t('boardview.pen')}
                aria-label={t('boardview.pen')}
                aria-pressed={ui.pen}
                onClick={() => {
                  onPen()
                  onToggle(false)
                }}
              >
                <PenLine size={18} />
              </button>
          )}
        </div>
      )}
    </div>
  )
}
