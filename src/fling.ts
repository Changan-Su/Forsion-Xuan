/** A swipe goes on after the finger lifts (endless and paper boards; the notebook strip has its own, stripScroll.ts).
 *  The speed is taken from what the page did, not from the finger: a pinch, a drag past the edge and a drag by two fingers
 *  then need no cases of their own. */
type View = { scrollX: number; scrollY: number; zoom: number }

/** Speed over the last of the swipe. Longer, and a swipe that slows down still flies; shorter, and one late event decides. */
const WINDOW_MS = 80
/** A finger that held still this long before it lifted wants the page to stay. */
const HELD_MS = 50
/** The speed falls to a third in this time, as in the notebook strip. */
const SLOW_MS = 325
/** Screen pixels per millisecond: slower than START does not fly, slower than STOP is standing still, MAX is a whole tablet in 0.2 s. */
const START = 0.1
const STOP = 0.03
const MAX = 6

export interface Swipe {
  /** The page moved while a finger was down. */
  moved(view: View, now: number): void
  /** All fingers are up: the speed in screen pixels per millisecond, or null when the page should stay where it is. */
  lift(now: number): { vx: number; vy: number } | null
  reset(): void
}

export function trackSwipe(): Swipe {
  let seen: (View & { t: number })[] = []
  return {
    moved(view, now) {
      if (seen.length && Math.abs(seen[seen.length - 1].zoom - view.zoom) > 1e-6) seen = [] // pinching: only what comes after counts
      seen.push({ scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom, t: now })
      while (seen.length > 2 && now - seen[0].t > WINDOW_MS) seen.shift()
    },
    lift(now) {
      const [a, b] = [seen[0], seen[seen.length - 1]]
      seen = []
      if (!a || !b || b.t - a.t < 8 || now - b.t > HELD_MS) return null
      let vx = ((b.scrollX - a.scrollX) * b.zoom) / (b.t - a.t)
      let vy = ((b.scrollY - a.scrollY) * b.zoom) / (b.t - a.t)
      const speed = Math.hypot(vx, vy)
      if (speed < START) return null
      if (speed > MAX) [vx, vy] = [(vx * MAX) / speed, (vy * MAX) / speed]
      return { vx, vy }
    },
    reset: () => { seen = [] },
  }
}

/** How fast an axis that lies outside the allowed range comes back. */
const RETURN_MS = 80

/** One axis, in screen pixels: where it goes in `ms`, and the speed it has then. `edge` is the nearest allowed place for where it wants to go. */
function axis(at: number, v: number, ms: number, edge: number): { at: number; v: number } {
  const want = at + v * ms
  if (Math.abs(edge - want) <= 0.5) return { at: want, v: v * Math.exp(-ms / SLOW_MS) }
  // Ran into the edge during this frame, or was outside to begin with: a swipe is never quite straight, and a page that is
  // centred has no room sideways at all.
  const inside = (edge - at) * v >= 0 && Math.abs(edge - at) <= Math.abs(v * ms)
  return { at: inside ? edge : at + (edge - at) * (1 - Math.exp(-ms / RETURN_MS)), v: 0 }
}

/** One frame of the flight. `clamp` gives the nearest allowed view: an axis that hits the edge stops there, one that is
 *  outside comes back, the other goes on. `v` is null once the page stands still. */
export function flingStep(from: View, v: { vx: number; vy: number }, dt: number, clamp: (view: View) => View): { at: View; v: { vx: number; vy: number } | null } {
  const ms = Math.min(40, Math.max(0, dt))
  const z = from.zoom
  const edge = clamp({ zoom: z, scrollX: from.scrollX + (v.vx * ms) / z, scrollY: from.scrollY + (v.vy * ms) / z })
  const x = axis(from.scrollX * z, v.vx, ms, edge.scrollX * z)
  const y = axis(from.scrollY * z, v.vy, ms, edge.scrollY * z)
  const still = Math.hypot(x.v, y.v) <= STOP
  const at = { zoom: z, scrollX: x.at / z, scrollY: y.at / z }
  if (!still) return { at, v: { vx: x.v, vy: y.v } }
  const end = clamp(at)
  if (Math.hypot(end.scrollX - at.scrollX, end.scrollY - at.scrollY) * z > 0.5) return { at, v: { vx: 0, vy: 0 } }
  return { at: { zoom: z, scrollX: end.scrollX, scrollY: end.scrollY }, v: null }
}

/** The speed left for a flight when the page already lies outside on some axis: pulled past the edge, it only comes back. */
export function freeSpeed(at: View, v: { vx: number; vy: number }, clamp: (view: View) => View): { vx: number; vy: number } | null {
  const edge = clamp(at)
  const vx = Math.abs(edge.scrollX - at.scrollX) * at.zoom > 0.5 ? 0 : v.vx
  const vy = Math.abs(edge.scrollY - at.scrollY) * at.zoom > 0.5 ? 0 : v.vy
  return Math.hypot(vx, vy) < START || Math.abs(edge.zoom - at.zoom) > 1e-6 ? null : { vx, vy }
}
