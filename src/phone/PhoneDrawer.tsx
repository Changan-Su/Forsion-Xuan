/** 手机选中后的属性抽屉(方案手机 B · 选中后;「我替你定的细节」第 11 条)。
 *
 *  何时升起:有选区、松手了(拖动 / 框选 / 新建 / 缩放旋转 / 改线条点 / 菜单与对话框开着时不升,同浮条的 busy;
 *  但引擎自己的取色弹层不算 —— 它们就开在抽屉「更多」页里)。改字时不升:软键盘占着底部。
 *  收起:下拉或点抓手。同一选区收起后不自己再升;**再点一下选中的东西**(轻点、没拖)就重新升起;换了选区照常升起。
 *
 *  两页:
 *   - quick(缺省):描边 / 填充 / 线宽三行(选区都支持的才出,多选只显示共同属性,同浮条的 selectionModel)+ 复制 / 删除 / 更多;
 *   - full(「更多 ›」):引擎的完整属性面板,经外壳补丁画进这一页(build/engine.cjs 手机档那条;容器登记同右栏属性的
 *     `__forsionBoardProps`),每种元素能改的一项不少。
 *  改值全走引擎动作(shellEngine.run),撤销照旧。底栏那排(撤销 / 重做 / 多点线收尾 finalize)不归抽屉管,一直在。
 *  没有外壳补丁的老引擎副本:不出抽屉,底栏照旧是引擎那排(画布按 shellEngine 判)。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Copy, Trash2 } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { getCommonBounds } from '../forkRuntime'
import { setPropsSlot, shellEngine } from '../shell/engine'
import { dotColor } from '../shell/FloatBar'
import { pointerHeld, subscribePointerHeld } from '../shell/pointerHeld'
import { hasSelection, sameModel, sceneToLocal, selectionModel, type BoundsOf, type El, type SelModel, type St } from '../shell/selection'
import { CaptureUpdateAction } from '../forkRuntime'
import Sheet from './Sheet'
import { drawerBusy, DRAWER_FILLS, DRAWER_STROKES, DRAWER_WIDTHS } from './drawerModel'

registerMessages({
  'phoneboard.drawer': { zh: '选区属性', en: 'Selection properties' },
  'phoneboard.stroke': { zh: '描边', en: 'Stroke' },
  'phoneboard.textColor': { zh: '颜色', en: 'Color' },
  'phoneboard.fill': { zh: '填充', en: 'Fill' },
  'phoneboard.width': { zh: '线宽', en: 'Width' },
  'phoneboard.more': { zh: '更多', en: 'More' },
  'phoneboard.back': { zh: '常用', en: 'Common' },
  'phoneboard.collapse': { zh: '收起', en: 'Collapse' },
})

/** 轻点:按下到抬起挪动不过这么多(px)、不过这么久(ms)。 */
const TAP_MOVE = 8
const TAP_MS = 450

export default function PhoneDrawer({ api, root, host, dark, onSlot }: {
  api: ExcalidrawImperativeAPI
  /** 画布的 `.excalidraw` 根:抽屉挂在这里 */
  root: HTMLElement
  /** `.amx-boardhost`:data-sel 打在它上面(有选区时底栏那排藏掉引擎自己的属性那一半,见 phone.css) */
  host: HTMLElement
  dark: boolean
  /** 「更多」页的引擎面板容器(登记完调;null = 撤了)。画布据此重渲一次,引擎底栏才会把面板 portal 过来。 */
  onSlot: (el: HTMLElement | null) => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const engine = shellEngine(api)
  const [model, setModel] = useState<SelModel | null>(null)
  /** 用户收起时的选区(ids);选区变了就不算 */
  const [collapsed, setCollapsed] = useState<string | null>(null)
  const collapsedRef = useRef(collapsed)
  collapsedRef.current = collapsed
  const [page, setPage] = useState<'quick' | 'full'>('quick')
  const modelRef = useRef(model)
  modelRef.current = model
  // 落下的那一拍(Sheet 的退场)里接着画上一份,别闪成空抽屉
  const lastModel = useRef<SelModel | null>(null)
  if (model) lastModel.current = model

  useEffect(() => {
    const read = (): void => {
      const st = api.getAppState() as unknown as St
      const sel = hasSelection(st) && !st.editingTextElement
      if (host.hasAttribute('data-sel') !== sel) host.toggleAttribute('data-sel', sel)
      const shown = root.isConnected && root.offsetWidth > 0
      const m = sel && shown && !drawerBusy(st, pointerHeld())
        ? selectionModel(st, api.getSceneElementsIncludingDeleted() as unknown as El[], getCommonBounds as unknown as BoundsOf)
        : null
      setModel((cur) => (sameModel(cur, m) ? cur : m))
      // 选区空了,或换成了别的一组(引擎可能在同一次提交里直接从 A 换到 B,中间看不到空选区):收起作废,
      // 下一次选中(哪怕又是 A)照常升起。拖动 / 弹层造成的暂时不出(m 为 null)不算换选区
      if (!hasSelection(st) || (m && collapsedRef.current !== null && m.ids !== collapsedRef.current)) setCollapsed((c) => (c === null ? c : null))
    }
    read()
    const offChange = api.onChange(read)
    const offHeld = subscribePointerHeld(read)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    ro?.observe(root)
    return () => {
      ro?.disconnect()
      offChange()
      offHeld()
      host.removeAttribute('data-sel')
    }
  }, [api, root, host])

  // 换了选区:回到常用页
  const ids = model?.ids ?? null
  useEffect(() => setPage('quick'), [ids])

  // 抽屉升起时盖住了选区(选中的东西在屏幕下半):把画布往上推,让选区露在抽屉上方。只在这一组选区第一次升起时推一次,
  // 之后用户自己平移就不再管;不进撤销栈。等选区抽屉挂上后再量它的高度。
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const nudged = useRef<string | null>(null)
  const open = !!model && model.ids !== collapsed
  useEffect(() => {
    if (!open || !ids || !panel || nudged.current === ids) return
    const id = requestAnimationFrame(() => {
      const m = modelRef.current
      const panelHeight = panel.offsetHeight
      if (!panelHeight || m?.ids !== ids) return
      nudged.current = ids
      const st = api.getAppState() as unknown as { scrollX: number; scrollY: number; zoom: { value: number } }
      const v = { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
      const top = sceneToLocal(m.bounds[0], m.bounds[1], v).y
      const bottom = sceneToLocal(m.bounds[2], m.bounds[3], v).y
      const room = root.clientHeight - panelHeight - 24 // 抽屉上沿再留一点
      const over = bottom - room
      if (over <= 0) return
      // 推上去之后选区上沿别顶出屏幕上边(选区比空出来的地方还高时,只推到上沿贴顶)
      const dy = Math.min(over, Math.max(0, top - 16))
      if (dy > 0) api.updateScene({ appState: { scrollY: st.scrollY - dy / v.zoom } as never, captureUpdate: CaptureUpdateAction.NEVER })
    })
    return () => cancelAnimationFrame(id)
  }, [open, ids, panel, api, root])

  // 收起后再点一下选中的东西 = 重新升起。等引擎处理完这一下(下一帧)再看选区还是不是那一组。
  useEffect(() => {
    if (!collapsed) return
    let down: { x: number; y: number; at: number; id: number } | null = null
    const onDown = (e: PointerEvent): void => {
      down = e.isPrimary ? { x: e.clientX, y: e.clientY, at: performance.now(), id: e.pointerId } : null
    }
    const onUp = (e: PointerEvent): void => {
      const d = down
      down = null
      if (!d || d.id !== e.pointerId || performance.now() - d.at > TAP_MS || Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_MOVE) return
      requestAnimationFrame(() => {
        if (modelRef.current?.ids === collapsed) setCollapsed(null)
      })
    }
    const canvas = root.querySelector('canvas.excalidraw__canvas.interactive') ?? root
    canvas.addEventListener('pointerdown', onDown as EventListener, true)
    window.addEventListener('pointerup', onUp, true)
    return () => {
      canvas.removeEventListener('pointerdown', onDown as EventListener, true)
      window.removeEventListener('pointerup', onUp, true)
    }
  }, [collapsed, root])

  // 「更多」页的容器:先登记(引擎下一次画底栏时问 __forsionBoardProps),再请画布重渲一次
  const slotRef = useCallback(
    (el: HTMLDivElement | null) => {
      const e = shellEngine(api)
      if (!e) return
      setPropsSlot(e.key, el)
      onSlot(el)
    },
    [api, onSlot],
  )

  if (!engine) return null
  const run = (name: string, value?: unknown): void => { engine.run(name, value) }
  const textOnly = (model ?? lastModel.current)?.single?.type === 'text'

  const swatches = (picks: readonly string[], cur: string | null | undefined, action: string, field: string, label: string): React.JSX.Element => (
    <div className="amx-drawer-row">
      <span className="amx-drawer-label">{label}</span>
      <div className="amx-drawer-swatches" role="radiogroup" aria-label={label}>
        {picks.map((c) => (
          <button key={c} type="button" className="amx-swatch" role="radio" aria-checked={cur === c} data-on={cur === c || undefined} data-value={c}
            title={c === 'transparent' ? t('floatbar.transparent') : c} aria-label={c === 'transparent' ? t('floatbar.transparent') : c}
            style={{ '--c': dotColor(c, dark) } as React.CSSProperties}
            onClick={() => run(action, { [field]: c })} />
        ))}
      </div>
    </div>
  )

  const shown = model ?? lastModel.current
  const body = !shown ? null : page === 'full' ? (
    <>
      <div className="amx-drawer-bar">
        <button type="button" className="amx-drawer-chip" data-act="back" onClick={() => setPage('quick')}>
          <ChevronLeft size={16} />
          <span>{t('phoneboard.back')}</span>
        </button>
      </div>
      <div className="amx-drawer-props">
        <div className="amx-props-slot" ref={slotRef} />
      </div>
    </>
  ) : (
    <>
      {shown.stroke !== undefined && swatches(DRAWER_STROKES, shown.stroke, 'changeStrokeColor', 'currentItemStrokeColor', t(textOnly ? 'phoneboard.textColor' : 'phoneboard.stroke'))}
      {shown.fill !== undefined && swatches(DRAWER_FILLS, shown.fill, 'changeBackgroundColor', 'currentItemBackgroundColor', t('phoneboard.fill'))}
      {shown.width !== undefined && (
        <div className="amx-drawer-row">
          <span className="amx-drawer-label">{t('phoneboard.width')}</span>
          <div className="amx-drawer-chips" role="radiogroup" aria-label={t('phoneboard.width')}>
            {DRAWER_WIDTHS.map((k) => (
              <button key={k} type="button" className="amx-drawer-chip" role="radio" aria-checked={shown.width === k} data-on={shown.width === k || undefined} data-value={k}
                onClick={() => run('changeStrokeWidth', k)}>
                {t(`floatbar.${k}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="amx-drawer-bar">
        <button type="button" className="amx-drawer-icon" data-act="duplicate" title={t('floatbar.duplicate')} aria-label={t('floatbar.duplicate')} onClick={() => run('duplicateSelection')}>
          <Copy size={18} />
        </button>
        <button type="button" className="amx-drawer-icon" data-act="delete" title={t('floatbar.delete')} aria-label={t('floatbar.delete')} onClick={() => run('deleteSelectedElements')}>
          <Trash2 size={18} />
        </button>
        <span className="amx-drawer-gap" />
        <button type="button" className="amx-drawer-chip" data-act="more" onClick={() => setPage('full')}>
          <span>{t('phoneboard.more')}</span>
          <ChevronRight size={16} />
        </button>
      </div>
    </>
  )
  return createPortal(
    <Sheet open={open} onClose={() => model && setCollapsed(model.ids)} label={t('phoneboard.drawer')} testId="board-phone-drawer" page={page} panelRef={setPanel}>
      {body}
    </Sheet>,
    root,
  )
}
