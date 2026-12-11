/** 右栏「素材库」标签里那块(外壳 B + D)。数据就是引擎这块画布自己那份素材库:
 *  进来读一次(shellEngine.library,不触发 onLibraryChange),之后跟着画布的 onLibraryChange 走(LibraryFeed)。
 *  不落盘 —— 引擎每个实例一份、关掉白板就没了,这是现状(宿主与 Xuan 都没有素材库存储),这里不另造。
 *
 *  每格:缩略图(exportToSvg,深色档带引擎的深色导出)、点一下插到视口中心、拖进画布(引擎 drop 认
 *  application/vnd.excalidrawlib+json,格式就是 serializeLibraryAsJSON 的输出)、悬停出「移除」。 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { exportToSvg, serializeLibraryAsJSON } from '../forkRuntime'
import { shellEngine, type LibraryItem } from './engine'

registerMessages({
  'boardlib.empty': { zh: '选中对象后右键「添加到素材库」，就会出现在这里。', en: 'Select objects, then right-click and choose “Add to library”. They show up here.' },
  'boardlib.note': { zh: '素材只保留到这块白板关掉。', en: 'Items stay until this whiteboard closes.' },
  'boardlib.insert': { zh: '插入到画布中心，也可以拖进画布', en: 'Insert at the canvas center, or drag it onto the canvas' },
  'boardlib.remove': { zh: '从素材库移除', en: 'Remove from library' },
})

export const LIBRARY_MIME = 'application/vnd.excalidrawlib+json'

/** 一块画布的素材库快照 + 订阅(画布把 <Excalidraw onLibraryChange> 接到 set 上)。 */
export class LibraryFeed {
  items: readonly LibraryItem[] | null = null
  private subs = new Set<() => void>()
  set = (items: readonly LibraryItem[]): void => {
    this.items = items
    for (const f of this.subs) f()
  }
  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f)
    return () => this.subs.delete(f)
  }
  get = (): readonly LibraryItem[] | null => this.items
}

function Thumb({ item, dark }: { item: LibraryItem; dark: boolean }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let live = true
    void exportToSvg({
      elements: item.elements.filter((e) => !e.isDeleted) as never,
      appState: { exportBackground: false, viewBackgroundColor: 'transparent', exportWithDarkMode: dark } as never,
      files: null,
      exportPadding: 4,
    }).then((svg: SVGSVGElement) => {
      if (!live || !ref.current) return
      svg.removeAttribute('width')
      svg.removeAttribute('height')
      ref.current.replaceChildren(svg)
    }).catch(() => {})
    return () => {
      live = false
    }
  }, [item, dark])
  return <span className="amx-lib-thumb" ref={ref} aria-hidden="true" />
}

export default function LibraryPanel({ api, feed, dark, view }: {
  api: ExcalidrawImperativeAPI
  feed: LibraryFeed
  dark: boolean
  /** 引擎此刻在查看模式(appState.viewModeEnabled,视图岛 / ⌥R 随时切):不能往画布里插 */
  view: boolean
}): React.JSX.Element {
  const { t } = useI18n()
  const engine = shellEngine(api)
  // 渲染时的 view 可能落后一拍:真插入之前再问一次引擎
  const viewing = (): boolean => !!api.getAppState().viewModeEnabled
  const items = useSyncExternalStore(feed.subscribe, feed.get, feed.get)
  // 第一次打开:画布还没报过素材库变化,读一次(之后跟 onLibraryChange)
  useEffect(() => {
    if (feed.items || !engine) return
    void engine.library().then((list) => {
      if (!feed.items) feed.set(list)
    })
  }, [engine, feed])
  const list = (items ?? []).filter((i) => i.status !== 'deleted')
  return (
    <div className="amx-lib" data-testid="board-library" data-dark={dark || undefined}>
      {list.length ? (
        <div className="amx-lib-grid">
          {list.map((item) => (
            <div key={item.id} className="amx-lib-cell" data-id={item.id}>
              <button
                type="button"
                className="amx-lib-item"
                title={t('boardlib.insert')}
                aria-label={t('boardlib.insert')}
                disabled={view}
                draggable={!view}
                onDragStart={(e) => {
                  if (viewing()) return void e.preventDefault()
                  e.dataTransfer.setData(LIBRARY_MIME, serializeLibraryAsJSON([item] as never))
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={() => { if (!viewing()) engine?.insert({ elements: item.elements, position: 'center', files: null }) }}
              >
                <Thumb item={item} dark={dark} />
              </button>
              <button
                type="button"
                className="amx-lib-remove"
                title={t('boardlib.remove')}
                aria-label={t('boardlib.remove')}
                onClick={() => void api.updateLibrary({ libraryItems: ((cur: readonly LibraryItem[]) => cur.filter((i) => i.id !== item.id)) as never })}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="amx-lib-empty">{t('boardlib.empty')}</p>
      )}
      <p className="amx-lib-note">{t('boardlib.note')}</p>
    </div>
  )
}
