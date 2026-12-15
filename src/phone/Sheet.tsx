/** 手机底部抽屉的壳(选中后的属性抽屉、「画布与纸张」抽屉共用)。照日历那次「移动端改成抽屉」的口径:
 *  贴底升起、半高、顶上一条抓手;下拉收起(抓手 / 抽屉顶那一条上往下拖过 48px,或点一下抓手)。
 *  抓手只管开合,不做改尺寸用的把手(「我替你定的细节」第 11 条)。
 *  挂在画布的 `.excalidraw` 根里(吃引擎 token 与主题桥),盖住底栏(工具岛 + 撤销那一排),收起后它们自己回来。
 *  进场 220ms 升起、退场 120ms 落下;「减少动态效果」下直接出现 / 消失(reducedMotion 由宿主给)。 */
import { useEffect, useRef, useState } from 'react'
import { reducedMotion, useI18n } from '@xuan/host'

/** 往下拖多少算「收起」(视口 px) */
const CLOSE_DRAG = 48
const LEAVE_MS = 120

export default function Sheet({ open, onClose, label, testId, page, panelRef, children }: {
  open: boolean
  onClose: () => void
  /** 读屏名 */
  label: string
  testId: string
  /** 抽屉里的分页(选中抽屉的 quick / full),写在 data-page 上给样式与仪器 */
  page?: string
  panelRef?: React.Ref<HTMLDivElement>
  children: React.ReactNode
}): React.JSX.Element | null {
  const { t } = useI18n()
  // 关上时先留一拍播退场(减少动态效果下不留)
  const [shown, setShown] = useState(open)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (open) {
      setShown(true)
      setLeaving(false)
      return
    }
    if (!shown) return
    if (reducedMotion()) {
      setShown(false)
      return
    }
    setLeaving(true)
    const id = window.setTimeout(() => {
      setShown(false)
      setLeaving(false)
    }, LEAVE_MS)
    return () => window.clearTimeout(id)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const drag = useRef<{ id: number; y: number } | null>(null)
  const [dy, setDy] = useState(0)
  if (!shown) return null
  const onDown = (e: React.PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return
    drag.current = { id: e.pointerId, y: e.clientY }
  }
  const onMove = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const moved = Math.max(0, e.clientY - d.y)
    // 真拖起来才抓指针:一按就抓的话 click 会落到抽屉头上,点抓手收不起来
    if (moved > 4 && !e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.setPointerCapture?.(e.pointerId)
    setDy(moved)
  }
  const onUp = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId) return
    const moved = e.clientY - d.y
    setDy(0)
    if (moved > CLOSE_DRAG) onClose()
  }
  return (
    <div
      ref={panelRef}
      className="amx-sheet"
      role="dialog"
      aria-label={label}
      data-testid={testId}
      data-page={page}
      data-leaving={leaving || undefined}
      style={dy ? { translate: `0 ${dy}px`, transition: 'none' } : undefined}
      // 抽屉里的点按不往下漏给画布(画布在 pointerdown 里会取消选区)
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="amx-sheet-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDy(0) }}>
        <button type="button" className="amx-sheet-grip" aria-label={t('phoneboard.collapse')} title={t('phoneboard.collapse')} onClick={onClose} />
      </div>
      <div className="amx-sheet-body">{children}</div>
    </div>
  )
}
