const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const esbuild = require('esbuild')
const load = (file) => {
  const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', file)], bundle: true, format: 'cjs', write: false }).outputFiles[0].text
  const m = { exports: {} }
  new Function('module', 'exports', code)(m, m.exports)
  return m.exports
}
const { trackSwipe, flingStep, freeSpeed } = load('src/fling.ts')
const swipe = (n, dy, dx = 0, zoom = () => 1) => {
  const s = trackSwipe()
  for (let i = 0; i <= n; i++) s.moved({ scrollX: (i * dx) / zoom(i), scrollY: (i * dy) / zoom(i), zoom: zoom(i) }, i * 8)
  return [s, n * 8]
}
const fly = (at, v, clamp) => {
  let frames = 0
  const path = [at]
  while (v && frames++ < 1000) { const n = flingStep(at, v, 8, clamp); at = n.at; v = n.v; path.push(at) }
  return { at, frames, path }
}
const free = (c) => c
/** A page 1000 high and centred sideways. */
const paper = (c) => ({ ...c, scrollX: 0, scrollY: Math.min(0, Math.max(-1000, c.scrollY)) })

test('a swipe carries its speed, a finger that rested does not', () => {
  const [s, end] = swipe(20, -8)
  const v = s.lift(end + 10)
  assert.ok(Math.abs(v.vy + 1) < 0.01 && v.vx === 0, JSON.stringify(v))
  const [held, at] = swipe(20, -8)
  assert.equal(held.lift(at + 120), null)
  assert.equal(trackSwipe().lift(0), null, 'nothing moved')
})
test('a pinch does not fly', () => {
  const [s, end] = swipe(20, -8, 0, (i) => 1 + i * 0.02)
  assert.equal(s.lift(end + 4), null)
})
test('the page slows down and stops', () => {
  const { at, frames } = fly({ scrollX: 0, scrollY: 0, zoom: 1 }, { vx: 0, vy: -1 }, free)
  assert.ok(at.scrollY < -280 && at.scrollY > -330, String(at.scrollY))
  assert.ok(frames < 200)
})
test('a slanted swipe on a centred page goes on down while the page comes back to the middle', () => {
  const from = { scrollX: 60, scrollY: -100, zoom: 1 }
  const v = freeSpeed(from, { vx: 0.4, vy: -1 }, paper)
  assert.deepEqual(v, { vx: 0, vy: -1 })
  const { at, path } = fly(from, v, paper)
  assert.equal(at.scrollX, 0)
  assert.ok(at.scrollY < -380, String(at.scrollY))
  assert.ok(path.every((p, i) => !i || Math.abs(p.scrollX - path[i - 1].scrollX) < 8), 'no jump sideways')
})
test('it stops at the edge, and a page pulled past the edge is left to the way back', () => {
  const { at } = fly({ scrollX: 0, scrollY: -900, zoom: 1 }, { vx: 0, vy: -2 }, paper)
  assert.equal(at.scrollY, -1000)
  assert.equal(freeSpeed({ scrollX: 0, scrollY: -1040, zoom: 1 }, { vx: 0, vy: -1 }, paper), null)
})
