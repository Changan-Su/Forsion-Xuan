/** The engine-free half of the agent core, bundled for `node --test` (test/agent.test.cjs). */
export { editScene } from './edit'
export { checkScene, labelRoom } from './check'
export { selectForRender } from './select'
export { layeredLayout } from './layout'
export { parseMermaid } from './mermaid'
export { placeRelative, nudgeFree } from './place'
export { outlineExit, polygon, bbox, absPoints, labelAnchor } from './geom'
export { clampMaxSize, exportScale } from './render'
