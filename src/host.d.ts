declare module '@xuan/host' {
  type Text = (key: string, vars?: Record<string, unknown>) => string
  export const translate: Text
  export function translateFor(locale: 'en' | 'zh', key: string): string
  export function registerMessages(messages: Record<string, { zh: string; en: string }>): void
  export function useI18n(): { t: Text }
  export function useEscape(close: () => void): void
  export function reducedMotion(): boolean
  export function useNativeChromeExtras(extras: { where: 'main'; capLeftMax: number } | null): void
  export const UI_ZOOM_EVENT: string
  export function mountHostReact(element: HTMLElement, node: import('react').ReactNode, onDispose?: () => void): { render(node: import('react').ReactNode): void; dispose(): void }
  export function engineReady(): Promise<void>

  // ── 外壳 B + D 的两件宿主部件(宿主 @lcl/components 的 SelectionBar、@lcl/engine 的 OverlayAt)。
  //    老宿主没有:运行时是 undefined,画布不出浮条(选中后左侧引擎面板照旧出)。类型只写本插件用到的那几项。
  export interface SelectionBarTool {
    id: string
    title: string
    icon?: import('react').ReactNode
    color?: string
    label?: string
    on?: boolean
    menu?: { title: string; onOpen(anchor: HTMLElement): void }
    onRun(): void
  }
  export interface SelectionBarAction {
    id: string
    label: string
    icon?: import('react').ReactNode
    title?: string
    testId?: string
    pressed?: boolean
    onRun(): void
  }
  export const SelectionBar:
    | import('react').ComponentType<{
        tools?: SelectionBarTool[]
        actions: SelectionBarAction[]
        more?: SelectionBarAction[]
        moreLabel: string
        order?: 'tools' | 'actions'
        onClose?: () => void
      }>
    | undefined
  /** 视口 px 的 x / y(宿主自己反补偿 CSS zoom);关掉时宿主放退场。 */
  export const OverlayAt:
    | import('react').ComponentType<
        {
          x: number
          y: number
          anchorTop?: number
          prefer?: 'below' | 'above'
          center?: boolean
          alignEnd?: boolean
          margin?: number
          keep?: string
          innerRef?: (el: HTMLDivElement | null) => void
          className?: string
          style?: import('react').CSSProperties
          children?: import('react').ReactNode
        } & Omit<import('react').HTMLAttributes<HTMLDivElement>, 'style' | 'className' | 'children'>
      >
    | undefined
}
declare module '*.css'
