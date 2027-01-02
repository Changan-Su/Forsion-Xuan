import { useLayoutEffect, useRef, useState } from 'react'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { CaptureUpdateAction } from './forkRuntime'
import { PENS, BOARD_PEN_ORDER, type PenType } from './pens'
import { applyPen, widthPatch, clearPen } from './PenRow'
import { toolbarActivation, type ToolRefs } from './BoardToolbar'
import { channelFor, type Channel } from './inkPalette'
import { z } from 'zod'
import type { CanvasProps } from './canvasTypes'

// Store per-tool values in the existing per-file patch channel. Never serialize
// the user's shared palette into a board, or apply a preset to selected elements.
const memory = z.strictObject({
  color: z.string().max(128),
  background: z.string().max(128).optional(),
  width: z.number().positive().max(100).optional(),
  round: z.boolean().optional(),
  nib: z.enum(BOARD_PEN_ORDER).optional(),
})
type Preset = z.infer<typeof memory>
export const widths = [0.25, 0.5, 1, 2, 4]
export function widthOf(s: AppState) {
  return (
    s.currentItemStrokeWidth ?? widths[['extraThin', 'thin', 'medium', 'bold', 'extraBold'].indexOf(s.currentItemStrokeWidthKey ?? '')]
  )
}
export function patch(api: ExcalidrawImperativeAPI, values: Partial<AppState>) {
  api.updateScene({ appState: values as Pick<AppState, keyof AppState>, captureUpdate: CaptureUpdateAction.NEVER })
}
export function useInk(
  api: ExcalidrawImperativeAPI | null,
  tool: string,
  refs: ToolRefs,
  initial: CanvasProps['initialTools'],
  save: CanvasProps['onSettings'],
) {
  const [menu, setMenu] = useState<'nib' | 'colors' | 'fill' | null>(null)
  const [{ presets, unreadable, legacy }] = useState(() => {
    const unreadable = new Set<Channel>()
    const legacy: Partial<Record<Channel, Preset>> = {}
    const p: Partial<Record<Channel, Preset>> = {}
    for (const id of ['pen', 'highlight', 'line', 'shape'] as const) {
      const raw = initial?.['ink_' + id]
      if (raw === undefined) continue
      const result = memory.safeParse(raw)
      if (result.success) {
        p[id] = result.data
        continue
      }
      // Keep valid siblings usable, but never overwrite an unknown or damaged record.
      unreadable.add(id)
      if (raw && typeof raw === 'object') {
        const valid = Object.entries(raw).filter(
          ([k, v]) => Object.hasOwn(memory.shape, k) && memory.shape[k as keyof Preset].safeParse(v).success,
        )
        p[id] = memory.safeParse(Object.fromEntries(valid)).data
      }
    }
    // Older files parked the pen while another tool was active. Copy the
    // validated snapshot before clearing it, and only migrate on a user switch.
    const { parked, active } = refs.pen.current
    if (parked && active) {
      const id = active === 'highlighter' ? 'highlight' : 'pen'
      if (!p[id] && !unreadable.has(id)) {
        const width =
          parked.currentItemStrokeWidth ??
          widths[['extraThin', 'thin', 'medium', 'bold', 'extraBold'].indexOf(parked.currentItemStrokeWidthKey ?? '')]
        const restored = memory.safeParse({
          color: parked.currentItemStrokeColor ?? PENS[active].strokeColor ?? '#1e1e1e',
          width,
          ...(id === 'highlight' ? { round: initial?.roundCap === true } : { nib: active }),
        })
        if (restored.success) legacy[id] = p[id] = restored.data
      }
    }
    return { presets: p, unreadable, legacy }
  })
  const pen = refs.pen.current
  const current = useRef<string | null>(null)
  const initialized = useRef(false)
  const key = useRef('')
  const [, refresh] = useState(0)
  function select(type: PenType) {
    if (!api) return
    const s = api.getAppState()
    const high = type === 'highlighter'
    const saved = high ? presets.highlight : presets.pen
    const color =
      saved?.color ??
      (high
        ? '#ffd43b'
        : s.activeTool.type === 'freedraw' && pen.active !== 'highlighter'
          ? s.currentItemStrokeColor
          : initial?.currentItemStrokeColor && !initial.pen && typeof initial.currentItemStrokeColor === 'string'
            ? initial.currentItemStrokeColor
            : '#1e1e1e')
    const base = PENS[type]
    const round = high && !!saved?.round
    const options = base.penOptions.options
    pen.active = type
    pen.parked = null
    pen.pending = s.activeTool.type !== 'freedraw'
    applyPen(
      {
        ...base,
        strokeColor: color,
        strokeWidth: saved?.width ?? (base.strokeWidth || 1),
        ...(high
          ? {
              backgroundColor: color,
              penOptions: {
                ...base.penOptions,
                options: { ...options, start: { ...options.start, cap: round }, end: { ...options.end, cap: round } },
              },
            }
          : {}),
      },
      api,
    )
    if (pen.pending) api.setActiveTool({ type: 'freedraw' }, toolbarActivation)
    setMenu(null)
    refresh((n) => n + 1)
  }
  const lastNib = () => (presets.pen?.nib && presets.pen.nib !== 'highlighter' ? presets.pen.nib : 'handwriting')
  useLayoutEffect(() => {
    refs.ink = (high) => {
      if (api?.getAppState().activeTool.type === 'freedraw' && high === (pen.active === 'highlighter'))
        setMenu((m) => (m === 'nib' ? null : 'nib'))
      else select(high ? 'highlighter' : lastNib())
    }
    return () => {
      delete refs.ink
    }
  })
  useLayoutEffect(() => {
    if (!api || api.getAppState().activeTool.type !== tool) return
    setMenu(null)
    const first = current.current === null
    if (!first)
      for (const id of ['highlight', 'pen'] as const) {
        if (legacy[id]) {
          save({ tools: { ['ink_' + id]: legacy[id] } })
          delete legacy[id]
        }
      }
    current.current = tool
    if (tool === 'freedraw') {
      if (!first && (!pen.active || pen.parked)) select(pen.active ?? lastNib())
      pen.pending = false
      return
    }
    if (first || pen.pending) return
    const id = channelFor(tool, false)
    const saved = id && presets[id]
    const st = api.getAppState()
    const old = st.resetCustomPen
    if (pen.active) clearPen(api, refs.pen)
    if (id)
      patch(api, {
        currentItemStrokeColor: saved?.color ?? '#1e1e1e',
        currentItemBackgroundColor: saved?.background ?? 'transparent',
        ...(old?.currentItemFillStyle ? { currentItemFillStyle: old.currentItemFillStyle } : {}),
      })
  }, [api, tool])
  function observe(st: AppState, opening = false) {
    if (st.newElement || st.editingTextElement || st.viewModeEnabled || pen.pending || st.activeTool.type !== current.current) return
    const id = channelFor(st.activeTool.type, pen.active === 'highlighter')
    if (!id || Object.keys(st.selectedElementIds).length) return
    const writing = id === 'pen' || id === 'highlight'
    const color = st.currentItemStrokeColor,
      background = st.currentItemBackgroundColor
    const width = widthOf(st),
      round = st.currentStrokeOptions?.options?.start?.cap
    const next = JSON.stringify([id, color, background, width, round, pen.active])
    if (key.current === next) return
    key.current = next
    refresh((n) => n + 1)
    const value: Preset = writing
      ? { color, width, ...(id === 'pen' ? { nib: pen.active ?? 'handwriting' } : { round: !!round }) }
      : { color, background }
    if (JSON.stringify(presets[id]) === JSON.stringify(value)) return
    presets[id] = value
    if (!opening && !unreadable.has(id)) save({ tools: { ['ink_' + id]: value } })
  }
  useLayoutEffect(() => {
    if (!api) return
    if (api.getAppState().activeTool.type === tool) {
      observe(api.getAppState(), !initialized.current)
      initialized.current = true
    }
    return api.onChange((_els, st) => observe(st))
  }, [api, tool, save])
  return { menu, setMenu, select }
}
