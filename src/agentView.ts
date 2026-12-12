/** Where an agent write (registerApplier with `agentTurn`, see RemoteApplyOptions) should move the open board's camera.
 *
 *  The agent lays new drawings out from the scene origin, while a freshly opened board sits at (0,0) / 100% with the
 *  floating toolbar on top: the new row landed under the toolbar and ran off the right edge. Rule: when the write adds
 *  live elements and **none of the board's live elements were in view** (empty board, or the user is looking at empty
 *  space), bring the new ones into view. While the user is looking at existing content the camera never moves.
 *  Pure (no engine import) so test/agentView.test.cjs can run it in node. */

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

/** Elements live after the write that were not live before it; null when the camera should stay: nothing added, or
 *  some element live before the write overlaps `seen` (the whole canvas: what the user is looking at). */
export function agentFitTargets<E extends El>(before: readonly E[], after: readonly E[], seen: Box, boundsOf: (e: E) => Box): E[] | null {
  const was = new Set<string>()
  for (const e of before) if (!e.isDeleted) was.add(e.id)
  const added = after.filter((e) => !e.isDeleted && !was.has(e.id))
  if (!added.length) return null
  for (const e of before) if (!e.isDeleted && overlaps(boundsOf(e), seen)) return null
  return added
}

/** Camera that shows `box` centred in `area`, zoomed out as needed but never in past `maxZoom`. Null when `box`
 *  already fits in the unobstructed area as it is. */
export function fitCamera(box: Box, area: Area, current: Camera, maxZoom = 1): Camera | null {
  if (inside(box, sceneBoxOf(area, current))) return null
  const w = Math.max(1, box[2] - box[0])
  const h = Math.max(1, box[3] - box[1])
  const zoom = Math.min(maxZoom, Math.max(0.1, Math.min(area.width / w, area.height / h)))
  return {
    zoom,
    scrollX: (area.left + area.width / 2) / zoom - (box[0] + box[2]) / 2,
    scrollY: (area.top + area.height / 2) / zoom - (box[1] + box[3]) / 2,
  }
}
