/** Xuan agent core: what Tangu's board_edit / board_look run on the client. Exposed by the renderer's `open()` as
 *  `agent`; the host feature-detects `agent?.version === 1`. Needs the engine loaded (open() awaits engineReady()). */
import type { AgentEngine, XuanAgentCore } from './types'
import { createLibEngine, libOf } from './engine'
import { editScene } from './edit'
import { checkScene } from './check'
import { renderScene } from './render'

export type { XuanAgentCore, AgentEditRequest, AgentEditResult, BoardLayoutIssue, BoardOp, BoardGraph, RenderOptions } from './types'

export function createAgentCore(engine: AgentEngine = createLibEngine()): XuanAgentCore {
  return {
    version: 1,
    edit: (scene, req) => editScene(engine, scene, req),
    check: (scene, onlyIds) => checkScene(scene, onlyIds),
    render: (scene, opts) => renderScene(libOf(), engine, scene, opts),
  }
}
