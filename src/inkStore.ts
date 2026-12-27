/** 上下滚动时写在图片页上的笔。那一页还没有画布:笔先记在这里、画在盖着图片页的那块收笔画布上(StripInk),等那一页的画布来取。
 *
 *  不变量:
 *  - 一笔归起笔那一页,坐标在收笔那一刻就换成那一页自己的。认页认 id,不认页码:前面插页、删页以后也不会写到别的页上。
 *  - 一笔要么在这里等着(`waiting`),要么已经有人负责存它:那一页的画布取走了,或者宿主写进文件了。没有第三种,除非那一页被删掉。
 *  - 有人负责以后还照样显示,直到那一页的图里有了它:中间不能有一眼是空的。
 *  - 同一笔可能交出去两次(宿主说没存成、画布没来得及换上),收的那边按元素 id 去重。 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BookFace } from './canvasTypes'

export interface PageInk { page: string; element: ExcalidrawElement }
interface Kept extends PageInk {
  state: 'waiting' | 'storing' | 'safe'
  /** 交出去那一刻这一页的图。换了一张新的、又不算旧,就是有它了。 */
  image?: string
  /** 写下它的那一刻主画布的内容是第几版。 */
  at: number
}

export class InkStore {
  private list: Kept[] = []
  /** 要显示的变了。 */
  onChange: () => void = () => {}
  /** 主画布的内容现在是第几版。 */
  clock: () => number = () => 0

  constructor(private readonly face: (page: string) => BookFace | null, private readonly store: (page: string, elements: readonly ExcalidrawElement[]) => Promise<boolean>) {}

  add(ink: PageInk): void {
    if (this.list.some((k) => k.element.id === ink.element.id)) return
    this.list.push({ ...ink, state: 'waiting', at: this.clock() })
    this.onChange()
  }
  /** 还没有人负责存的。 */
  waiting(): PageInk[] { return this.list.filter((k) => k.state === 'waiting') }
  shown(): readonly PageInk[] { return this.list }
  /** 撤销:还没交出去的最后一笔。它之后主画布又改过,就轮不到它,主画布自己撤销。 */
  undo(): boolean {
    const i = this.list.findLastIndex((k) => k.state === 'waiting')
    if (i < 0 || i !== this.list.length - 1 || this.list[i].at !== this.clock()) return false
    this.list.splice(i, 1)
    this.onChange()
    return true
  }
  /** 来接手的画布全拿走:自己那一页的并进场景,别的页的接着保管。从此由它负责。 */
  take(): PageInk[] {
    const got = this.waiting()
    this.mark(got, 'safe')
    return got.map(({ page, element }) => ({ page, element }))
  }
  /** 等不到画布了:交给宿主写进那一页的文件。`only` = 只交这几页的。 */
  async save(only: (page: string) => boolean = () => true): Promise<void> {
    const pages = new Map<string, Kept[]>()
    for (const k of this.list) if (k.state === 'waiting' && only(k.page)) pages.set(k.page, [...(pages.get(k.page) ?? []), k])
    await Promise.all([...pages].map(async ([page, kept]) => {
      this.mark(kept, 'storing')
      let ok = false
      try { ok = await this.store(page, kept.map((k) => k.element)) === true } catch { /* 和没存成一样:留着,下次再交 */ }
      this.mark(kept, ok ? 'safe' : 'waiting')
    }))
  }
  /** 只剩这些页了。没了的页上的笔跟着走:页要是又回来,那几笔不在它的文件里,不能还画着。 */
  keep(pages: readonly string[]): void {
    const left = this.list.filter((k) => pages.includes(k.page))
    if (left.length === this.list.length) return
    this.list = left
    this.onChange()
  }
  /** 图里已经有了的不用再画。 */
  settle(current: string | undefined): void {
    const before = this.list.length
    this.list = this.list.filter((k) => {
      if (k.state !== 'safe') return true
      if (k.page === current) return false
      const face = this.face(k.page)
      return !face || !!face.stale || face.image === k.image
    })
    if (this.list.length !== before) this.onChange()
  }
  private mark(kept: readonly PageInk[], state: Kept['state']): void {
    for (const k of kept as Kept[]) {
      k.state = state
      if (state !== 'waiting') k.image = this.face(k.page)?.image
    }
  }
}

/** 收笔画布只盖住图片页:裁剪路径里当前页和页间的缝都是洞,按在那里的笔碰不到它。 */
export function inkClip(pages: readonly { index: number; x: number; y: number; w: number; h: number }[], current: number, c: { scrollX: number; scrollY: number; zoom: number }): string {
  const boxes = pages.filter((p) => p.index !== current).map((p) => {
    const [x, y, w, h] = [(p.x + c.scrollX) * c.zoom, (p.y + c.scrollY) * c.zoom, p.w * c.zoom, p.h * c.zoom]
    return `M${x} ${y}h${w}v${h}h${-w}Z`
  })
  // 一页都没有时要全裁掉;空路径会被当成没写
  return `path("${boxes.join(' ') || 'M0 0Z'}")`
}
