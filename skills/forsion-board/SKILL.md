---
name: forsion-board
description: Read, draw and change Amadeus whiteboards (`.excalidraw.md`, drawn by Forsion Xuan) with board_read, board_edit, board_look and board_create. Use it before the first board_edit, whenever the user asks to sketch, diagram, map out, lay out or tidy something on a whiteboard (flowcharts, architecture, mind maps, timelines, state machines, org charts, user flows), or to explain or change what is on an existing board.
metadata:
  version: 1.0.0
  author: Forsion
  category: Forsion
---

# Forsion whiteboards

A whiteboard is an Amadeus note ending in `.excalidraw.md`. Never write it with file tools: its scene is versioned and
compressed, and the Forsion app keeps open boards in sync. Use the four board tools.

| Tool | Does | Notes |
|---|---|---|
| `board_read` | Lists elements: id, type, label / text, position, size, frame, connections; and the board's `revision`. | Filters: `query` (text search), `frame` (id or name), `region` ({x, y, width, height}), `ids` (full text); paging: `offset`, `limit`. |
| `board_edit` | Applies one batch: `ops`, or `graph`, or `mermaid` (+ `at`). | Needs `expectedRevision`. Reply: counts, new revision, `idMap`, layout issues. |
| `board_look` | Renders the board (or one `frame`, or some `ids`) to an image you can see. | `maxSize` px, default 1600, max 2400. |
| `board_create` | Makes a new empty board; `embedIn` appends `![[Name.excalidraw]]` to a note. | Never overwrites. |

## The loop: read → edit → look → fix

1. **Read.** `board_read` the board (filter big boards with `query` / `frame` / `region`). Note the `revision`, the ids
   you will touch, and where free space is. If you wrote this board earlier in the conversation, the reply starts with
   what the user changed since: respect it, do not undo or "tidy" the user's changes unless asked.
2. **Edit.** One logical step per `board_edit` (e.g. "add the five steps", then "connect them", then "colour the
   errors"). Pass the latest revision as `expectedRevision`.
3. **Look.** After the last edit of a task, call `board_look` once (whole board, or `frame` / `ids` for the part you
   changed) and check it with your own eyes: labels readable, nothing overlapping, arrows clear, layout balanced.
4. **Fix.** Address the layout issues the edit reported and what you saw, then look again. Stop after two or three
   fix rounds; tell the user what is left rather than looping.

## Revisions and stale replies

- Every `board_edit` reply carries the new `revision`; use it for the next edit. Do not reuse an older one.
- If the board changed since your revision (the user drew something, or another window saved), nothing is written and
  the reply says so, with the current listing and revision. Then: **re-read that listing, re-plan against what is there
  now, and send a new batch with the new revision.** Never resend the same batch blindly: ids may be gone, positions
  taken, labels already changed by the user. The user's edit wins.
- An `invalid` reply (errors like `op 3 (update): no element "r9"`) also writes nothing. Fix the named ops and resend
  the whole batch.

## Which input: ops, graph or mermaid

| Use | When |
|---|---|
| `graph` | A new diagram of boxes and arrows (flowchart, pipeline, architecture, dependency map, org chart). You give nodes + edges; the app lays them out (layered, `direction` `LR` default or `TB`) and sizes boxes to their labels. No coordinates. |
| `mermaid` | You already think in Mermaid. Supported offline: `flowchart` / `graph` (TD, TB, LR, RL, BT; shapes `[ ]` `( )` `(( ))` `{ }` …; edges `-->` `---` `-.->` `==>` with `\|label\|` or `-- label -->`; `A & B --> C`; `style id fill:…,stroke:…`) and `stateDiagram` (`A --> B : event`, `[*]`, `state "Long name" as A`, `<<choice>>`; no composite states). Sequence, class, ER, gantt, pie and other types are refused: draw them with `graph` or `ops`. `subgraph` / `classDef` lines are ignored; any other line it cannot read is an error naming the line (node ids: letters, digits, `_`). |
| `ops` | Precise changes: add a few shapes next to existing ones, relabel, restyle, move, delete, connect existing shapes, frames, free text. |

`graph` / `mermaid` and `ops` can go in one call: graph runs first and its node ids act as tempIds for the ops (e.g.
restyle one node, add a note beside it).

```json
{ "graph": { "direction": "LR",
    "nodes": [ { "id": "req", "label": "Request", "shape": "ellipse" },
               { "id": "auth", "label": "Signed in?", "shape": "diamond" },
               { "id": "app", "label": "Dashboard" }, { "id": "login", "label": "Sign-in page" } ],
    "edges": [ { "from": "req", "to": "auth" }, { "from": "auth", "to": "app", "label": "yes" },
               { "from": "auth", "to": "login", "label": "no" }, { "from": "login", "to": "auth" } ] },
  "at": { "below": "title1", "gap": 80 } }
```

Graph nodes default to filled boxes: rectangles blue, ellipses green, diamonds amber (override per node with `style`).
Where a graph / mermaid block goes: `at` = `{ x, y }`, or `right_of` / `below` / … an element, or `frame` (inside that
frame); without `at` it goes to the right of everything on the board.

## Ops

| op | Fields | Notes |
|---|---|---|
| `add` | `type` (rectangle, ellipse, diamond, text, arrow, line, frame), `label` (text in a shape / on an arrow; a frame's name), `text` (for `type: text`), `tempId`, `id` (preferred), `x` `y` `width` `height`, `at`, `style`, `frame`, `from` `to` (arrow / line) | Shapes size themselves to their label when you omit width / height. `text` elements size themselves (set `style.fontSize`). |
| `update` | `id`, `label` / `text`, `x` `y` `width` `height`, `style` | New label is re-measured and stays centred; the box grows taller if needed. `label: ""` removes a label. Moving a shape carries its label and connected arrows follow. |
| `delete` | `ids` | A shape's label goes with it. Deleting a frame keeps its contents on the board, just no longer framed: list them too to remove them. Arrows attached to a deleted shape stay but come loose: delete them too if they should go. |
| `connect` | `from`, `to`, `label`, `kind` (`arrow` default, `line` = no arrowheads), `style`, `tempId` | Bound to both shapes: they stay attached when shapes move. Routed around shapes in the way; a second connection between the same pair curves. |
| `group` | `ids` (2+) | Groups move and select together. |
| `move` | `ids`, `dx` `dy` or `at` | Labels, frame contents and connectors come along. |

Ids: use real ids from `board_read` / earlier replies, or tempIds defined earlier in the same batch. A label's own id
stands for its shape.

### tempIds and idMap

New elements get generated ids. Name them with `tempId` to refer to them later in the same batch
(`{"op":"add","type":"rectangle","tempId":"api","label":"API"}` then `{"op":"connect","from":"web","to":"api"}`). The
reply's `idMap` maps every tempId (and graph / mermaid node id) to the real id; use the real ids in later calls,
tempIds do not survive the batch. A preferred `id` is kept unless it is taken; then idMap says what it became.

### Placing things

- Prefer relative placement over coordinates: `"at": { "right_of": "a1" }`, `{ "below": "a1", "gap": 40 }`,
  `{ "right_of": "a1", "below": "t1" }` (x from one, y from the other). The default gap is 60; use 120–160 between two
  shapes when the arrow between them carries a label, so the label has room. Taken spots are skipped automatically.
- With no position, new shapes stack in a column to the right of the existing content.
- `frame` puts an element in a frame (by id or tempId); without a position it is laid out inside, and the frame grows
  to fit its contents.
- Coordinates are board pixels, y grows downwards, `x` / `y` are the top-left corner.

## Layout issues in the reply

| kind | Means | Fix |
|---|---|---|
| `overflow` | A label does not fit its shape, or a connector's label is longer than the connector. | Make the shape bigger (`update` width / height), shorten the label, or lower `fontSize`; for a connector, `move` its shapes apart. |
| `overlap` | Two shapes intersect (shapes inside a larger "zone" shape and members of one group are fine). | `move` one with `at` (e.g. `right_of` the other) or `dx` / `dy`. |
| `arrow_crosses` | An arrow passes through a shape that is not one of its ends. | Move the shape out of the way, or move one end so the path is clear. |

Issues only cover what this batch touched. They are hints: if the picture looks right, it is right.

## Looking good

- Colour by meaning, at most three or four colours per diagram. Pairs that read well (stroke / fill):
  blue `#1971c2` / `#e7f5ff`, green `#2f9e44` / `#ebfbee`, amber `#f08c00` / `#fff9db`, red `#e03131` / `#ffe3e3`,
  violet `#6741d9` / `#f3f0ff`, grey `#495057` / `#f1f3f5`. Text and arrows `#1e1e1e`. Use `fillStyle: "solid"`
  with a fill.
- Font sizes: 16 small notes, 20 normal (default), 28 headings, 36 board titles.
- Same role, same shape and size: let labels size boxes, and give peers the same width when they line up.
- Short labels: a few words (≤ ~20 Chinese characters / 30 Latin). Put explanations in a `text` element beside the shape.
- `strokeWidth` 2 is normal, 4 for emphasis; `strokeStyle: "dashed"` for optional / async flows; `roughness: 0` for a
  clean technical look (the board's other content usually uses 1, the hand-drawn default).
- Leave space: 60–100 px between unrelated groups; put a related set in a `frame` with a name.
- Write labels in the user's language.

## Keep batches small

At most about 15 ops, or one graph of up to about 25 nodes, per `board_edit`. Big diagrams: draw the skeleton with a
graph, then refine in small op batches. Small batches fail cheaply, give precise issues, and are easier for the user to
undo (each write is one undo step on an open board, and the chat card can undo a whole reply).

## board_create

`board_create` with a path (`Plans/Architecture` → `Plans/Architecture.excalidraw.md`) makes an empty board; it
refuses if the file exists. `embedIn: "Notes/Design.md"` also appends the board's embed to that note. Then
`board_read` it for the revision and start drawing.
