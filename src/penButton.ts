/** The buttons on an Android stylus. A short press switches to the button's tool and the next one switches back; a hold, or
 *  a press the pen wrote with, lasts only until the release.
 *
 *  Presses arrive two ways. The Android shell reads them from the system and sends BUTTON_EVENT (Genesis,
 *  mobile/src/penButton.ts): only it sees a press while the pen is away from the screen and the pens that report a button
 *  as a key. In a plain browser the pen's own pointer events carry them, so there a press counts while the pen touches or
 *  hovers. Other systems keep their own meaning for the button (Windows: right click).
 *
 *  A tool never changes under a stroke: what happens while the pen is down takes effect at the lift. */
import type { PenAction, PenButtonId } from './penButtonPrefs'
import { getPenButtons, notePenButton } from './penButtonPrefs'

/** `detail` = { id: 'primary' | 'secondary', down: boolean }; the sender ignores the return value. */
export const BUTTON_EVENT = 'forsion:penbutton'
/** To the shell, `detail` = { on: boolean }: a board is open and takes the presses. Without one a pen's key stays a key. */
export const WANT_EVENT = 'forsion:penbutton-want'
const want = (on: boolean): void => { window.dispatchEvent(new CustomEvent(WANT_EVENT, { detail: { on } })) }
/** A press shorter than this is a tap. */
export const HOLD_MS = 400

/** Enough to put a tool back exactly. */
export interface ToolNow { id: string; restore: unknown }
export interface PenBoard {
  now(): ToolNow
  /** One of the button's tools, or the pen. */
  use(id: 'eraser' | 'selection' | 'hand' | 'highlighter' | 'freedraw'): void
  back(to: ToolNow): void
  undo(): void
}

interface Press {
  id: PenButtonId
  at: number
  /** The pen touched the board while the button was held. */
  used: boolean
  /** This press changed the tool. */
  switched: boolean
}

/** Pure part: presses in, tool changes out. `board` is read at every step, since a page turn swaps the board. */
export function createPenButtons(board: () => PenBoard | null, actionOf: (id: PenButtonId) => PenAction, clock: () => number = () => performance.now()): {
  press(id: PenButtonId, down: boolean): void
  contact(down: boolean): void
  held(): PenButtonId | null
  /** Forgets the press. With a board, first takes back what a button still held had switched to. */
  reset(on?: PenBoard): void
} {
  let held: Press | null = null
  let from: { to: string; tool: ToolNow } | null = null
  let touching = false
  let later: (() => void)[] = []
  const soon = (run: () => void): void => { if (touching) later.push(run); else run() }

  const back = (target: string, b = board()): void => {
    const origin = from
    from = null
    // The user picked another tool since: that choice stands.
    if (!b || b.now().id !== target) return
    if (origin?.to === target) b.back(origin.tool)
    else b.use('freedraw')
  }
  const down = (id: PenButtonId): void => {
    const press: Press = { id, at: clock(), used: false, switched: false }
    held = press
    soon(() => {
      const action = actionOf(id)
      const b = board()
      if (!b || action === 'none') return
      if (action === 'undo') return b.undo()
      const now = b.now()
      if (now.id === action) return
      // From one button's tool to the other's: still return to where the user started.
      from = { to: action, tool: from && now.id === from.to ? from.tool : now }
      press.switched = true
      b.use(action)
    })
  }
  const up = (): void => {
    const press = held
    held = null
    if (!press) return
    const long = clock() - press.at >= HOLD_MS
    soon(() => {
      const action = actionOf(press.id)
      if (action === 'undo' || action === 'none') return
      const tap = !long && !press.used
      // A tap that switched stays; a tap on the tool already in hand goes back. A hold always ends where it began.
      if (tap !== press.switched) back(action)
    })
  }
  return {
    press(id, isDown) {
      if (isDown) {
        if (held?.id === id) return
        if (held) up() // the other button took over; some pens never report the first release
        down(id)
      } else if (held?.id === id) up()
    },
    contact(isDown) {
      touching = isDown
      if (isDown) {
        if (held) held.used = true
        return
      }
      const run = later
      later = []
      for (const f of run) f()
    },
    held: () => held?.id ?? null,
    reset(on) {
      const press = held
      held = null
      touching = false
      later = []
      if (on && press?.switched) back(actionOf(press.id), on)
    },
  }
}

/** Longest a stroke waits for the engine to take the tool. */
const SWITCH_MS = 100
/** The engine takes a new tool a few tasks after it is asked to. Until then `now` answers with the tool asked for, and a
 *  stroke handed on would still use the old one: `settled` is false. */
export function followTool(board: PenBoard, clock: () => number = () => performance.now()): PenBoard & { settled(): boolean } {
  let asked: { was: string; tool: ToolNow; at: number } | null = null
  const pending = (): ToolNow | null => {
    if (asked && (board.now().id !== asked.was || clock() - asked.at >= SWITCH_MS)) asked = null
    return asked?.tool ?? null
  }
  const ask = (tool: ToolNow): void => {
    const was = board.now().id
    asked = was === tool.id ? null : { was, tool, at: clock() }
  }
  return {
    now: () => pending() ?? board.now(),
    use(id) { ask({ id, restore: id }); board.use(id) },
    back(to) { ask(to); board.back(to) },
    undo: () => board.undo(),
    settled: () => !pending(),
  }
}

interface Mounted { host: HTMLElement; board: PenBoard; writable: () => boolean }
/** Last touched at the end: with several boards open the press belongs to the one the pen was at. */
const mounted: Mounted[] = []
const current = (): PenBoard | null => {
  for (let i = mounted.length - 1; i >= 0; i--) if (mounted[i].writable() && mounted[i].host.offsetWidth) return mounted[i].board
  return null
}
const buttons = createPenButtons(current, (id) => getPenButtons()[id])
const isAndroid = (): boolean => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

/** The shell has reported a press: it sees them all, so the pointer events no longer decide. */
let native = false
function onNative(e: Event): void {
  const d = (e as CustomEvent<{ id?: unknown; down?: unknown }>).detail
  if ((d?.id !== 'primary' && d?.id !== 'secondary') || typeof d.down !== 'boolean') return
  native = true
  notePenButton()
  buttons.press(d.id, d.down)
}
/** What a pen's pointer event says about its buttons. */
const bits = (e: PointerEvent): PenButtonId | null => (e.buttons & 2 ? 'primary' : e.buttons & 4 ? 'secondary' : null)

/** The tool in hand is only borrowed while a button is held: it is not the one to remember for this file. */
export const penButtonHeld = (): boolean => buttons.held() !== null

/** Listens on one board. Returns the uninstall. */
export function installPenButtons(host: HTMLElement, engine: PenBoard, writable: () => boolean): () => void {
  if (!isAndroid()) return () => {}
  const board = followTool(engine)
  const me: Mounted = { host, board, writable }
  if (!mounted.length) {
    window.addEventListener(BUTTON_EVENT, onNative)
    want(true)
  }
  mounted.push(me)
  let pen: number | null = null
  let sending = false
  /** This contact began with a button. */
  let withButton = false

  const read = (e: PointerEvent): void => {
    if (e.pointerType !== 'pen') return
    const [now, held] = [bits(e), buttons.held()]
    // The shell sees every press; its message may still be on its way when the tip lands with the button held.
    if (now === held || (native && (!now || held || e.type !== 'pointerdown'))) return
    if (now) notePenButton()
    buttons.press((now ?? held)!, !!now)
  }
  const onDown = (e: PointerEvent): void => {
    if (sending || e.pointerType !== 'pen') return
    mounted.push(...mounted.splice(mounted.indexOf(me), 1))
    read(e)
    const plain = e.button === 0
    if (!plain && e.button !== 2 && e.button !== 1) return // the eraser end is the engine's own
    const canvas = e.target instanceof HTMLCanvasElement ? e.target : null
    if (!plain && !canvas) return
    pen = e.pointerId
    withButton = !plain || buttons.held() !== null
    buttons.contact(true)
    // A tip that lands with a button held arrives as a right or middle click, which the engine ignores or pans with. Hand
    // it on as a plain one, unless the user turned the button off. A plain one waits too while the tool is changing.
    const ours = !plain && getPenButtons()[e.button === 2 ? 'primary' : 'secondary'] !== 'none'
    if (!canvas || (!ours && (!plain || board.settled()))) return
    e.stopImmediatePropagation()
    e.preventDefault()
    const { pointerId, pointerType, isPrimary, clientX, clientY, screenX, screenY, width, height, pressure, tiltX, tiltY } = e
    const send = (): void => {
      if (pen !== pointerId) return // lifted already
      if (!board.settled()) return void setTimeout(send, 0)
      sending = true
      try {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary, clientX, clientY, screenX, screenY, width, height, pressure, tiltX, tiltY, button: 0, buttons: 1 }))
      } finally {
        sending = false
      }
    }
    send()
  }
  const onMove = (e: PointerEvent): void => read(e)
  const onEnd = (e: PointerEvent): void => {
    if (e.pointerId !== pen) return
    pen = null
    // After the engine has closed the stroke: it listens on the window too.
    setTimeout(() => {
      if (pen === null) buttons.contact(false)
    }, 0)
    read(e)
  }
  const onMenu = (e: MouseEvent): void => {
    if ((e as PointerEvent).pointerType !== 'pen' && pen === null) return
    // Only the menu a button asks for. Holding the tip still opens it as it does with a finger.
    const id = buttons.held() ?? 'primary'
    if ((e.button !== 2 && !buttons.held() && !withButton) || getPenButtons()[id] === 'none' || !(e.target instanceof HTMLCanvasElement)) return
    e.preventDefault()
    e.stopPropagation()
  }
  host.addEventListener('pointerdown', onDown, true)
  host.addEventListener('pointermove', onMove, true)
  host.addEventListener('contextmenu', onMenu, true)
  window.addEventListener('pointerup', onEnd, true)
  window.addEventListener('pointercancel', onEnd, true)
  return () => {
    mounted.splice(mounted.indexOf(me), 1)
    if (pen !== null) buttons.contact(false)
    if (!mounted.length) {
      window.removeEventListener(BUTTON_EVENT, onNative)
      want(false)
      buttons.reset(board)
    }
    host.removeEventListener('pointerdown', onDown, true)
    host.removeEventListener('pointermove', onMove, true)
    host.removeEventListener('contextmenu', onMenu, true)
    window.removeEventListener('pointerup', onEnd, true)
    window.removeEventListener('pointercancel', onEnd, true)
  }
}
