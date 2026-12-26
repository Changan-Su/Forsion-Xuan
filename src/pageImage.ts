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

/** 框名字画在框上方,引擎(FRAME_STYLE)给每行 17.5(字号 14 × 行高 1.25),离框 3。取整留一点余量。 */
const frameNameHeight = (frames: readonly ExcalidrawElement[]): number => {
  const lines = frames.map((f) => ((f as { name?: string | null }).name ?? '').split(/\r\n?|\n/).length)
  return lines.length ? 4 + 18 * Math.max(...lines) : 0
}

/** 看不见的一小块。引擎按「不在框里的元素 + 框名字」的左上角定导出图的原点;把它放在不比那更靠右下的地方,原点就由它定。
 *  框里的元素不算进来:它们伸出框的部分会被裁掉,算进来只会撑大画布,伸得太远时整张图是空白。 */
const cornerAt = (x: number, y: number) => ({
  id: 'page-image-corner', type: 'rectangle', x, y, width: 1, height: 1, angle: 0, strokeColor: 'transparent', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid',
  roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
})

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
    // 标记框引擎不画,框里的元素照常算
    const frames = seen.filter((e) => (e.type === 'frame' || e.type === 'magicframe') && (e as { frameRole?: string | null }).frameRole !== 'marker')
    const framed = new Set<string | null>(frames.map((f) => f.id))
    const [minX, top] = getCommonBounds(seen.filter((e) => !framed.has(e.frameId)))
    const minY = top - frameNameHeight(frames)
    const ink = await libOf().exportToCanvas({
      elements: [...seen, cornerAt(minX, minY)],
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
