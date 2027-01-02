/** Grid density, in the board menu and the phone's canvas sheet. Works on whatever grid the board has: the endless
 *  board's, the one drawn on paper, and a notebook page's rules, squares or dots. The exact spacing in pixels is the
 *  number in the view island's grid popover. */
import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { BoardGrid } from './useBoardGrid'

registerMessages({
  'griddensity.title': { zh: '网格密度', en: 'Grid density' },
  'griddensity.sparser': { zh: '稀一点', en: 'Less dense' },
  'griddensity.denser': { zh: '密一点', en: 'Denser' },
  'griddensity.size': { zh: '每格 {n} 像素', en: '{n} px per cell' },
})

/** Spacing from sparse to dense. Even ratios: a pixel matters at 8 and not at 80. */
export const DENSITIES = [96, 80, 64, 56, 48, 40, 36, 32, 28, 24, 20, 16, 14, 12, 10, 8] as const
/** The step a spacing sits at; one set elsewhere takes the nearest. */
export function densityStep(size: number): number {
  let best = 0
  DENSITIES.forEach((d, i) => { if (Math.abs(Math.log(d / size)) < Math.abs(Math.log(DENSITIES[best] / size))) best = i })
  return best
}
/** One step on from a spacing that may lie between two steps; never the wrong way, never past the ends. */
export function nextDensity(size: number, dir: 1 | -1): number {
  const list = dir > 0 ? DENSITIES : [...DENSITIES].reverse()
  return list.find((d) => (dir > 0 ? d < size : d > size)) ?? size
}

export function GridDensity({ grid, disabled = false }: { grid: BoardGrid; disabled?: boolean }): React.JSX.Element {
  const { t } = useI18n()
  const { size } = grid.model
  const [shown, setShown] = useState(size)
  useEffect(() => setShown(size), [size])
  // On paper every change writes the file: while the slider moves only the last position counts.
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(grid)
  latest.current = grid
  const waiting = useRef<number | null>(null)
  const commit = (): void => {
    window.clearTimeout(timer.current)
    const n = waiting.current
    waiting.current = null
    if (n !== null) latest.current.set({ size: n, on: true })
  }
  useEffect(() => commit, []) // eslint-disable-line react-hooks/exhaustive-deps -- closing the menu keeps the last position
  const pick = (n: number, wait: number): void => {
    setShown(n)
    waiting.current = n
    window.clearTimeout(timer.current)
    if (wait) timer.current = window.setTimeout(commit, wait)
    else commit()
  }
  const step = (dir: 1 | -1): React.JSX.Element => {
    const label = t(dir > 0 ? 'griddensity.denser' : 'griddensity.sparser')
    const Icon = dir > 0 ? Plus : Minus
    return (
      <button type="button" className="amx-bs-chip" style={{ display: 'inline-flex', alignItems: 'center' }} title={label} aria-label={label} disabled={disabled || nextDensity(shown, dir) === shown}
        onClick={() => pick(nextDensity(shown, dir), 0)}>
        <Icon size={14} />
      </button>
    )
  }
  return (
    <div data-grid-density={shown}>
      <div className="amx-bs-h">{t('griddensity.title')} <span className="amx-bs-note">{t('griddensity.size', { n: shown })}</span></div>
      <div className="amx-bs-row" style={{ alignItems: 'center', flexWrap: 'nowrap', gap: 8, marginTop: 6 }}>
        {step(-1)}
        <input className="amx-bs-range" type="range" style={{ maxWidth: 'none' }} disabled={disabled} min={0} max={DENSITIES.length - 1} step={1} value={densityStep(shown)}
          aria-label={t('griddensity.title')} aria-valuetext={t('griddensity.size', { n: shown })}
          onChange={(e) => pick(DENSITIES[Number(e.target.value)], 120)} />
        {step(1)}
      </div>
    </div>
  )
}
