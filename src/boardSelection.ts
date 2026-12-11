/** The selection handed to the host by the right-click "Send to Tangu" item (agentMenu.tsx). Pure: no engine, no DOM,
 *  so test/selection.test.cjs runs it in node. */
import type { BoardSelectionElement, BoardSelectionRef } from './canvasTypes'

/** The scene element fields read here (engine elements carry many more). */
export interface SelectableElement {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  angle?: number
  isDeleted?: boolean
  text?: string
  originalText?: string
  containerId?: string | null
  boundElements?: readonly { id: string; type: string }[] | null
  name?: string | null
  points?: readonly (readonly [number, number])[] | null
}

const TEXT_MAX = 1000

const clean = (s: unknown): string | undefined => {
  if (typeof s !== 'string') return undefined
  const t = s.trim()
  return t ? t.slice(0, TEXT_MAX) : undefined
}

/** The bound text element of a container / arrow: listed in its boundElements, else a text pointing back (indexed once,
 *  so select-all on an ink-heavy board stays linear). */
function labelOf(el: SelectableElement, byId: Map<string, SelectableElement>, byContainer: Map<string, SelectableElement>): SelectableElement | undefined {
  for (const b of el.boundElements ?? []) {
    const t = b.type === 'text' ? byId.get(b.id) : undefined
    if (t && t.type === 'text') return t
  }
  return byContainer.get(el.id)
}

function textOf(el: SelectableElement, label: SelectableElement | undefined): string | undefined {
  if (el.type === 'text') return clean(el.originalText ?? el.text)
  if (el.type === 'frame' || el.type === 'magicframe') return clean(el.name)
  return label ? clean(label.originalText ?? label.text) : undefined
}

type Box = { minX: number; minY: number; maxX: number; maxY: number }

/** Axis-aligned box of one element: from its points for lines / arrows / freehand, else x / y / width / height;
 *  rotated about the centre of that box (as the engine does). */
function boxOf(el: SelectableElement): Box {
  let minX = el.x
  let minY = el.y
  let maxX = el.x + el.width
  let maxY = el.y + el.height
  if (el.points && el.points.length) {
    const xs = el.points.map((p) => p[0])
    const ys = el.points.map((p) => p[1])
    minX = el.x + Math.min(...xs)
    minY = el.y + Math.min(...ys)
    maxX = el.x + Math.max(...xs)
    maxY = el.y + Math.max(...ys)
  }
  if (minX > maxX) [minX, maxX] = [maxX, minX]
  if (minY > maxY) [minY, maxY] = [maxY, minY]
  const a = el.angle || 0
  if (!a) return { minX, minY, maxX, maxY }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const out: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const [px, py] of [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]) {
    const x = cx + (px - cx) * cos - (py - cy) * sin
    const y = cy + (px - cx) * sin + (py - cy) * cos
    out.minX = Math.min(out.minX, x)
    out.minY = Math.min(out.minY, y)
    out.maxX = Math.max(out.maxX, x)
    out.maxY = Math.max(out.maxY, y)
  }
  return out
}

/** Element ids are arbitrary strings: `constructor` / `__proto__` are not selected just because every object inherits them. */
const isSelected = (selectedIds: Readonly<Record<string, boolean | undefined>>, id: string): boolean =>
  Object.hasOwn(selectedIds, id) && selectedIds[id] === true

/** Whether any live element is selected (the menu's render-time check; the ref itself is built on click). */
export function hasSelection(elements: readonly SelectableElement[], selectedIds: Readonly<Record<string, boolean | undefined>>): boolean {
  return elements.some((e) => !e.isDeleted && isSelected(selectedIds, e.id))
}

/** The selection as the host sees it, or null when nothing (live) is selected.
 *
 *  `elements` = the scene (deleted ones are skipped), `selectedIds` = appState.selectedElementIds.
 *  A selected bound text (the engine selects the container, but a stray id can come along) is folded into its container;
 *  each container / arrow lists its label as `text`. Scene order is kept. */
export function boardSelectionRef(
  elements: readonly SelectableElement[],
  selectedIds: Readonly<Record<string, boolean | undefined>>,
): BoardSelectionRef | null {
  const live = elements.filter((e) => !e.isDeleted)
  const byId = new Map(live.map((e) => [e.id, e]))
  const byContainer = new Map<string, SelectableElement>()
  for (const e of live) if (e.type === 'text' && e.containerId && !byContainer.has(e.containerId)) byContainer.set(e.containerId, e)
  const picked = new Set<string>()
  for (const e of live) {
    if (!isSelected(selectedIds, e.id)) continue
    const owner = e.type === 'text' && e.containerId ? byId.get(e.containerId) : undefined
    picked.add(owner ? owner.id : e.id)
  }
  if (!picked.size) return null
  const out: BoardSelectionElement[] = []
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const grow = (b: Box): void => {
    box.minX = Math.min(box.minX, b.minX)
    box.minY = Math.min(box.minY, b.minY)
    box.maxX = Math.max(box.maxX, b.maxX)
    box.maxY = Math.max(box.maxY, b.maxY)
  }
  for (const e of live) {
    if (!picked.has(e.id)) continue
    const label = e.type === 'text' || e.type === 'frame' || e.type === 'magicframe' ? undefined : labelOf(e, byId, byContainer)
    const text = textOf(e, label)
    out.push(text ? { id: e.id, type: e.type, text } : { id: e.id, type: e.type })
    grow(boxOf(e))
    // A shape's label can overflow it; an arrow's label is placed by the engine at render time (its stored x / y can
    // lag), and sits on the arrow anyway — so only shape labels widen the box.
    if (label && !e.points) grow(boxOf(label))
  }
  // Rounded outward, so the box always covers the selection.
  const x = Math.floor(box.minX)
  const y = Math.floor(box.minY)
  return { elements: out, bounds: { x, y, width: Math.ceil(box.maxX) - x, height: Math.ceil(box.maxY) - y } }
}
