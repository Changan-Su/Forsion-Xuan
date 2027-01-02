/** What the stylus buttons do. Kept on the device, not in the board file: the pen belongs to the device. */
import { useSyncExternalStore } from 'react'

export type PenButtonId = 'primary' | 'secondary'
export const PEN_ACTIONS = ['eraser', 'selection', 'hand', 'highlighter', 'undo', 'none'] as const
export type PenAction = (typeof PEN_ACTIONS)[number]
export type PenButtons = Record<PenButtonId, PenAction>

/** JSON of the buttons the user set; a button left alone is absent, so a later default reaches it. */
const KEY = 'amx.penButtons'
const SEEN = 'amx.penButtonSeen'
/** Same window: the settings page (main.js) writes KEY and sends this; `storage` only fires in other windows. */
export const PEN_BUTTONS_EVENT = 'xuan:pen-buttons'
export const PEN_BUTTON_DEFAULTS: PenButtons = { primary: 'eraser', secondary: 'undo' }

export function readPenButtons(raw: string | null): Partial<PenButtons> {
  try {
    const v = JSON.parse(raw ?? '{}') as Record<string, unknown> | null
    const out: Partial<PenButtons> = {}
    for (const id of ['primary', 'secondary'] as const) if ((PEN_ACTIONS as readonly unknown[]).includes(v?.[id])) out[id] = v![id] as PenAction
    return out
  } catch {
    return {}
  }
}

const subs = new Set<() => void>()
let chosen: Partial<PenButtons> | null = null
let now: PenButtons | null = null
let seen: boolean | null = null
const load = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const save = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* not stored: the choice still holds for this session */
  }
}
const tell = (): void => { for (const f of subs) f() }

export function getPenButtons(): PenButtons {
  chosen ??= readPenButtons(load(KEY))
  return (now ??= { ...PEN_BUTTON_DEFAULTS, ...chosen })
}
export function setPenButton(id: PenButtonId, action: PenAction): void {
  getPenButtons()
  chosen = { ...chosen, [id]: action }
  now = null
  save(KEY, JSON.stringify(chosen))
  tell()
  window.dispatchEvent(new CustomEvent(PEN_BUTTONS_EVENT, { detail: chosen }))
}
/** A press arrived once: this device's pen has a button worth a settings row. */
export function notePenButton(): void {
  if (penButtonSeen()) return
  seen = true
  save(SEEN, '1')
  tell()
}
export const penButtonSeen = (): boolean => (seen ??= load(SEEN) === '1')

const subscribe = (f: () => void): (() => void) => { subs.add(f); return () => subs.delete(f) }
export const usePenButtons = (): PenButtons => useSyncExternalStore(subscribe, getPenButtons, getPenButtons)

if (typeof window !== 'undefined') {
  const reread = (v: Partial<PenButtons> | null): void => {
    chosen = v
    now = null
    tell()
  }
  window.addEventListener('storage', (e) => { if (e.key === KEY) reread(null) })
  window.addEventListener(PEN_BUTTONS_EVENT, (e) => {
    const v = (e as CustomEvent<unknown>).detail
    if (v !== chosen) reread(readPenButtons(JSON.stringify(v ?? {})))
  })
}
