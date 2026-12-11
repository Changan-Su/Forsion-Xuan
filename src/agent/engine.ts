/** AgentEngine over the bundled Excalidraw fork (`globalThis.ExcalidrawLib`, present once engineReady() resolved).
 *  Element completion and label wrapping reuse the engine's own `convertToExcalidrawElements`, so new elements carry
 *  every field the fork expects (seed, roundness, rawText, lineHeight …). Binding is done by the core, not here:
 *  the converter only binds within its own batch. */
import type { AgentEngine, El, LabelSpec, ShapeSkeleton, TextSpec } from './types'
import { ensureFonts } from './fonts'

/** The slice of the fork's exports the agent core uses (see node_modules/@excalidraw/excalidraw/types). */
export interface AgentLib {
  convertToExcalidrawElements(skeleton: unknown[], opts?: { regenerateIds: boolean }): El[]
  measureText(text: string, font: string, lineHeight: number): { width: number; height: number }
  /** The editor's line breaking for fixed-width text; optional so an older fork still loads. */
  wrapText?(text: string, font: string, maxWidth: number): string
  getFontString(o: { fontFamily: number; fontSize: number }): string
  getLineHeight(fontFamily: number): number
  syncInvalidIndices(elements: El[]): El[]
  exportToCanvas(o: Record<string, unknown>): Promise<HTMLCanvasElement>
  FONT_FAMILY: Record<string, number>
  Fonts: { loadElementsFonts(elements: unknown[]): Promise<unknown> }
}

export const libOf = (): AgentLib => {
  const lib = (globalThis as unknown as { ExcalidrawLib?: AgentLib }).ExcalidrawLib
  if (!lib) throw new Error('Whiteboard engine is not loaded (ExcalidrawLib missing)')
  return lib
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const randomId = (): string => {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

export function createLibEngine(getLib: () => AgentLib = libOf): AgentEngine {
  const lib = () => getLib()
  const family = (f?: number) => f ?? lib().FONT_FAMILY.Excalifont ?? 5
  const labelSkeleton = (label: LabelSpec) => ({
    text: label.text,
    fontSize: label.fontSize ?? 20,
    fontFamily: family(label.fontFamily),
    textAlign: label.textAlign ?? 'center',
    verticalAlign: 'middle',
    ...(label.strokeColor ? { strokeColor: label.strokeColor } : {}),
    ...(label.opacity !== undefined ? { opacity: label.opacity } : {}),
  })
  /** Converter output for one skeleton, with the label renamed to the id the core chose. */
  const convert = (skel: Record<string, unknown>, labelId?: string): El[] => {
    const out = lib().convertToExcalidrawElements([skel], { regenerateIds: false }).map((e) => ({ ...e }))
    const main = out.find((e) => e.id === skel.id)!
    const text = out.find((e) => e.type === 'text' && e.containerId === main.id)
    if (text && labelId && text.id !== labelId) {
      main.boundElements = (main.boundElements ?? []).map((b) => (b.id === text.id ? { ...b, id: labelId } : b))
      text.id = labelId
    }
    return text ? [main, text] : [main]
  }
  return {
    ensureFonts: (texts: TextSpec[]) => ensureFonts(lib(), texts.map((t) => ({ ...t, fontFamily: family(t.fontFamily) }))),
    measure: ({ text, fontSize, fontFamily }) => {
      const f = family(fontFamily)
      const m = lib().measureText(text.replace(/\r\n?/g, '\n'), lib().getFontString({ fontFamily: f, fontSize }), lib().getLineHeight(f))
      return { width: m.width, height: m.height }
    },
    wrap: ({ text, fontSize, fontFamily }, maxWidth) => {
      const l = lib()
      if (typeof l.wrapText !== 'function') return null
      const f = family(fontFamily)
      const font = l.getFontString({ fontFamily: f, fontSize })
      const wrapped = l.wrapText(text.replace(/\r\n?/g, '\n'), font, maxWidth)
      const m = l.measureText(wrapped, font, l.getLineHeight(f))
      return { text: wrapped, width: m.width, height: m.height }
    },
    create(skel: ShapeSkeleton): El[] {
      const base: Record<string, unknown> = { ...skel.props, id: skel.id, type: skel.type, x: skel.x, y: skel.y }
      if (skel.width !== undefined) base.width = skel.width
      if (skel.height !== undefined) base.height = skel.height
      if (skel.type === 'text') {
        Object.assign(base, { text: skel.text ?? '', fontSize: skel.fontSize ?? 20, fontFamily: family(skel.fontFamily), textAlign: skel.textAlign ?? 'left' })
      } else if (skel.type === 'frame') {
        Object.assign(base, { children: [], name: skel.name ?? null })
      } else if (skel.type === 'arrow' || skel.type === 'line') {
        const pts = skel.points ?? [[0, 0], [100, 0]]
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        Object.assign(base, { points: pts, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) })
      }
      if (skel.label && skel.type !== 'text' && skel.type !== 'frame' && skel.type !== 'line') base.label = labelSkeleton(skel.label)
      return convert(base, skel.label?.id)
    },
    layoutLabel(container: El, label: LabelSpec) {
      const linear = container.type === 'arrow'
      const skel: Record<string, unknown> = {
        id: container.id,
        type: container.type,
        x: container.x,
        y: container.y,
        width: container.width,
        height: container.height,
        strokeColor: container.strokeColor,
        label: labelSkeleton(label),
        ...(linear ? { points: container.points, startArrowhead: container.startArrowhead ?? null, endArrowhead: container.endArrowhead ?? null } : {}),
      }
      const [c2, t2] = convert(skel, label.id)
      return { container: { ...container, x: linear ? container.x : c2.x, y: linear ? container.y : c2.y, width: linear ? container.width : c2.width, height: linear ? container.height : c2.height }, text: t2 }
    },
    syncIndices(elements: readonly El[]) {
      // The fork mutates in place (and bumps versions): hand it copies, report only the index changes.
      const copies = elements.map((e) => ({ ...e }))
      lib().syncInvalidIndices(copies)
      const out = new Map<string, string>()
      copies.forEach((c, i) => {
        if (c.index !== elements[i].index && typeof c.index === 'string') out.set(c.id, c.index)
      })
      return out
    },
    randomId,
    randomNonce: () => Math.floor(Math.random() * 2 ** 31),
    now: () => Date.now(),
  }
}
