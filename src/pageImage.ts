/** 笔记本一页的图:左右邻页(只要笔迹,线由 CSS 画)和总览缩略图(线也画进去)。总是浅色,深色由宿主按画布同一条滤镜反过来。 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { createLibEngine, libOf } from './agent/engine'
import { getCommonBounds } from './forkRuntime'
import { paperSize, type BoardSettings } from './geometry'
import { drawPaper } from './paperInk'
import type { SceneLike } from './reconcile'

export interface PageImageOptions {
  /** 图的宽,设备像素。高按纸的比例。 */
  width: number
  /** 把横线 / 点阵 / 康奈尔分栏也画进去。 */
  lines?: boolean
}

/** 笔迹有粗细,会超出引擎按点算的框:导出时四周多留这么多(场景像素)。 */
const BLEED = 40

/** 不是纸张白板 → null。空白页也出图(只有底色和线)。 */
export async function pageImage(scene: SceneLike, settings: BoardSettings, opts: PageImageOptions): Promise<Blob | null> {
  const page = paperSize(settings)
  if (!page) return null
  const scale = Math.max(16, Math.round(opts.width)) / page.w
  const out = document.createElement('canvas')
  out.width = Math.round(page.w * scale)
  out.height = Math.round(page.h * scale)
  const ctx = out.getContext('2d')
  if (!ctx) return null
  const bg = (scene as { appState?: { viewBackgroundColor?: string } }).appState?.viewBackgroundColor
  if (bg && bg !== 'transparent') {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, out.width, out.height)
  }
  const live = ((scene.elements ?? []) as unknown as ExcalidrawElement[]).filter((e) => !e.isDeleted)
  // 页外很远的东西不参与:它们会把导出的画布撑得很大,而图里根本看不见
  const seen = live.filter((e) => {
    const [x1, y1, x2, y2] = getCommonBounds([e])
    return x2 > 0 && y2 > 0 && x1 < page.w && y1 < page.h
  })
  if (seen.length) {
    const words = seen.filter((e) => e.type === 'text') as unknown as { originalText?: string; text?: string; fontSize?: number; fontFamily?: number }[]
    if (words.length) await createLibEngine().ensureFonts(words.map((e) => ({ text: String(e.originalText ?? e.text ?? ''), fontSize: e.fontSize ?? 20, fontFamily: e.fontFamily })))
    const [minX, minY] = getCommonBounds(seen)
    const ink = await libOf().exportToCanvas({
      elements: seen,
      files: (scene as { files?: unknown }).files ?? null,
      exportPadding: BLEED,
      appState: { exportBackground: false, viewBackgroundColor: 'transparent', exportWithDarkMode: false },
      getDimensions: (w: number, h: number) => ({ width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale }),
    })
    ctx.drawImage(ink, (minX - BLEED) * scale, (minY - BLEED) * scale)
  }
  // 线压在笔迹上面,用正片叠底:和画布里那层 mix-blend-mode 一个效果
  if (opts.lines) {
    ctx.globalCompositeOperation = 'multiply'
    drawPaper(ctx, settings, scale)
  }
  return new Promise((resolve) => out.toBlob(resolve, 'image/webp', 0.86))
}
