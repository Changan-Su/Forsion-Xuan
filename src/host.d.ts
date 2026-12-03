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
}
declare module '*.css'
