/** On the first additions of an agent turn, follow the drawing only if the user was looking at empty space.
 *  Keep the turn's live additions together below the toolbar until the user pans or zooms. Each canvas owns
 *  its state and supplies the engine's bounds function so this module can also run in node. */

/** [minX, minY, maxX, maxY] in scene coordinates (the engine's getCommonBounds shape). */
export type Box = readonly [number, number, number, number]

export interface Camera {
  scrollX: number
  scrollY: number
  zoom: number
}

/** The canvas area not covered by floating chrome, in canvas CSS px (see safeArea in ExcalidrawCanvas). */
export interface Area {
  left: number
  top: number
  width: number
  height: number
}

interface El {
  id: string
  isDeleted?: boolean
}

/** Scene-space box seen through `area` with camera `c` (screen = (scene + scroll) * zoom). */
export function sceneBoxOf(area: Area, c: Camera): Box {
  return [area.left / c.zoom - c.scrollX, area.top / c.zoom - c.scrollY, (area.left + area.width) / c.zoom - c.scrollX, (area.top + area.height) / c.zoom - c.scrollY]
}

const overlaps = (a: Box, b: Box): boolean => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
const inside = (inner: Box, outer: Box): boolean => inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]

/** No state until the first addition. A null camera rules out following for the rest of this turn. */
export type AgentViewState =
  | { agentTurn: string; camera: null }
  | { agentTurn: string; camera: Camera; ids: ReadonlySet<string> }

interface AgentWrite<E extends El> {
  agentTurn: string
  before: readonly E[]
  after: readonly E[]
  current: Camera
  canvas: Area
  /** Null while interaction guards are active or the safe area cannot be measured. */
  safe: Area | null
  bounds: (elements: readonly E[]) => Box
}

const CAMERA_EPSILON = 1e-6
export const sameCamera = (a: Camera, b: Camera): boolean =>
  Math.abs(a.scrollX - b.scrollX) <= CAMERA_EPSILON &&
  Math.abs(a.scrollY - b.scrollY) <= CAMERA_EPSILON &&
  Math.abs(a.zoom - b.zoom) <= CAMERA_EPSILON

export function fitAgentWrite<E extends El>(
  previous: AgentViewState | null,
  { agentTurn, before, after, current, canvas, safe, bounds }: AgentWrite<E>,
): { state: AgentViewState | null; camera: Camera | null } {
  const turn = previous?.agentTurn === agentTurn ? previous : null
  const stopped = { state: { agentTurn, camera: null }, camera: null }
  if (turn?.camera === null || (turn && safe && !sameCamera(turn.camera, current))) return stopped

  // Always use the latest geometry. A guarded write can add, move or delete targets without moving the camera.
  const was = new Set<string>()
  for (const e of before) if (!e.isDeleted) was.add(e.id)
  const targets = after.filter((e) => !e.isDeleted && (turn?.ids.has(e.id) || !was.has(e.id)))
  if (!turn) {
    if (!targets.length) return { state: null, camera: null }
    // Only the first addition may start following. Check the whole canvas, including the toolbar band.
    const seen = sceneBoxOf(canvas, current)
    if (!safe || before.some((e) => !e.isDeleted && overlaps(bounds([e]), seen))) return stopped
  }

  const camera = safe && targets.length ? fitCamera(bounds(targets), safe, current) : null
  const ids = new Set(targets.map((e) => e.id))
  return { state: { agentTurn, ids, camera: camera ?? turn?.camera ?? current }, camera }
}

/** Camera that shows `box` centred in `area`, zoomed out as needed but never in past `maxZoom`. Null when `box`
 *  already fits or would still be clipped at the engine's minimum zoom. */
export function fitCamera(box: Box, area: Area, current: Camera, maxZoom = 1): Camera | null {
  if (inside(box, sceneBoxOf(area, current))) return null
  const w = Math.max(1, box[2] - box[0])
  const h = Math.max(1, box[3] - box[1])
  const zoom = Math.min(maxZoom, area.width / w, area.height / h)
  if (zoom < 0.1) return null
  const next = {
    zoom,
    scrollX: (area.left + area.width / 2) / zoom - (box[0] + box[2]) / 2,
    scrollY: (area.top + area.height / 2) / zoom - (box[1] + box[3]) / 2,
  }
  // A fitted edge can round just outside sceneBoxOf on the next write.
  return sameCamera(next, current) ? null : next
}
