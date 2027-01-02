import type * as ExcalidrawLib from '@excalidraw/excalidraw'
import { translate } from '@xuan/host'
import { installPenInput } from './penInput'
import { installScrollPaint } from './scrollPaint'
const g = globalThis as unknown as Record<string, unknown>
const lib = g.ExcalidrawLib as typeof ExcalidrawLib | undefined
if (!lib) throw new Error(translate('boardengine.libMissing'))
// 手写笔补丁的钩子是拷副本时插进去的(见 penInput.ts);老副本没有它,白板照常能用、只是笔还是老手感。
installPenInput()
installScrollPaint()
if (g.__forsionPenPatch !== 7) console.warn('[board] 白板引擎副本的手写笔补丁过期，重跑 node build/copy-excalidraw-assets.cjs')
if (!g.__forsionTextPatch) console.warn('[board] 白板引擎副本没打文案补丁(菜单还是「拷贝 / 复制」),重跑 node build/copy-excalidraw-assets.cjs')
// 外壳补丁(build/engine.cjs 的 SHELL_PATCHES)不在:宿主外壳照样能挂,只是浮条 / 「+」/ 右栏属性 / 素材库按钮不出
if (g.__forsionShellPatch !== 4) console.warn('[board] 白板引擎副本没打外壳补丁(浮条 / 右栏属性不可用),重跑 npm run build')
// Without these hooks every frame of a pan draws the whole board again: slower, nothing else.
if (g.__forsionPaintPatch !== 1) console.warn('[board] the whiteboard engine copy has no scroll painting, run npm run build')

export const { Excalidraw, MainMenu, Footer, serializeAsJSON, serializeLibraryAsJSON, restoreElements, newElementWith, CaptureUpdateAction, exportToSvg, getCommonBounds } = lib
