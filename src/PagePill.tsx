/** 笔记本的页码岛:上一页、第几页 / 共几页(点开总览)、下一页;最后一页时换成「加一页」。 */
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'

registerMessages({
  'xuanbook.pages': { zh: '页面', en: 'Pages' },
  'xuanbook.prev': { zh: '上一页', en: 'Previous page' },
  'xuanbook.next': { zh: '下一页', en: 'Next page' },
  'xuanbook.add': { zh: '加一页', en: 'Add page' },
  'xuanbook.pull': { zh: '再拉一点，加一页', en: 'Keep pulling to add a page' },
  'xuanbook.release': { zh: '松手加一页', en: 'Release to add a page' },
})

export function PagePill({ index, count, onTurn, onAdd, onOverview }: {
  index: number
  count: number
  onTurn: (delta: -1 | 1) => void
  onAdd: () => void
  onOverview?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const label = `${index + 1} / ${count}`
  return (
    <div className="amx-pagepill" role="group" aria-label={t('xuanbook.pages')}>
      <button type="button" data-page="prev" title={t('xuanbook.prev')} aria-label={t('xuanbook.prev')} disabled={index <= 0} onClick={() => onTurn(-1)}><ChevronLeft size={16} /></button>
      {onOverview
        ? <button type="button" data-page="all" className="amx-pagepill-n" title={t('xuanbook.pages')} onClick={onOverview}>{label}</button>
        : <span className="amx-pagepill-n">{label}</span>}
      {index < count - 1
        ? <button type="button" data-page="next" title={t('xuanbook.next')} aria-label={t('xuanbook.next')} onClick={() => onTurn(1)}><ChevronRight size={16} /></button>
        : <button type="button" data-page="add" className="amx-pagepill-add" onClick={onAdd}><Plus size={15} />{t('xuanbook.add')}</button>}
    </div>
  )
}
