/** Build the self-hosted browser engine and fonts from the pinned Obsidian distribution.
 * Its prod ESM imports unpublished workspace packages. The standalone IIFE uses the host's React.
 * This script runs in a child process so a valid local build can skip patching and copying again. */
const fs = require('fs')
const path = require('path')

const pkgDir = path.resolve(__dirname, '../node_modules/@excalidraw/excalidraw')
const outDir = path.resolve(__dirname, '../assets')
const stamp = path.join(outDir, '.version')
const { version } = require(path.join(pkgDir, 'package.json'))

// ⚠️ CSS 取 dist/prod 那份而**不是** dist/obsidian 的同名文件:两份是同一套类名(同源构建),但 obsidian
//    档里 --editor-container-padding 之类的值写成了 Obsidian 的设计 token(var(--size-4-2)/--text-color)。
//    在我们这儿解析不出来 → 整条 FixedSideContainer 的 inset 塌成 0,汉堡菜单与工具栏叠在左上角。
const SRC = {
  'excalidraw.js': path.join(pkgDir, 'dist', 'obsidian', 'excalidraw.production.min.js'),
  'excalidraw.css': path.join(pkgDir, 'dist', 'prod', 'index.css'),
  'ink-LICENSE.txt': path.join(__dirname, '../src/ink/LICENSE.txt'),
}
const FONTS = path.join(pkgDir, 'dist', 'prod', 'fonts')

/** 手写笔补丁的逻辑在 src/penInput.ts。
 *  钩子按 fork 0.18.122 的压缩原文匹配，每处必须恰好命中一次。升级 fork 时对照上游实现。
 *  修改后增加 PEN_PATCH，确保 postinstall 重建已有副本。 */
const PEN_PATCH = 7
const PEN_HOOK = 'globalThis.__forsionPenInput'
const REMOVE_POINTER = 'let o=ve.pointers.size>=2;ve.pointers.delete(t.pointerId),o&&ve.pointers.size<2&&this.state.scrollConstraints&&this.viewport.releaseOverscroll()'
const FREEDRAW_END = 'let u=He(o,this.state),m=a.points,w=u.x-a.x,b=u.y-a.y;w===m[0][0]&&b===m[0][1]&&(b+=1e-4,w+=1e-4);let D=a.simulatePressure?[]:[...a.pressures,o.pressure];this.scene.mutateElement(a,{points:[...m,k(w,b)],pressures:D})'
const PEN_PATCHES = [
  // #12612: only the scheduled RAF move must commit before paint. The
  // immediate flush() at pointerup keeps the enclosing event's batching.
  [
    'Nc=A=>{let e=null,t=null,o=()=>{e=window.requestAnimationFrame(',
    'Nc=(A,schedule=cb=>window.requestAnimationFrame(cb))=>{let e=null,t=null,o=()=>{e=schedule(',
  ],
  [
    'Ib=A=>Nc(e=>{(0,ZY.unstable_batchedUpdates)(A,e)})',
    'Ib=A=>Nc(e=>{(0,ZY.unstable_batchedUpdates)(A,e)},cb=>window.requestAnimationFrame(time=>ZY.flushSync(()=>cb(time))))',
  ],
  // #12621: the fork generates a plain shape and a separate custom-brush
  // path. Preserve both contracts (hit testing and SVG export use them too).
  ['$fA=A=>abA(hv(A))', `$fA=A=>${PEN_HOOK}?.liveSvgPath?.(A,"plain",Qv(A),tbA)??abA(hv(A))`],
  ['Q0=A=>_fA(WfA(A))', `Q0=A=>${PEN_HOOK}?.liveSvgPath?.(A,"custom",0,tbA,ow)??_fA(WfA(A))`],
  // Paste, tool changes and unmount can finalize a stroke before pointerup.
  [
    'componentDidUpdate(t,o){!this._initialized',
    `componentDidUpdate(t,o){if(o.newElement&&o.newElement!==this.state.newElement)${PEN_HOOK}?.finishOutline?.(o.newElement);!this._initialized`,
  ],
  [
    'componentWillUnmount(){this.api={...this.api,isDestroyed:!0}',
    `componentWillUnmount(){if(this.state.newElement)${PEN_HOOK}?.finishOutline?.(this.state.newElement);this.api={...this.api,isDestroyed:!0}`,
  ],
  // 钩子 1:画布按下的最开头 —— 要赶在 maybeCleanupAfterMissingPointerUp 收掉正在画的那一笔之前。`ve` = 引擎的手势表
  [
    'M(this,"handleCanvasPointerDown",t=>{',
    `M(this,"handleCanvasPointerDown",t=>{if(${PEN_HOOK}?.down(t,this.state,ve,this))return;`,
  ],
  // 钩子 2:按下后建拖动监听。`l` = pointerDownState,`t` = 这次按下的事件,`He` = viewportCoordsToSceneCoords
  [
    'let c=this.onPointerMoveFromPointerDownHandler(l),C=this.onPointerUpFromPointerDownHandler(l),',
    `let[c,C]=(${PEN_HOOK}?.wrap??((a,b)=>[a,b]))(this.onPointerMoveFromPointerDownHandler(l),this.onPointerUpFromPointerDownHandler(l,t.pointerId),l,t,this.state,A=>He(A,this.state),this),`,
  ],
  // Reduce trailing at tight corners on new plain stylus strokes. Named brushes use
  // their own stroke options, saved strokes retain their original streamline.
  [
    'streamline:t.pointerType!=="mouse"?d3:vc',
    'streamline:t.pointerType==="pen"&&!g?0.08:t.pointerType!=="mouse"?d3:vc',
  ],
  // 钩子 3:自由画笔每帧追加点。`t` = pointerDownState
  [
    'if(c.type==="freedraw"){let C=c.points,B=i.x-c.x,d=i.y-c.y,E=C.length>0&&C[C.length-1];if(!(E&&E[0]===B&&E[1]===d)){let p=this.state.currentStrokeOptions,u=c.simulatePressure?c.pressures:[...c.pressures,p?.constantPressure?1:o.pressure];this.scene.mutateElement(c,{points:[...C,k(B,d)],pressures:u},{informMutation:!1,isDragging:!1}),this.setState({newElement:c})}}',
    `if(c.type==="freedraw"){let __fp=${PEN_HOOK}?.freedraw(c,t,this.state);if(__fp!==void 0)__fp&&(this.scene.mutateElement(c,__fp,{informMutation:!1,isDragging:!1}),this.setState({newElement:c}));else{let C=c.points,B=i.x-c.x,d=i.y-c.y,E=C.length>0&&C[C.length-1];if(!(E&&E[0]===B&&E[1]===d)){let p=this.state.currentStrokeOptions,u=c.simulatePressure?c.pressures:[...c.pressures,p?.constantPressure?1:o.pressure];this.scene.mutateElement(c,{points:[...C,k(B,d)],pressures:u},{informMutation:!1,isDragging:!1}),this.setState({newElement:c})}}}`,
  ],
  // #12704：记录引擎实际接收的接触点，范围包括笔侧键启动的平移。
  [
    'updateGestureOnPointerDown(t){ve.pointers.set(',
    `updateGestureOnPointerDown(t){this.forsionPinchFrame.flush();${PEN_HOOK}?.trackContact?.(ve,t,this.id,this.removeGesturePointer),ve.pointers.set(`,
  ],
  // 双指移动 / 缩放:moveTouch 记位置,每帧用 pinchView 算一次视口(Ib = 引擎自己的逐帧节流,画之前就提交)。
  // `QN` = 正在操作嵌入的 PDF(引擎此时不响应双指),`Zr` = 缩放上下限
  [
    'M(this,"updateMultiTouchGesture",t=>{',
    `M(this,"forsionPinchFrame",Ib(()=>{let view=${PEN_HOOK}?.pinchView?.(ve,this.state,Zr);view&&(this.viewport.translate({zoom:{value:view.zoom},scrollX:view.scrollX,scrollY:view.scrollY,shouldCacheIgnoreZoom:!0},{zoomPreConstrained:!0}),this.viewport.isLockedTransitionPending||this.resetShouldCacheIgnoreZoomDebounced())}));
     M(this,"updateMultiTouchGesture",t=>{if(!QN(this.state)&&${PEN_HOOK}?.moveTouch?.(ve,t,this.id)){this.forsionPinchFrame();return}`,
  ],
  [
    `M(this,"removePointer",t=>{fB&&this.resetContextMenuTimer(),t.type==="pointercancel"&&this.bucketFill.cancel();${REMOVE_POINTER}});`,
    `M(this,"removeGesturePointer",t=>{let o=ve.pointers.size>=2;ve.pointers.delete(t),ve.forsionContacts?.delete(t),o&&ve.pointers.size<2&&this.state.scrollConstraints&&this.viewport.releaseOverscroll()});
     M(this,"removePointer",t=>{fB&&this.resetContextMenuTimer(),t.type==="pointercancel"&&this.bucketFill.cancel(),this.forsionPinchFrame.flush(),this.removeGesturePointer(t.pointerId),this.forsionPinchEnd()});
     M(this,"forsionPinchEnd",()=>{ve.forsionPinch?.board===this.id&&!ve.pointers.size&&this.state.cursorButton==="down"&&this.setState({cursorButton:"up"})});
     M(this,"handlePointerCancel",t=>{if(${PEN_HOOK}?.ownsContact?.(ve,t.pointerId,this.id)){this.removePointer(t);if(this.lastPointerDownEvent?.pointerId===t.pointerId)this.missingPointerEventCleanupEmitter.trigger(t).clear()}});`,
  ],
  [
    'onPointerCancel:this.removePointer,onTouchMove:this.handleTouchMove',
    `onPointerCancel:t=>${PEN_HOOK}?.ownsContact?this.handlePointerCancel(t.nativeEvent):this.removePointer(t),onTouchMove:this.handleTouchMove`,
  ],
  [
    '_e(document,"pointerup",this.removePointer,{passive:!1}),',
    '_e(document,"pointerup",this.removePointer,{passive:!1}),_e(document,"pointercancel",this.handlePointerCancel),',
  ],
  [
    've.pointers.clear(),ve.lastCenter=null',
    've.pointers.clear(),ve.forsionContacts?.clear(),ve.lastCenter=null',
  ],
  [
    'this.state.previousSelectedElementIds,this.state)}):ve.pointers.clear())',
    `this.state.previousSelectedElementIds,this.state)}):(${PEN_HOOK}?.endTouches?${PEN_HOOK}.endTouches(ve,this.removeGesturePointer):ve.pointers.clear(),this.forsionPinchEnd()))`,
  ],
  // 旧 fork 的 Up 是模块变量。平移只跟着、也只结束自己的按压：别的手指在画布外移动时，引擎原样会把它当成同一根，画布猛跳一下。
  [
    'window.removeEventListener("pointermove",n),window.removeEventListener("pointerup",g),window.removeEventListener("blur",g),n.flush()});return window.addEventListener("blur",g),window.addEventListener("pointermove",n,{passive:!0}),window.addEventListener("pointerup",g),!0',
    `window.removeEventListener("pointermove",own),window.removeEventListener("pointerup",cancelPan),window.removeEventListener("blur",g),window.removeEventListener("pointercancel",cancelPan,true),n.flush()});
     const own=e=>{if(e.pointerId===t.pointerId)n(e)},cancelPan=e=>{if(e.pointerId===t.pointerId)g()};
     return window.addEventListener("blur",g),window.addEventListener("pointermove",own,{passive:!0}),window.addEventListener("pointerup",cancelPan),window.addEventListener("pointercancel",cancelPan,true),!0`,
  ],
  // 取消橡皮擦时收掉轨迹和待删除预览，正常松手仍会提交。
  [
    'let E=this.lastPointerDownEvent,h=this.lastPointerUpEvent||this.lastPointerMoveEvent;if(ig(this.state)&&E&&h)',
    'let E=this.lastPointerDownEvent,h=this.lastPointerUpEvent||this.lastPointerMoveEvent;if(ig(this.state)&&o.type==="pointercancel"){this.eraserTrail.endPath(),this.restoreReadyToEraseElements();return}if(ig(this.state)&&E&&h)',
  ],
  // 补收笔沿用最后的实际采样。真正的抬笔继续用引擎原有的终点算法。
  [
    'onPointerUpFromPointerDownHandler(t){return Bo(o=>',
    'onPointerUpFromPointerDownHandler(t,originPointerId){return Bo(o=>',
  ],
  [
    `a?.type==="freedraw"){${FREEDRAW_END},this.actionManager.executeAction(sa);return}`,
    `a?.type==="freedraw"){let finish=${PEN_HOOK}?.finishStroke?.(a,o,originPointerId,e=>He(e,this.state));if(finish===void 0){${FREEDRAW_END}}else if(finish)this.scene.mutateElement(a,finish);this.actionManager.executeAction(sa);return}`,
  ],
]
/** 文案补丁(走查续七 7.6):引擎不导出 i18n,语言包是模块私有的。插两个钩子,逻辑在
 *  src/boardText.ts:
 *  - 文案查表 `L` 的最开头:宿主给了某个键的译文就用宿主的(白板菜单的「复制 / 创建副本」对齐图像工作室)。
 *  - 快捷键格式化 `gA`:宿主给了就用宿主的(mac 写 ⇧⌘E 这类系统符号)。
 *  两个钩子都是「宿主不答(undefined)就走引擎原路」;规则同上(逐字匹配、恰好一次),改了把 TEXT_PATCH 加一。 */
const TEXT_PATCH = 1
const TEXT_PATCHES = [
  // `$0` = 当前语言 { code }
  ['L=(A,e,t)=>{if($0.code.startsWith(X0))', 'L=(A,e,t)=>{let __fl=globalThis.__forsionBoardText?.label(A,$0.code);if(__fl!==void 0)return __fl;if($0.code.startsWith(X0))'],
  ['var gA=A=>A.replace(', 'var gA=A=>globalThis.__forsionBoardText?.shortcut(A)??A.replace('],
]
/** 纸面底色补丁(12-11 方案 A,逻辑在 src/paper.ts):引擎的导出 / 复制为 PNG / SVG 都进 eE,底色是「跟纸面」
 *  (transparent)时换成导出那一刻的纸面色。钩子不答(undefined)就走引擎原值。规则同上,改了把 PAPER_PATCH 加一。 */
const PAPER_PATCH = 2
const PAPER_PATCHES = [
  // eE(类型, 元素, appState, 文件, { exportBackground, exportPadding, viewBackgroundColor: r, … })
  [
    'eE=async(A,e,t,o,{exportBackground:i,exportPadding:a=BI,viewBackgroundColor:r,name:n=t.name||c3,fileHandle:g=null,exportingFrame:s=null})=>{',
    'eE=async(A,e,t,o,{exportBackground:i,exportPadding:a=BI,viewBackgroundColor:r,name:n=t.name||c3,fileHandle:g=null,exportingFrame:s=null})=>{r=globalThis.__forsionBoardPaper?.exportBackground?.(r,t,A,i)??r;',
  ],
]
// 工具切换等计时器会让首个触摸用旧工具起手，松手时再把抓手切回选择。
// 工具栏在本次事件里提交。每张画布各自丢弃这次选择之前排队的切换，避免快捷键覆盖后点的工具。
function scheduleTool(app, options, apply) {
  if (options.__forsionToolbar) {
    app.__forsionToolbarTurn = {}
    apply()
    return
  }
  const turn = app.__forsionToolbarTurn
  setTimeout(() => {
    if (turn === app.__forsionToolbarTurn) apply()
  })
}

/** 宿主外壳补丁(外壳 B + D,逻辑在 src/shell/*):
 *  - api 上挂 `__forsionShell`:按名字执行动作、流程图建节点、开始改字、插入元素、读素材库。`key` = App 实例,
 *    和 LayerUI 里拿到的 app 是同一个对象,画布用它在 WeakMap 里登记右栏容器。
 *  - LayerUI 画属性面板那一段(桌面那份,托盘档不动):宿主给了右栏容器(`globalThis.__forsionBoardProps(app)` 返回元素)
 *    就把完整面板 Sx 画进去(portal 留着引擎的 React 上下文),否则走原式。显隐门(`he`)不动。
 *    岛照旧带原式的 `App-menu__left`:改字时文字编辑器按它认「点的是属性面板」,不交稿、改完把焦点还给文本框;版式在 shell.css 归零。
 *  - 手机档(formFactor phone)的 LayerUI 是另一个组件(底栏 `App-bottom-bar` 里一排 VsA = mobile-shape-actions),
 *    桌面那段不在这里跑。同一个钩子在 VsA 那唯一的调用点前再问一次:手机选中抽屉的「更多」页登记了容器,
 *    就把同一块完整面板 Sx 画进去(src/phone/PhoneDrawer.tsx);底栏那排 VsA 照旧(撤销 / 重做 / 收尾 finalize 都在它里面)。
 *    VsA 的两组各加一个稳定类名(属性组 amx-vsa-props、撤销组 amx-vsa-undo,phone.css 认它们,不靠子节点顺序 ——
 *    画布还会往这张岛里插笔排挂点);完整面板在抽屉里时属性组不渲染:两边的取色控件读同一个 openPopup,都挂着就一次开出两张弹层。
 *  钩子不答(undefined / null)就是引擎原样。规则同上,改了把 SHELL_PATCH 加一。 */
const SHELL_PATCH = 5
const SHELL_PATCHES = [
  // setActiveTool 的 o 是本次调用的选项。保留引擎的工具检查和选区重置。
  [
    'n.type==="image"&&this.onImageToolbarButtonClick(),setTimeout(()=>{this.setState(g=>{let s={snapLines:',
    `n.type==="image"&&this.onImageToolbarButtonClick(),(${scheduleTool})(this,o,()=>{this.setState(g=>{let s={snapLines:`,
  ],
  // App 构造 api 的唯一一处。executeAction(动作, 来源, 值):来源不是 "api" 时照样过「交互已禁用」的门(查看模式下不改)
  [
    'onStateChange:this.onStateChange,onEvent:this.onEvent',
    'onStateChange:this.onStateChange,onEvent:this.onEvent,__forsionShell:{key:this,run:(n,v)=>{let a=this.actionManager.actions[n];return a?(this.actionManager.executeAction(a,"ui",v),!0):!1},flow:e=>this.flowchart.handleKeyEvent(e),editText:o=>this.startTextEditing(o),insert:o=>this.addElementsFromPasteOrLibrary(o),library:()=>this.library.getLatestLibrary()}',
  ],
  // LayerUI:`E` = app,`e` = appState,`A` = actionManager,`ao` = Island,`Sx` = 常规档完整面板
  [
    'J=()=>(0,MA.jsx)(aB,{heading:"selectedShapeActions",className:iA("selected-shape-actions zen-mode-transition"',
    'J=()=>{let __fsP=globalThis.__forsionBoardProps?.(E);return __fsP?globalThis.ReactDOM.createPortal((0,MA.jsx)(ao,{className:"App-menu__left amx-props-island",padding:2,children:(0,MA.jsx)(Sx,{appState:e,elementsMap:E.scene.getNonDeletedElementsMap(),renderAction:A.renderAction,app:E})}),__fsP):__fsJ()},__fsJ=()=>(0,MA.jsx)(aB,{heading:"selectedShapeActions",className:iA("selected-shape-actions zen-mode-transition"',
  ],
  // 手机档 LayerUI:`l` = app,`A` = appState,`t` = actionManager,`Yt` = 本模块的 jsx 运行时;`ao` / `Sx` 同上(整包同一作用域)
  [
    '(0,Yt.jsx)(VsA,{appState:A,elementsMap:l.scene.getNonDeletedElementsMap(),renderAction:t.renderAction,app:l,setAppState:o})',
    '(()=>{let __fsP=globalThis.__forsionBoardProps?.(l);return __fsP?globalThis.ReactDOM.createPortal((0,Yt.jsx)(ao,{className:"App-menu__left amx-props-island",padding:2,children:(0,Yt.jsx)(Sx,{appState:A,elementsMap:l.scene.getNonDeletedElementsMap(),renderAction:t.renderAction,app:l})}),__fsP):null})(),(0,Yt.jsx)(VsA,{appState:A,elementsMap:l.scene.getNonDeletedElementsMap(),renderAction:t.renderAction,app:l,setAppState:o})',
  ],
  // VsA 自己(`o` = app,`I` = 间距,`t` = renderAction,`dA` = 本模块的 jsx 运行时):属性组 / 撤销组
  [
    'children:[(0,dA.jsxs)("div",{style:{display:"flex",flexDirection:"row",gap:I,flex:1},children:[r.strokeColor',
    'children:[globalThis.__forsionBoardProps?.(o)?null:(0,dA.jsxs)("div",{className:"amx-vsa-props",style:{display:"flex",flexDirection:"row",gap:I,flex:1},children:[r.strokeColor',
  ],
  [
    '(0,dA.jsxs)("div",{style:{display:"flex",flexDirection:"row",gap:I},children:[(0,dA.jsx)("div",{className:"compact-action-item",children:t("undo")})',
    '(0,dA.jsxs)("div",{className:"amx-vsa-undo",style:{display:"flex",flexDirection:"row",gap:I},children:[(0,dA.jsx)("div",{className:"compact-action-item",children:t("undo")})',
  ],
]
/** Drawing finished ink again (logic in src/scrollPaint.ts): what a pan or an eraser move draws. Without the hooks the
 *  engine draws everything every time. Same rules as above; a change here adds one to PAINT_PATCH. */
const PAINT_PATCH = 1
const PAINT_HOOK = 'globalThis.__forsionScrollPaint'
const PAINT_PATCHES = [
  // renderStaticScene. `j_` calls itself from the hook with `forsionPart` set.
  [
    'j_=({canvas:A,rc:e,elementsMap:t,allElementsMap:o,visibleElements:i,scale:a,appState:r,renderConfig:n})=>{if(A===null)return;let{renderGrid:g=!0',
    `j_=__fs=>{if(__fs.canvas&&!__fs.forsionPart&&${PAINT_HOOK}?.paintStatic(__fs,j_))return;let{canvas:A,rc:e,elementsMap:t,allElementsMap:o,visibleElements:i,scale:a,appState:r,renderConfig:n}=__fs;if(A===null)return;let{renderGrid:g=!0`,
  ],
  // StaticCanvas: also hand over the scene nonce and the state it compares itself (`ZQA`).
  [
    'kk({canvas:i,rc:A.rc,scale:A.scale,elementsMap:A.elementsMap,allElementsMap:A.allElementsMap,visibleElements:A.visibleElements,appState:A.appState,renderConfig:A.renderConfig},Ku())',
    'kk({canvas:i,rc:A.rc,scale:A.scale,elementsMap:A.elementsMap,allElementsMap:A.allElementsMap,visibleElements:A.visibleElements,appState:A.appState,renderConfig:A.renderConfig,canvasNonce:A.canvasNonce,paintState:ZQA(A.appState)},Ku())',
  ],
  // The map of drawn elements is made again for every scroll position although nothing in it depends on one.
  [
    '{elementsMap:c,newElementCanvasElement:C}=this.getRenderableElementsMap({elements:I,editingTextElement:s,newElement:l})',
    `{elementsMap:c,newElementCanvasElement:C}=(${PAINT_HOOK}?.keepMap??((_,__,f)=>f()))(this,[I,s,l,e],()=>this.getRenderableElementsMap({elements:I,editingTextElement:s,newElement:l}))`,
  ],
  // Grid: lines and dashes sit at fixed places of the board. By default both depend on the scroll position, so a line drawn
  // at the edge would not continue the one that was moved.
  ['a.value===1&&A.translate(C%1?0:.5,B%1?0:.5)', 'a.value===1&&A.translate(.5,.5)'],
  [
    'A.beginPath(),A.setLineDash(p?[]:m),A.strokeStyle=p?I:c,A.moveTo(h,B-e)',
    'A.lineDashOffset=(B-e-i)%(4*u+2*E),A.beginPath(),A.setLineDash(p?[]:m),A.strokeStyle=p?I:c,A.moveTo(h,B-e)',
  ],
  [
    'A.beginPath(),A.setLineDash(p?[]:m),A.strokeStyle=p?I:c,A.moveTo(C-e,h)',
    'A.lineDashOffset=(C-e-o)%(4*u+2*E),A.beginPath(),A.setLineDash(p?[]:m),A.strokeStyle=p?I:c,A.moveTo(C-e,h)',
  ],
  // Bounds of a freehand stroke.
  ['gbA=A=>{let[e,t,o,i]=fl(A.points)', `gbA=A=>{let[e,t,o,i]=(${PAINT_HOOK}?.pointBounds??fl)(A.points)`],
  // The eraser moved without marking or releasing anything: nothing to draw (its trail draws itself).
  [
    'let i=this.eraserTrail.addPointToPath(o.x,o.y,t.altKey);this.elementsPendingErasure=new Set(i)',
    `let i=this.eraserTrail.addPointToPath(o.x,o.y,t.altKey);if(${PAINT_HOOK}?.sameErasure(this.elementsPendingErasure,i))return;this.elementsPendingErasure=new Set(i)`,
  ],
]
function applyPatches(src, patches, what) {
  for (const [from, to] of patches) {
    const n = src.split(from).length - 1
    if (n !== 1) throw new Error(`[excalidraw-assets] ${what}补丁点命中 ${n} 次(应为 1):${from.slice(0, 60)}…  fork 版本变了?见补丁表的注释`)
    src = src.replace(from, () => to)
  }
  return src
}
function patchEngine(src) {
  src = applyPatches(applyPatches(applyPatches(src, PEN_PATCHES, '手写笔'), TEXT_PATCHES, '文案'), PAPER_PATCHES, '纸面底色')
  src = applyPatches(src, SHELL_PATCHES, '外壳')
  src = applyPatches(src, PAINT_PATCHES, '增量绘制')
  return `${src}\n;globalThis.__forsionPenPatch=${PEN_PATCH};globalThis.__forsionTextPatch=${TEXT_PATCH};globalThis.__forsionPaperPatch=${PAPER_PATCH};globalThis.__forsionShellPatch=${SHELL_PATCH};globalThis.__forsionPaintPatch=${PAINT_PATCH};\n`
}
const STAMP = `+pen${PEN_PATCH}+text${TEXT_PATCH}+paper${PAPER_PATCH}+shell${SHELL_PATCH}+paint${PAINT_PATCH}`
const nonEmpty = (p) => {
  try {
    return fs.statSync(p).size > 0
  } catch {
    return false
  }
}

// 幂等戳:版本号 + **产物真的还在**。只看版本号的话,产物被清掉/拷坏时这里会直接跳过,
// 留下一个「装过了但白板 404」的坑(而 404 要到用户点开画板才暴露)。
const complete = Object.keys(SRC).every((f) => nonEmpty(path.join(outDir, f))) && fs.existsSync(path.join(outDir, 'fonts'))
try {
  if (complete && fs.readFileSync(stamp, 'utf8') === `${version}${STAMP}`) process.exit(0)
} catch {
  /* 无戳 / 读不动 → 重拷 */
}

// ⚠️ 先验源、再删旧:反过来的话源缺失时会先把上一份能用的副本清空再抛错,
//    把「装不上」升级成「本来能跑的也跑不了了」。
for (const [name, src] of Object.entries(SRC)) {
  if (!nonEmpty(src)) throw new Error(`[excalidraw-assets] 源文件缺失或为空:${src}(${name});fork 的产物布局变了?`)
}
if (!fs.existsSync(FONTS)) throw new Error(`[excalidraw-assets] 字体目录缺失:${FONTS}`)
// 补丁也算「验源」:打不上就在删旧副本之前抛
const engine = patchEngine(fs.readFileSync(SRC['excalidraw.js'], 'utf8'))

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.cpSync(FONTS, path.join(outDir, 'fonts'), { recursive: true })
for (const name of ['excalidraw.css', 'ink-LICENSE.txt']) fs.copyFileSync(SRC[name], path.join(outDir, name))
fs.writeFileSync(path.join(outDir, 'excalidraw.js'), engine)
fs.writeFileSync(stamp, `${version}${STAMP}`)
console.log('[excalidraw-assets] engine + fonts', version, '->', outDir)
