/** 手写笔输入补丁。引擎(fork 0.18.122)是预编译的 IIFE:
 *  build/copy-excalidraw-assets.cjs 拷副本时插入钩子(调 `globalThis.__forsionPenInput`),
 *  逻辑全在这里。钩子不在(老副本)= 引擎原样,不会报错。
 *
 *  ① 丢点:引擎把拖动中的 pointermove 按帧节流(throttleRAF 只留每帧最后一个),也不读
 *     getCoalescedEvents。安卓手写笔 ~240Hz、屏幕 60–120Hz → 一半到四分之三的采样被扔掉,
 *     写快了笔画发折、缩水。这里把每个事件连同它合并掉的采样都攒下来,自由画笔那一帧全加进去。
 *  ② 断笔:笔画进行中引擎收到**任何** pointerdown 都先把这一笔收掉(maybeCleanupAfterMissingPointerUp),
 *     手指按下还会把不足 10 点的笔画整笔删掉;**任何**指针抬起也会收笔(window pointerup 不认 pointerId)。
 *     笔模式下:笔在画时手指 / 手掌按下一概不交给引擎,笔画的移动 / 抬起只认这支笔。
 *  ③ 手掌先放:手掌按着时笔落下,引擎把两者凑成双指(gesture.pointers.size > 1)→ 笔画根本不开始,
 *     移动还会变成缩放。笔落下时把按着的手指从引擎的手势表里拿掉。
 *
 *  ④ 残留接触点:抬起丢失或取消落在画布外时，单笔可能被当成捏合。对照上游 #12704，
 *     新主指针清理上一支同类型的主指针，取消事件交给所属画布收尾。
 *     补收旧笔画保留已有采样，避免和新落点连起来。
 *
 *  ⑤ 手指写字:① 同样适用,每个采样都收。笔画写开以后(见 WRITING_*)再落下的接触当手掌,不交给引擎;
 *     还没写开就落下第二根手指 = 双指缩放,先前那根手指留下的点或短线从画板上拿掉。
 *     手掌先放、手指后写分不出来,仍按双指处理。
 *
 *  笔模式关掉时手指仍可画，②③ 不生效。
 */

import { finishOutline, liveSvgPath, recordAppend } from './ink/liveOutline'

type Ptr = { pointerId: number; pointerType: string }
/** 已换算成场景坐标的一个采样 */
type Sample = { x: number; y: number; pressure: number }
type BoardState = {
  penMode: boolean
  penDetected: boolean
  activeTool: { type: string }
  newElement?: { id: string; type: string } | null
  currentStrokeOptions?: { constantPressure?: boolean } | null
}
type Contact = Pick<PointerEvent, 'pointerType' | 'isPrimary'> & { editorId: string }
type Gesture = {
  pointers: Map<number, unknown>
  forsionContacts?: Map<number, Contact>
}
/** 引擎的 pointerDownState(每次按下新建一份);我们把这一笔的采样缓冲挂在它上面 */
type DownState = { fsSamples?: Sample[]; fsTouch?: boolean }
type Throttled = ((e: PointerEvent) => void) & { flush: () => void; cancel?: () => void }
type Freedraw = {
  x: number
  y: number
  points: readonly (readonly [number, number])[]
  pressures: readonly number[]
  simulatePressure: boolean
}
type SceneItem = { id: string; version: number }
/** 引擎的 App 实例里用到的三个成员 */
type Engine = {
  maybeCleanupAfterMissingPointerUp(e: unknown): void
  updateScene(data: { elements: readonly SceneItem[]; captureUpdate: 'NEVER' }): void
  scene: { getElementsIncludingDeleted(): readonly SceneItem[]; replaceAllElements(els: readonly SceneItem[]): void }
}
type ToScene = (e: { clientX: number; clientY: number }) => { x: number; y: number }

/** 正在画的那支笔;按着的手指(都是全局唯一的 pointerId,多块白板共用没问题) */
let penId: number | null = null
const touchIds = new Set<number>()
/** 正在写字的手指,按 pointerId 记:在哪块画板上、落点、时刻、离落点最远到过哪里(CSS px)、落下时宿主读过几次画面 */
type Finger = { app?: Engine; x: number; y: number; t: number; reach: number; reads: number }
const fingers = new Map<number, Finger>()

/** 捏合的两根手指几乎同时落下,落下前也不会走远。走出这么远,或者走了一小段又过了这么久,就是在写字。 */
const WRITING_REACH = 30
const WRITING_MIN_REACH = 10
const WRITING_MS = 200
const isWriting = (f: Finger, now: number): boolean =>
  f.reach >= WRITING_REACH || (f.reach >= WRITING_MIN_REACH && now - f.t >= WRITING_MS)

let reads = 0
/** 宿主读走了一份画面:正在画的那一笔从此可能已经在文件里、在别的设备上。 */
export const sceneRead = (): void => { reads++ }

/** 收掉还没写开的那一笔,再把它删掉。引擎自己只删不足 10 点的笔画;采样全收以后,手指停几十毫秒就过了 10 点。
 *  宿主没读过它就直接拿走:画笔工具下每次双指缩放都走这里,留标记等于每缩放一次就写一次盘、文件多一个元素。
 *  读过的要留删除标记,没有标记的话合并时会被加回来。标记要做成新对象交给 updateScene:NEVER 让它不进撤销历史,而引擎是拿它和画板上现有的那个比出改动的,就地改就比不出来了。 */
function dropNascentStroke(app: Engine, id: string, e: unknown, seen: boolean): void {
  app.maybeCleanupAfterMissingPointerUp(e)
  const elements = app.scene.getElementsIncludingDeleted()
  if (!elements.some((el) => el.id === id)) return
  if (!seen) return app.scene.replaceAllElements(elements.filter((el) => el.id !== id))
  const mark = { isDeleted: true, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }
  app.updateScene({
    elements: elements.map((el) => (el.id === id ? { ...el, ...mark, version: el.version + 1 } : el)),
    captureUpdate: 'NEVER',
  })
}

/** 笔模式下才拦手指。penDetected 为假 = 第一次见到笔,引擎这一下就会自己打开笔模式。 */
const penRules = (st: BoardState): boolean => st.penMode || !st.penDetected

/** 钩子 1:handleCanvasPointerDown 开头。返回 true = 这次按下不交给引擎。 */
export function down(e: Ptr & { timeStamp: number; isPrimary?: boolean; nativeEvent?: unknown }, st: BoardState, gesture: Gesture, app?: Engine): boolean {
  if (e.pointerType === 'touch') {
    if (penId !== null && st.penMode) return true // ②
    // 主触点 = 屏幕上没有别的手指:原来那根早就抬起了,只是抬起事件没到。引擎会补收它的笔画。
    if (e.isPrimary) fingers.clear()
    // ⑤ 只看写在这块画板上的手指
    const writer = [...fingers].find(([id, f]) => id !== e.pointerId && f.app === app)?.[1]
    if (writer && st.newElement?.type === 'freedraw') {
      if (isWriting(writer, e.timeStamp)) return true
      if (app) dropNascentStroke(app, st.newElement.id, e.nativeEvent, reads !== writer.reads)
    }
    touchIds.add(e.pointerId)
    return false
  }
  if (e.pointerType === 'pen' && penRules(st)) {
    for (const id of touchIds) {
      gesture.pointers.delete(id)
      gesture.forsionContacts?.delete(id)
    }
  }
  return false
}

/** 钩子 2:按下后建拖动监听的地方。笔按下、手指用自由画笔按下时,换成「只认这个指针 + 攒采样」的版本。 */
export function wrap<U extends (e: PointerEvent) => void>(
  move: Throttled,
  up: U,
  ds: DownState,
  e: Ptr & { clientX: number; clientY: number; timeStamp: number },
  st: BoardState,
  toScene: ToScene,
  app?: Engine,
): [Throttled, U] {
  const drawing = st.activeTool.type === 'freedraw'
  const touch = e.pointerType === 'touch'
  if (e.pointerType !== 'pen' && !(touch && drawing)) return [move, up]
  const pid = e.pointerId
  const writer: Finger | null = touch ? { app, x: e.clientX, y: e.clientY, t: e.timeStamp, reach: 0, reads } : null
  if (writer) fingers.set(pid, writer)
  else penId = pid
  const strict = touch || penRules(st)
  const buf: Sample[] | undefined = drawing ? [] : undefined
  ds.fsSamples = buf
  ds.fsTouch = touch
  let lastOwn: PointerEvent | null = null
  const m = ((ev: PointerEvent) => {
    if (ev.pointerId === pid) {
      lastOwn = ev
      if (writer) writer.reach = Math.max(writer.reach, Math.hypot(ev.clientX - writer.x, ev.clientY - writer.y))
      if (buf) {
        const all = ev.getCoalescedEvents?.()
        // 进缓冲时就换算:同一帧里视口要是动了(滚轮平移),攒到下一帧再算会把前面的点算偏
        for (const s of all?.length ? all : [ev]) buf.push({ ...toScene(s), pressure: s.pressure })
      }
    } else if (strict) return
    move(ev)
  }) as Throttled
  m.flush = () => move.flush()
  m.cancel = () => move.cancel?.()
  // 只拦别的指针**真的抬起**。上一笔的抬起丢了时,引擎在下一次按下补收笔(missingPointerEventCleanup),
  // 传的是新按下的事件或 null —— 必须放行,否则旧笔画的监听永远摘不掉;终点换成这个指针最后一个采样,
  // 别让笔画一条直线连到新按下的地方。
  const u = ((ev?: PointerEvent | null) => {
    const other = !!ev && ev.pointerId !== undefined && ev.pointerId !== pid
    if (other && strict && ev?.type === 'pointerup') return
    if (penId === pid) penId = null
    if (writer) fingers.delete(pid)
    // 引擎收笔时会把传进去的那个指针从手势表里删掉:手指要留着,它正要和新落下的那根一起缩放。
    up(((other && !touch && lastOwn) || ev) as PointerEvent)
  }) as U
  return [m, u]
}

/** 钩子 3:自由画笔追加点。undefined = 不是笔画,走引擎原逻辑;null = 没有新点;否则是要写进元素的字段。 */
export function freedraw(
  el: Freedraw,
  ds: DownState,
  st: BoardState,
): Pick<Freedraw, 'points' | 'pressures' | 'simulatePressure'> | null | undefined {
  const samples = ds.fsSamples
  if (!samples) return undefined
  if (!samples.length) return null
  const constant = !!st.currentStrokeOptions?.constantPressure
  // A real pen may start at 0.5, the value also sent by pressureless devices.
  // Keep the speed fallback until this stroke supplies a hardware pressure reading.
  // A finger has none: its stroke stays the way the engine started it.
  const promote = !ds.fsTouch && el.simulatePressure && samples.some(s => s.pressure > 0 && s.pressure !== 0.5)
  const simulatePressure = el.simulatePressure && !promote
  const points = [...el.points]
  const pressures = promote ? Array<number>(points.length).fill(0.5) : [...el.pressures]
  let changed = promote
  for (const s of samples) {
    const dx = s.x - el.x
    const dy = s.y - el.y
    const last = points[points.length - 1]
    const pressure = constant ? 1 : s.pressure
    if (last && last[0] === dx && last[1] === dy) {
      if (!simulatePressure && pressures[pressures.length - 1] !== pressure) {
        pressures[pressures.length - 1] = pressure
        changed = true
      }
      continue
    }
    points.push([dx, dy])
    if (!simulatePressure) pressures.push(pressure)
    changed = true
  }
  samples.length = 0
  if (!changed) return null
  // The fork keeps the old array on pressure-only mutations.
  const next = { points: points.length === el.points.length ? el.points : points, pressures, simulatePressure }
  recordAppend(el, next)
  return next
}

/** 主指针在同一输入类型中唯一。ID 换了就可以清掉旧主指针，同时保留真正的双指接触。 */
function trackContact(
  gesture: Gesture,
  e: Ptr & Pick<PointerEvent, 'isPrimary'>,
  editorId: string,
  remove: (id: number) => void,
): void {
  const contacts = (gesture.forsionContacts ??= new Map())
  if (e.isPrimary && e.pointerType) {
    for (const [id, contact] of contacts) {
      if (id !== e.pointerId && contact.isPrimary && contact.pointerType === e.pointerType) remove(id)
    }
  }
  contacts.set(e.pointerId, { pointerType: e.pointerType, isPrimary: e.isPrimary, editorId })
}

function ownsContact(gesture: Gesture, id: number, editorId: string): boolean {
  return gesture.forsionContacts?.get(id)?.editorId === editorId
}

/** 最后一根手指抬起时，笔仍可能在写，保留笔的接触记录。 */
function endTouches(gesture: Gesture, remove: (id: number) => void): void {
  if (!gesture.forsionContacts) return
  for (const [id, contact] of gesture.forsionContacts) {
    if (contact.pointerType === 'touch') remove(id)
  }
}

/** undefined 让引擎计算真实抬笔的末点。取消或补收时，已有笔画无需追加点，单点需要补出极短的点状笔迹。 */
function finishStroke(el: Freedraw, e: PointerEvent, pointerId: number, toScene?: ToScene) {
  finishOutline(el)
  if (e.type === 'pointerup' && e.pointerId === pointerId) {
    if (e.pointerType === 'pen' && el.points.length > 1 && toScene) {
      const end = toScene(e)
      const last = el.points[el.points.length - 1]
      // A stationary lift reports zero pressure. Duplicating that vertex puts
      // an artificial pinch at the end of a short hook.
      if (end.x - el.x === last[0] && end.y - el.y === last[1]) {
        // The fork expands exactly two points with a 2D interpolation that drops
        // the second pressure. Give a one-move flick a third, measured sample.
        if (el.points.length === 2 && !el.simulatePressure) {
          return { points: [...el.points, last], pressures: [...el.pressures, el.pressures[1]] }
        }
        return null
      }
    }
    return undefined
  }
  if (el.points.length !== 1) return null
  const [x, y] = el.points[0]
  return {
    points: [...el.points, [x + 0.0001, y + 0.0001]],
    pressures: el.simulatePressure ? [] : [...el.pressures, el.pressures[0]],
  }
}

/** 抬起 / 取消在 window 捕获阶段记账(先于引擎自己的监听,引擎有时根本没挂监听) */
const release = (e: PointerEvent): void => {
  touchIds.delete(e.pointerId)
  if (e.pointerId === penId) penId = null
  fingers.delete(e.pointerId)
}

export function installPenInput(): void {
  ;(globalThis as Record<string, unknown>).__forsionPenInput = { down, wrap, freedraw, trackContact, ownsContact, endTouches, finishStroke, finishOutline, liveSvgPath }
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
}
