/** 四边「+」(外壳 B + D)。只在单选流程图节点(矩形 / 菱形 / 椭圆,没旋转、没锁)、松手、不在改字时出,
 *  挂在画布 `.excalidraw` 根里(净缩放 1),按包围盒四边外侧摆。
 *
 *  - 点一下 = 引擎的流程图快捷键(⌘ + 方向键,松开 ⌘ 提交):同款框 + 箭头,一次插入、一条撤销记录;
 *    然后在新框里开始改字。
 *  - 按住拖 = 从这条边的中点拉一支箭头:超过阈值切箭头工具,等引擎真切过去(setActiveTool 的状态在 setTimeout 里落),
 *    再往交互画布派发一个合成 pointerdown(沿用这次按下的真实 pointerId,引擎会对画布 setPointerCapture),
 *    之后真实的移动 / 抬起都归引擎:起点绑在原框上,松手落在别的框上就绑终点,画完工具回到选择。
 *    拖的这段逻辑挂在 window 上、不依赖那颗按钮(切工具会清掉选区,按钮随之卸下),但归本组件所有:它卸载就取消(见 pressPlus)。 */
import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { CaptureUpdateAction } from '../forkRuntime'
import { shellEngine, type FlowKey, type ShellEngine } from './engine'
import { pointerHeld, subscribePointerHeld } from './pointerHeld'
import { busy, sceneToLocal, selectionModel, type El, type St } from './selection'

registerMessages({
  'plus.right': { zh: '向右添加形状，拖动可连线', en: 'Add a shape to the right, or drag to draw an arrow' },
  'plus.left': { zh: '向左添加形状，拖动可连线', en: 'Add a shape to the left, or drag to draw an arrow' },
  'plus.up': { zh: '向上添加形状，拖动可连线', en: 'Add a shape above, or drag to draw an arrow' },
  'plus.down': { zh: '向下添加形状，拖动可连线', en: 'Add a shape below, or drag to draw an arrow' },
})

type Dir = 'up' | 'right' | 'down' | 'left'
const KEY: Record<Dir, string> = { right: 'ArrowRight', left: 'ArrowLeft', up: 'ArrowUp', down: 'ArrowDown' }
/** 离包围盒多远(px)。上边要让开引擎的旋转手柄(选框上方约 24–34px),所以更远;浮条再在它上面(FloatBar 的 GAP_PLUS)。 */
export const PLUS_SIDE = 28
export const PLUS_TOP = 48
const DRAG_PX = 4

type Box = { minX: number; minY: number; maxX: number; maxY: number }
type View = { scrollX: number; scrollY: number; zoom: number }

const keyEvent = (type: FlowKey['type'], key: string, mod: boolean): FlowKey => ({
  type, key, metaKey: mod, ctrlKey: mod, shiftKey: false, altKey: false, preventDefault() {},
})

const selectedIds = (api: ExcalidrawImperativeAPI): string[] => {
  const sel = api.getAppState().selectedElementIds
  return Object.keys(sel).filter((k) => sel[k])
}

/** 点一下:流程图建节点并选中,然后在新框里改字。
 *  选中新框是引擎排进 setState 的;同一事件里就改字,引擎按「当前选中的那个」找已有文字 —— 还是源框,
 *  源框带字时改的就是源框的标签(Codex 评审 P2)。所以等选区真的换成新框再改字;等不到(最多约半秒)、
 *  或选区已经去了别处,就不改字。 */
function addNode(api: ExcalidrawImperativeAPI, root: HTMLElement, engine: ShellEngine, dir: Dir): void {
  const source = selectedIds(api).join(',')
  const before = new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id))
  engine.flow(keyEvent('keydown', KEY[dir], true))
  engine.flow(keyEvent('keyup', 'Meta', false))
  const added = api.getSceneElements().filter((e) => !before.has(e.id))
  const node = added.find((e) => e.type === 'rectangle' || e.type === 'diamond' || e.type === 'ellipse')
  if (!node) return
  let frames = 0
  const edit = (): void => {
    if (!root.isConnected || api.getAppState().editingTextElement) return
    const ids = selectedIds(api).join(',')
    if (ids !== node.id) {
      if (ids === source && frames++ < 30) requestAnimationFrame(edit)
      return
    }
    const cur = api.getSceneElements().find((e) => e.id === node.id)
    if (cur) engine.editText({ sceneX: cur.x + cur.width / 2, sceneY: cur.y + cur.height / 2, container: cur })
  }
  requestAnimationFrame(edit)
}

/** 按下「+」之后的这一次手势,归白板所有:返回取消函数,PlusHandles 卸载(白板关掉 / 外壳收起)时调。
 *  - 没拖就松手 = 点一下(onClick)。
 *  - 拖过阈值 = 从边中点拉箭头(切箭头工具 → 等它落 → 合成按下),之后的移动 / 抬起都归引擎,这里的监听当场摘掉。
 *  - 拖过阈值、箭头还没起笔就松手 / 窗口失焦 / pointercancel / 卸载 = 取消:不当点击;已切到箭头的,
 *    工具还回选择、选区还回源框(切工具时引擎把它清了)。
 *  监听器只活到这次手势结束:鼠标的 pointerId 恒为 1,漏掉的抬起(在窗口外松开、切走窗口)若不收,
 *  下一次在任何地方按住拖都会被当成这次的拖动(Codex 评审 P2)。 */
function pressPlus(api: ExcalidrawImperativeAPI, root: HTMLElement, e: React.PointerEvent, from: { x: number; y: number }, onClick: () => void): () => void {
  const s = { x: e.clientX, y: e.clientY, id: e.pointerId, type: e.pointerType }
  const source = { ...api.getAppState().selectedElementIds }
  let phase: 'press' | 'drag' | 'done' = 'press'
  let timer = 0
  let frame = 0
  const off = (): void => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', end, true)
    window.removeEventListener('pointercancel', end, true)
    window.removeEventListener('blur', cancel)
    window.clearTimeout(timer)
    cancelAnimationFrame(frame)
  }
  function cancel(): void {
    if (phase === 'done') return
    const dragging = phase === 'drag'
    phase = 'done'
    off()
    if (!dragging || !root.isConnected) return
    api.setActiveTool({ type: 'selection' })
    // 引擎的切工具在 setTimeout 里落(先箭头、后选择,箭头那次清了选区):排在它们后面把源框选回来
    window.setTimeout(() => {
      if (root.isConnected) api.updateScene({ appState: { selectedElementIds: source } as never, captureUpdate: CaptureUpdateAction.NEVER })
    }, 0)
  }
  function end(ev: PointerEvent): void {
    if (ev.pointerId !== s.id) return
    if (phase === 'press' && ev.type === 'pointerup') {
      phase = 'done'
      off()
      onClick()
      return
    }
    cancel()
  }
  function move(ev: PointerEvent): void {
    if (ev.pointerId !== s.id || phase !== 'press') return
    // 主键已经不按着了:抬起漏掉了(比如在窗口外松开)
    if (!(ev.buttons & 1)) return cancel()
    if (Math.hypot(ev.clientX - s.x, ev.clientY - s.y) < DRAG_PX) return
    phase = 'drag'
    api.setActiveTool({ type: 'arrow' })
    const canvas = root.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas.interactive')
    let tries = 0
    const fire = (): void => {
      if (phase !== 'drag') return
      if (!canvas?.isConnected) return cancel()
      // 引擎的工具在 setTimeout 里才落;还没落就再等一帧(最多半秒),等不到就取消
      if (api.getAppState().activeTool.type !== 'arrow') {
        if (tries++ < 30) frame = requestAnimationFrame(fire)
        else cancel()
        return
      }
      phase = 'done'
      off()
      canvas.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true,
        pointerId: s.id, pointerType: s.type, isPrimary: true, button: 0, buttons: 1, pressure: 0.5,
        clientX: from.x, clientY: from.y,
      }))
    }
    timer = window.setTimeout(fire, 0)
  }
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', end, true)
  window.addEventListener('pointercancel', end, true)
  window.addEventListener('blur', cancel)
  return cancel
}

export default function PlusHandles({ api, root }: { api: ExcalidrawImperativeAPI; root: HTMLElement }): React.JSX.Element | null {
  const { t } = useI18n()
  const engine = shellEngine(api)
  const [box, setBox] = useState<{ b: Box; v: View } | null>(null)
  // 进行中的那次按下(取消函数)。按钮在拖动中会随选区清空而卸下,手势挂在这个组件上:它卸载 = 白板关了 / 外壳收了
  const gesture = useRef<(() => void) | null>(null)
  useEffect(() => () => gesture.current?.(), [])

  useEffect(() => {
    const read = (): void => {
      const st = api.getAppState() as unknown as St & { scrollX: number; scrollY: number; zoom: { value: number } }
      const single = !st.editingTextElement && st.activeTool.type === 'selection' && !busy(st, pointerHeld()) ? selectionModel(st, api.getSceneElementsIncludingDeleted() as unknown as El[], (els) => {
        const e = els[0]
        return [e.x, e.y, e.x + e.width, e.y + e.height]
      }) : null
      const next = single?.plus && single.single
        ? { b: { minX: single.bounds[0], minY: single.bounds[1], maxX: single.bounds[2], maxY: single.bounds[3] }, v: { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value } }
        : null
      setBox((cur) => {
        if (!cur || !next) return cur === next ? cur : next
        const same = cur.b.minX === next.b.minX && cur.b.minY === next.b.minY && cur.b.maxX === next.b.maxX && cur.b.maxY === next.b.maxY &&
          cur.v.scrollX === next.v.scrollX && cur.v.scrollY === next.v.scrollY && cur.v.zoom === next.v.zoom
        return same ? cur : next
      })
    }
    read()
    const offChange = api.onChange(read)
    const offScroll = api.onScrollChange(read)
    const offHeld = subscribePointerHeld(read)
    return () => {
      offChange()
      offScroll()
      offHeld()
    }
  }, [api])

  if (!engine || !box) return null
  const { b, v } = box
  const a = sceneToLocal(b.minX, b.minY, v)
  const z = sceneToLocal(b.maxX, b.maxY, v)
  const cx = (a.x + z.x) / 2
  const cy = (a.y + z.y) / 2
  const spots: Record<Dir, { left: number; top: number; edge: { x: number; y: number } }> = {
    right: { left: z.x + PLUS_SIDE, top: cy, edge: { x: z.x, y: cy } },
    left: { left: a.x - PLUS_SIDE, top: cy, edge: { x: a.x, y: cy } },
    up: { left: cx, top: a.y - PLUS_TOP, edge: { x: cx, y: a.y } },
    down: { left: cx, top: z.y + PLUS_SIDE, edge: { x: cx, y: z.y } },
  }
  return (
    <>
      {(Object.keys(spots) as Dir[]).map((dir) => {
        const p = spots[dir]
        return (
          <button
            key={dir}
            type="button"
            className="amx-plus"
            data-dir={dir}
            data-testid={`board-plus-${dir}`}
            title={t(`plus.${dir}`)}
            aria-label={t(`plus.${dir}`)}
            style={{ left: p.left, top: p.top }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.preventDefault()
              e.stopPropagation()
              // 边中点:画布根局部 px → 视口 px
              const r = root.getBoundingClientRect()
              const k = root.offsetWidth ? r.width / root.offsetWidth : 1
              gesture.current?.()
              gesture.current = pressPlus(api, root, e, { x: r.left + p.edge.x * k, y: r.top + p.edge.y * k }, () => addNode(api, root, engine, dir))
            }}
            // 键盘(Enter / 空格):点一下
            onClick={(e) => { if (e.detail === 0) addNode(api, root, engine, dir) }}
          >
            <Plus size={14} strokeWidth={2.25} />
          </button>
        )
      })}
    </>
  )
}
