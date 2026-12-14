import {
  LINE_LABELS,
  LINE_MEMBERS,
  SHAPE_LABELS,
  SHAPE_MEMBERS,
  type GroupState,
  type LineMember,
  type ShapeMember,
} from './BoardToolbar'
import { ArrowRight, Circle, Diamond, Minus, Square } from 'lucide-react'
import { registerMessages, useI18n } from '@xuan/host'
import type { BoardUi } from './boardUi'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

registerMessages({
  'panelextras.secPen': { zh: '笔', en: 'Pen' },
  'panelextras.secStroke': { zh: '笔触', en: 'Stroke' },
  'panelextras.capRound': { zh: '圆头', en: 'Round cap' },
  'panelextras.capButt': { zh: '方头', en: 'Flat cap' },
  'panelextras.secShape': { zh: '形状', en: 'Shape' },
  'panelextras.secLine': { zh: '线', en: 'Line' },
})

const SHAPE_ICON: Record<ShapeMember, typeof Square> = { rectangle: Square, diamond: Diamond, ellipse: Circle }
const LINE_ICON: Record<LineMember, typeof Square> = { arrow: ArrowRight, line: Minus }

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <fieldset className="amx-panelsec">
      <legend>{title}</legend>
      {children}
    </fieldset>
  )
}

export default function PanelExtras({
  api,
  ui,
  group,
}: {
  api: ExcalidrawImperativeAPI | null
  ui: BoardUi
  group: React.RefObject<GroupState>
}): React.JSX.Element | null {
  // ⚠️ hook 必须在 `if (!api)` 早退之前:本组件原先一个 hook 都没有,切语言时它不会自己重渲染
  //    (连 BoardToolbar 那两张 getter 表也要等父级重渲染才跟上)。订上 useI18n 顺带把这个补齐。
  const { t } = useI18n()
  if (!api) return null
  // 本地的当前工具改叫 tool —— `t` 让给 useI18n。
  const tool = ui.tool

  if ((SHAPE_MEMBERS as readonly string[]).includes(tool)) {
    return (
      <Section title={t('panelextras.secShape')}>
        <div className="amx-panelrow buttonList">
          {SHAPE_MEMBERS.map((m) => {
            const Icon = SHAPE_ICON[m]
            const on = tool === m
            return (
              <label
                key={m}
                className={on ? 'active' : ''}
                title={SHAPE_LABELS[m]}
                data-on={on || undefined}
                onClick={() => {
                  group.current.shape = m
                  api.setActiveTool({ type: m })
                }}
              >
                <Icon size={16} aria-label={SHAPE_LABELS[m]} />
              </label>
            )
          })}
        </div>
      </Section>
    )
  }

  if ((LINE_MEMBERS as readonly string[]).includes(tool)) {
    return (
      <Section title={t('panelextras.secLine')}>
        <div className="amx-panelrow buttonList">
          {LINE_MEMBERS.map((m) => {
            const Icon = LINE_ICON[m]
            const on = tool === m
            return (
              <label
                key={m}
                className={on ? 'active' : ''}
                title={LINE_LABELS[m]}
                data-on={on || undefined}
                onClick={() => {
                  group.current.line = m
                  api.setActiveTool({ type: m })
                }}
              >
                <Icon size={16} aria-label={LINE_LABELS[m]} />
              </label>
            )
          })}
        </div>
      </Section>
    )
  }

  return null
}
