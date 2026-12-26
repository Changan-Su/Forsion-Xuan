/** 手写优先的侧边笔盒(方案手机 C 的笔盒,「我替你定的细节」第 12 条):笔模式开着时出,竖在左侧 ——
 *  画笔、荧光笔、橡皮、套索,一道分隔,三支常用色。底部右侧一颗「手指平移」:笔模式下单指平移(引擎 penModeSingleFingerPanning),
 *  点它 = 关掉笔模式,回到底部工具岛(方案手机 B)。只有手指的设备永远不出(引擎只在见过笔之后才有笔模式)。
 *  挂在画布的 `.excalidraw` 根里;底部工具岛此时藏起(phone.css,看宿主上的 data-penbox)。 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Hand, Lasso } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { LABEL_KEYS, activateTool, iconOf, isActive, type ToolRefs } from '../BoardToolbar'
import { shellEngine } from '../shell/engine'
import { dotColor } from '../shell/FloatBar'
import type { BoardUi } from '../boardUi'

registerMessages({
  'phoneboard.penBox': { zh: '笔盒', en: 'Pen box' },
  'phoneboard.lasso': { zh: '套索', en: 'Lasso' },
  'phoneboard.fingerPan': { zh: '手指平移', en: 'Finger pans' },
  'phoneboard.fingerPanTip': { zh: '笔模式开着：单指移动画布，双指缩放。点一下关掉笔模式', en: 'Pen mode is on: one finger moves the canvas, two fingers zoom. Tap to turn pen mode off' },
})

/** 笔盒里的三支色:黑、红、蓝(方案图 C)。 */
export const PEN_COLORS = ['#1e1e1e', '#e03131', '#1971c2'] as const

export default function PenBox({ api, root, ui, refs, dark, onPenOff, extra }: {
  api: ExcalidrawImperativeAPI
  root: HTMLElement
  ui: BoardUi
  refs: ToolRefs
  dark: boolean
  onPenOff: () => void
  /** 接在套索后面的一颗(笔记本的放大书写)。 */
  extra?: React.ReactNode
}): React.JSX.Element {
  const { t } = useI18n()
  // 当前描边色:不在画布那片 BoardUi 里(画一笔每帧都来,这里只在值变时重渲)
  const [color, setColor] = useState(() => api.getAppState().currentItemStrokeColor)
  useEffect(() => api.onChange((_els, st) => setColor((c) => (c === st.currentItemStrokeColor ? c : st.currentItemStrokeColor))), [api])
  const pen = refs.pen.current
  const g = refs.group.current
  const tool = (id: 'freedraw' | 'highlighter' | 'eraser'): React.JSX.Element => {
    const Icon = iconOf(id, g)
    const on = isActive(id, ui, pen)
    const label = t(LABEL_KEYS[id])
    return (
      <button key={id} type="button" className="amx-tool" data-pen-tool={id} data-on={on || undefined} title={label} aria-label={label} aria-pressed={on}
        onClick={() => activateTool(id, api, refs)}>
        <Icon size={18} />
      </button>
    )
  }
  const lassoOn = ui.tool === 'lasso'
  const engine = shellEngine(api)
  return createPortal(
    <>
      <div className="amx-penbox" role="toolbar" aria-orientation="vertical" aria-label={t('phoneboard.penBox')} data-testid="board-penbox"
        onPointerDown={(e) => e.stopPropagation()}>
        {tool('freedraw')}
        {tool('highlighter')}
        {tool('eraser')}
        <button type="button" className="amx-tool" data-pen-tool="lasso" data-on={lassoOn || undefined} title={t('phoneboard.lasso')} aria-label={t('phoneboard.lasso')} aria-pressed={lassoOn}
          onClick={() => api.setActiveTool({ type: 'lasso' } as Parameters<ExcalidrawImperativeAPI['setActiveTool']>[0])}>
          <Lasso size={18} />
        </button>
        {extra}
        {engine && ui.tool !== 'freedraw' && (
          <>
            <span className="amx-penbox-sep" aria-hidden />
            {PEN_COLORS.map((c) => (
              <button key={c} type="button" className="amx-swatch" data-value={c} data-on={color === c || undefined} aria-pressed={color === c} title={c} aria-label={c}
                style={{ '--c': dotColor(c, dark) } as React.CSSProperties}
                onClick={() => engine.run('changeStrokeColor', { currentItemStrokeColor: c })} />
            ))}
          </>
        )}
      </div>
      <button type="button" className="amx-fingerpan" data-testid="board-fingerpan" aria-pressed="true" title={t('phoneboard.fingerPanTip')}
        onPointerDown={(e) => e.stopPropagation()} onClick={onPenOff}>
        <Hand size={14} />
        <span>{t('phoneboard.fingerPan')}</span>
      </button>
    </>,
    root,
  )
}
