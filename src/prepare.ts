import React from 'react'
import * as ReactDOMLegacy from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import { registerMessages } from '@xuan/host'
import { getBoardUiMode } from './boardUiMode'
import { boardHighlightColor } from './signal'
import './boardText' // 文案 / 快捷键钩子,必须在引擎脚本执行前装好(见 boardText.ts)
import './paper' // 导出时「跟纸面」的底色钩子(见 paper.ts)

registerMessages({
  'boardengine.assetLoadFailed': {
    zh: '画板引擎资源加载失败：{url}（自托管副本缺失？重跑 npm run postinstall）',
    en: 'Whiteboard engine assets failed to load: {url} (self-hosted copy missing? Re-run npm run postinstall)',
  },
  'boardengine.libMissing': {
    zh: '画板引擎已加载但没挂上 ExcalidrawLib',
    en: 'Whiteboard engine loaded but did not expose ExcalidrawLib',
  },
})

/** fork 的 obsidian 档还会伸手去全局 `app` 里拿宿主插件要配置(缩放上下限 / 笔模式手势 / 画布上限 /
 *  UI 模式)。我们不是 Obsidian,给它一份**纯配置**的假宿主:标量值逐个抄自插件的 DEFAULT_SETTINGS
 *  与 ExcalidrawConfig,方法一律返回空让引擎自己走兜底(每处调用点都写了 `??` 或 null 分支,已逐条核过)。
 *  ⚠️ 这是引擎唯一的宿主耦合面(下面这些成员就是全部)。升级 fork 版本时先 grep 一遍
 *  `app.plugins.plugins` 的读取点,多出来的字段会以 undefined 静默降级,不会报错。 */
const host = {
  // ⚠️ 属性面板形态的**真出口**是这个:引擎每次布局都回调一次(不缓存),所以读我们的偏好即可
  //    实时生效,不必重挂画布,也不用再调 api.setDesktopUIMode()。
  getPreferredUIMode: getBoardUiMode,
  settings: {
    get desktopUIMode() {
      return getBoardUiMode()
    },
    tabletUIMode: 'compact',
    phoneUIMode: 'mobile',
    disableContextMenu: false,
    disableDoubleClickTextEditing: false,
    penModeCrosshairVisible: true,
    penModeDoubleTapEraser: true,
    penModeSingleFingerPanning: true,
    syncElementLinkWithText: false,
    zoomMax: 30,
    zoomMin: 0.1,
    zoomStep: 0.05,
    zoomToFitMaxLevel: 2,
  },
  excalidrawConfig: { areaLimit: 16777216, widthHeightLimit: 32767 },
  /** ⚠️ 这份画布**三端复用**(desktop / web / mobile),所以不能一律报 desktop:引擎拿它选
   *  phoneUIMode / 触摸手势 / 上下文菜单分支,写死 isDesktop 会让手机永远走桌面档。
   *  引擎内部自己也有一套 UA 嗅探,但只在拿不到宿主时才用 —— 我们既然给了宿主,就得把这份答对。
   *  它被引擎缓存(每页算一次),所以按 UA + 屏幕短边判一次就够。 */
  getObsidianDevice: () => {
    const ua = navigator.userAgent
    const android = /Android/i.test(ua)
    // iPadOS 13+ 的 UA 伪装成 Mac,靠触摸点区分(与引擎自己那段同款判据)
    const ios = /iPad|iPhone|iPod/.test(ua) || (/Mac/.test(ua) && 'ontouchend' in document)
    const mobileOS = android || ios
    const phone = mobileOS && Math.min(screen.width, screen.height) < 600
    return {
      isDesktop: !mobileOS,
      isPhone: phone,
      isTablet: mobileOS && !phone,
      isMobile: mobileOS,
      isMacOS: /Mac/.test(ua) && !ios,
      isWindows: /Win/.test(ua),
      isLinux: /Linux/.test(ua) && !android,
      isIOS: ios,
      isAndroid: android,
    }
  },
  // 选框 / 控制点 / 画框与绑定高亮:读 DESIGN 的 --signal(深色档已补偿画布滤镜,见 signal.ts);宿主没有就回 undefined,引擎用 rgba(0,118,255,a)
  getHighlightColor: boardHighlightColor,
  getMermaid: async () => null, // 没接 mermaid 转图
  loadFontFromFile: async () => null, // 本地字体库是 Obsidian 侧的东西
  activeExcalidrawView: null, // 引擎取不到就退回 document.body
  // Obsidian 的 [[ 补全,这里不提供;链接编辑器卸载时调 close(),缺了会在关链接框时整块白板崩掉
  attachInlineLinkSuggester: () => ({ close: () => {}, destroy: () => {} }),
  runAction: () => {}, // 引擎回调宿主命令(脚本库之类),我们没有
  getLabel: (key: string) => key, // 宿主侧文案表,原样回显 key(引擎自己的 i18n 不走这里)
}

const g = globalThis as unknown as Record<string, unknown>
g.React = React
g.ReactDOM = Object.assign({}, ReactDOMLegacy, ReactDOMClient)
g.ReactJSXRuntime = ReactJSXRuntime
// `app` 是个很招人的名字 —— 别整个盖掉别人的:已经有就只往它的插件表里塞一条。
const existing = g.app as { plugins?: { plugins?: Record<string, unknown> } } | undefined
if (existing?.plugins?.plugins) existing.plugins.plugins['obsidian-excalidraw-plugin'] = host
else g.app = { plugins: { plugins: { 'obsidian-excalidraw-plugin': host } } }
