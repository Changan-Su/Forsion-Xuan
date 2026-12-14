import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { registerMessages, useI18n } from '@xuan/host'
import { Check, Plus, Trash2, X, Palette as Colors } from 'lucide-react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { PEN_LABELS, type PenType } from './pens'
import { setPenCap, widthPatch } from './PenRow'
import { dotColor } from './shell/FloatBar'
import { channelFor, emptyPalette, hex, paletteKey, readPalette, savePalette, slotsFor, type Palette } from './inkPalette'
import { patch, widths, widthOf, type useInk } from './useInk'
import './inkBar.css'

registerMessages({
  'ink.colors': { zh: '颜色', en: 'Colors' },
  'ink.pool': { zh: '共享色池', en: 'Shared colors' },
  'ink.recent': { zh: '最近使用', en: 'Recent' },
  'ink.add': { zh: '添加颜色', en: 'Add color' },
  'ink.pin': { zh: '选择要替换的常用色', en: 'Choose a shortcut to replace' },
  'ink.remove': { zh: '移出常用色', en: 'Remove shortcut' },
  'ink.delete': { zh: '从色池删除', en: 'Remove from shared colors' },
  'ink.save': { zh: '保存色号', en: 'Save color' },
  'ink.close': { zh: '关闭', en: 'Close' },
  'ink.more': { zh: '更多笔刷', en: 'More brushes' },
  'ink.width': { zh: '宽度', en: 'Width' },
  'ink.cap': { zh: '端头', en: 'Tip' },
  'ink.fail': { zh: '无法保存色板', en: 'Could not save palette' },
  'ink.fill': { zh: '填充颜色', en: 'Fill color' },
  'ink.stroke': { zh: '描边颜色', en: 'Stroke color' },
  'ink.empty': { zh: '空位', en: 'Empty slot' },
  'ink.edit': { zh: '管理色池', en: 'Manage colors' },
  'ink.done': { zh: '完成', en: 'Done' },
  'ink.use': { zh: '使用颜色', en: 'Use color' },
})
type Props = {
  api: ExcalidrawImperativeAPI
  ink: ReturnType<typeof useInk>
  nib: PenType | null
  dark: boolean
  phone: boolean
  tool: string
}
export default function InkBar({ api, ink, nib, dark, phone, tool }: Props) {
  const { t } = useI18n()
  const { menu, setMenu } = ink
  const root = useRef<HTMLDivElement>(null)
  const [palette, load] = useState(readPalette)
  const [failed, error] = useState(false)
  const [more, expand] = useState(false)
  const [manage, edit] = useState(false)
  const [slot, target] = useState<number | null>(null)
  const [candidate, choose] = useState<string | null>(null)
  const [draft, type] = useState('#18786a')
  const [drag, start] = useState<number | null>(null)
  const touch = useRef<{ x: number; y: number; index: number } | null>(null)
  const dropped = useRef(false)
  const high = nib === 'highlighter'
  const id = menu === 'fill' ? 'fill' : channelFor(tool, high)
  const writing = tool === 'freedraw'
  const st = api.getAppState()
  const fill = id === 'fill'
  const current = fill ? st.currentItemBackgroundColor : st.currentItemStrokeColor
  const reset = () => {
    target(null)
    choose(null)
    edit(false)
    expand(false)
  }
  const close = () => {
    setMenu(null)
    reset()
  }
  useEffect(() => {
    function reload() {
      load(readPalette())
    }
    window.addEventListener('storage', reload)
    window.addEventListener(paletteKey, reload)
    return () => {
      window.removeEventListener('storage', reload)
      window.removeEventListener(paletteKey, reload)
    }
  }, [])
  useEffect(() => {
    if (!menu) {
      reset()
      return
    }
    function outside(e: PointerEvent) {
      const el = e.target as Element
      if (!root.current?.contains(el) && !el.closest('.amx-toolbar,.amx-penbox')) close()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [menu])
  useLayoutEffect(() => {
    const el = root.current,
      host = el?.parentElement
    if (!el || !host) return
    const fit = () => {
      const height = host.clientHeight
      const available = height - el.offsetHeight - (phone ? parseFloat(getComputedStyle(el).bottom) : el.offsetTop) - 16
      el.style.setProperty('--ink-height', Math.max(60, available) + 'px')
      el.style.setProperty('--ink-width', Math.max(100, host.clientWidth - 12) + 'px')
    }
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    fit()
    return () => observer.disconnect()
  }, [phone])
  if (!id) return null
  const p = palette ?? emptyPalette()
  const pinned = st.colorTopPicks?.[fill ? 'elementBackground' : 'elementStroke']
  const slots = slotsFor(p, id, pinned)
  function change(fn: (next: Palette) => void) {
    const ok = savePalette(fn)
    error(!ok)
    return ok
  }
  function replace(i: number, c: string | null) {
    return change((next) => {
      const list = [...slotsFor(next, id!, pinned)]
      const j = c ? list.indexOf(c) : -1
      if (j >= 0) list[j] = list[i]
      list[i] = c
      next.slots[id!] = list
    })
  }
  function useColor(c: string) {
    const valid = hex.safeParse(c)
    if (!valid.success) return
    patch(
      api,
      fill ? { currentItemBackgroundColor: c } : { currentItemStrokeColor: c, ...(high ? { currentItemBackgroundColor: c } : {}) },
    )
    change((next) => {
      next.recent[id!] = [c, ...(next.recent[id!] ?? []).filter((v) => v !== c)].slice(0, 6)
    })
    close()
  }
  function pick(c: string) {
    if (slot !== null) {
      if (replace(slot, c)) useColor(c)
    } else choose(c)
  }
  const swatch = (c: string | null) =>
    c ? <span className="ink-dot" style={{ background: dotColor(c, dark) }} /> : <Plus size={16} />
  function reorder(from: number, to: number) {
    if (from === to) return
    change((next) => {
      const list = [...slotsFor(next, id!, pinned)]
      list.splice(to, 0, ...list.splice(from, 1))
      next.slots[id!] = list
    })
  }
  const shortcuts = slots.map((c, i) => (
    <button
      type="button"
      key={i}
      title={c ?? t('ink.empty')}
      aria-pressed={!!c && current.toLowerCase() === c}
      className="ink-swatch"
      data-slot={i}
      onPointerDown={(e) => {
        dropped.current = false
        if (e.pointerType !== 'mouse') {
          touch.current = { x: e.clientX, y: e.clientY, index: i }
          e.currentTarget.setPointerCapture(e.pointerId)
        }
      }}
      onPointerCancel={() => {
        touch.current = null
      }}
      onPointerUp={(e) => {
        const origin = touch.current
        touch.current = null
        if (!origin || Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 8) return
        dropped.current = true
        const end = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-slot]')
        if (end && root.current?.contains(end)) reorder(origin.index, Number(end.dataset.slot))
      }}
      draggable
      onDragStart={(e) => {
        start(i)
        e.dataTransfer.setData('text/plain', c ?? '')
      }}
      onDragOver={(e) => {
        if (drag !== null) e.preventDefault()
      }}
      onDragEnd={() => start(null)}
      onDrop={(e) => {
        if (drag === null) return
        e.preventDefault()
        e.stopPropagation()
        reorder(drag, i)
        start(null)
      }}
      onClick={() => {
        if (dropped.current) return
        if (candidate) {
          if (replace(i, candidate)) useColor(candidate)
          return
        }
        if (!c || current.toLowerCase() === c) {
          target(i)
          type(c ?? '#18786a')
          setMenu(fill ? 'fill' : 'colors')
        } else useColor(c)
      }}
    >
      {swatch(c)}
    </button>
  ))
  const widthButtons = (values: number[]) =>
    values.map((w) => (
      <button
        type="button"
        key={w}
        aria-pressed={widthOf(st) === w}
        title={t('ink.width') + ' ' + w}
        onClick={() => patch(api, widthPatch(w))}
      >
        <span
          className="ink-line"
          style={{ height: Math.max(1, Math.sqrt(w) * (high ? 5 : 2.4)), background: high ? dotColor(current, dark) : 'currentColor' }}
        />
      </button>
    ))
  const samples: PenType[] = ['handwriting', 'finetip', 'fountain']
  const nibRow = (name: PenType) => (
    <button type="button" className="ink-choice" key={name} aria-pressed={nib === name} onClick={() => ink.select(name)}>
      {PEN_LABELS[name]}
      {samples.includes(name) && (
        <svg width="88" height="24" viewBox="0 0 100 24" style={{ color: dotColor(current, dark) }}>
          {name === 'fountain' ? (
            <path fill="currentColor" d="M4 17 Q22 -6 37 9 T66 9 T96 9 Q83 1 68 14 T34 13 Q23 3 4 17" />
          ) : (
            <path d="M4 17 Q24 -2 35 11 T65 12 T96 9" stroke="currentColor" strokeWidth={name === 'finetip' ? 1 : 2.5} fill="none" />
          )}
        </svg>
      )}
      {nib === name ? <Check size={16} /> : <span />}
    </button>
  )
  const colors = (list: string[], deleting = false) =>
    list.map((c) => (
      <button
        type="button"
        key={c}
        className="ink-swatch"
        aria-pressed={candidate === c}
        title={deleting ? t('ink.delete') + ' ' + c : c}
        onClick={() =>
          deleting
            ? change((next) => {
                next.pool = next.pool.filter((v) => v !== c)
              })
            : pick(c)
        }
      >
        {swatch(c)}
        {deleting && <Trash2 size={13} />}
      </button>
    ))
  return (
    <div
      ref={root}
      className="amx-ink"
      data-phone={phone || undefined}
      data-writing={writing || undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="ink-strip">
        {writing ? (
          <>
            {shortcuts}
            <button
              type="button"
              title={t('ink.add')}
              onClick={() => {
                reset()
                type(hex.safeParse(current).data ?? '#18786a')
                setMenu(menu === 'colors' ? null : 'colors')
              }}
            >
              <Plus size={18} />
            </button>
            <span className="amx-toolbar-sep" />
            {widthButtons(high ? [1, 2, 4] : [0.5, 1, 2])}
          </>
        ) : (
          <>
            {(['colors', ...(id === 'line' ? [] : ['fill'])] as const).map((k) => (
              <button
                type="button"
                key={k}
                title={t(k === 'fill' ? 'ink.fill' : 'ink.stroke')}
                onClick={() => {
                  reset()
                  setMenu(menu === k ? null : k === 'fill' ? 'fill' : 'colors')
                }}
              >
                <Colors size={16} />
                {t(k === 'fill' ? 'ink.fill' : 'ink.stroke')}
              </button>
            ))}
          </>
        )}
      </div>
      {menu && (
        <div className="ink-menu" role="dialog">
          <div className="ink-row">
            <strong>
              {t(menu === 'nib' ? (high ? 'excalipen.highlighter' : 'panelextras.secPen') : fill ? 'ink.fill' : 'ink.colors')}
            </strong>
            <button type="button" title={t('ink.close')} onClick={close}>
              <X size={16} />
            </button>
          </div>
          {menu === 'nib' ? (
            <>
              {high ? (
                <>
                  <small>{t('ink.cap')}</small>
                  <div className="ink-row">
                    {[false, true].map((r) => (
                      <button
                        type="button"
                        key={String(r)}
                        aria-pressed={!!st.currentStrokeOptions?.options?.start?.cap === r}
                        onClick={() => setPenCap(api, r)}
                      >
                        {t(r ? 'panelextras.capRound' : 'panelextras.capButt')}
                        <span className="ink-line" style={{ height: 8, borderRadius: r ? '1em' : 0 }} />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  {samples.map(nibRow)}
                  <button type="button" className="ink-choice" aria-expanded={more} onClick={() => expand(!more)}>
                    {t('ink.more')} {more ? '−' : '＋'}
                  </button>
                  {more && (['marker', 'thick-thin', 'thin-thick-thin', 'default'] as const).map(nibRow)}
                </>
              )}
              <small>{t('ink.width')}</small>
              <div className="ink-row">{widthButtons(widths)}</div>
            </>
          ) : (
            <>
              {!writing && <div className="ink-row">{shortcuts}</div>}
              {!!p.recent[id]?.length && (
                <>
                  <small>{t('ink.recent')}</small>
                  <div className="ink-grid">{colors(p.recent[id]!)}</div>
                </>
              )}
              <div className="ink-row">
                <small>{t('ink.pool')}</small>
                {!!p.pool.length && (
                  <button
                    type="button"
                    onClick={() => {
                      choose(null)
                      edit(!manage)
                    }}
                  >
                    {t(manage ? 'ink.done' : 'ink.edit')}
                  </button>
                )}
              </div>
              <div className="ink-grid">{colors(p.pool, manage)}</div>
              <div className="ink-row">
                <input
                  type="color"
                  aria-label={t('ink.add')}
                  value={hex.safeParse(draft).data ?? '#000000'}
                  onChange={(e) => type(e.target.value)}
                />
                <input aria-label="HEX" value={draft} maxLength={7} onChange={(e) => type(e.target.value)} />
                <button
                  type="button"
                  disabled={!hex.safeParse(draft).success}
                  onClick={() => {
                    const c = hex.parse(draft)
                    if (
                      change((next) => {
                        next.pool = [c, ...next.pool.filter((v) => v !== c)]
                      })
                    ) {
                      edit(false)
                      pick(c)
                    }
                  }}
                >
                  {t('ink.save')}
                </button>
              </div>
              {slot !== null && slots[slot] && (
                <button
                  type="button"
                  onClick={() => {
                    if (replace(slot, null)) close()
                  }}
                >
                  {t('ink.remove')}
                </button>
              )}
              {candidate && (
                <>
                  <small>{t('ink.pin')}</small>
                  <button type="button" onClick={() => useColor(candidate)}>
                    {swatch(candidate)}
                    {t('ink.use')}
                  </button>
                </>
              )}
              {(failed || !palette) && <small role="alert">{t('ink.fail')}</small>}
            </>
          )}
        </div>
      )}
    </div>
  )
}
