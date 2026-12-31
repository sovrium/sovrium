# Make filters and routers (official make-skills)

Transcribed verbatim from `skills/make-scenario-building/references/flow-control.md` of
github.com/integromat/make-skills (MIT, Make's own GitHub organisation) at commit
`c4f35df44df20ab538dbdf9df524671c336522ab`, sections "Filter" and "Router". This file describes the
flat `scenario_create` grammar of the Make MCP server (`parent`/`follows`), NOT the nested blueprint;
the `filter` object and the operator names are the parts the blueprint shares (see `../facts.md`).

## Filter — a gate on one module

```json
{ "id": 2, "module": "slack:CreateMessage", "follows": 1,
  "filter": { "name": "Paid orders only", "conditions": [[ { "a": "{{1.status}}", "o": "text:equal", "b": "paid" } ]] },
  "config": { "…": "…" } }
```

`conditions` is an array of arrays: outer entries OR-ed, inner AND-ed, each `{a, o, b}`. Operators are
typed by kind — `text:equal`, `text:notequal`, `text:contain`, `text:startwith`, `text:pattern`,
`number:equal`, `number:greater`, `number:less`, `number:greaterorequal`, `date:greater`, `date:less`,
`boolean:equal`, `array:contain`, `exist`, `notexist` (no `b` for the last two). A blocked item stops
there — every module downstream on that path skips it silently, with no error and no output.

Use a filter, not a router or if-else, when the only requirement is "proceed if…". Never put a filter on the
first module of an if-else branch: the engine deletes it. Put the condition on the branch instead.

## Router — every item goes down every arm

```json
{ "id": 2, "module": "builtin:BasicRouter", "version": 1, "follows": 1, "config": {} },
{ "id": 3, "module": "slack:CreateMessage", "parent": { "moduleId": 2, "kind": "route", "index": 0 },
  "filter": { "name": "High value", "conditions": [[ { "a": "{{1.amount}}", "o": "number:greater", "b": "1000" } ]] }, "config": { "…": "…" } },
{ "id": 4, "module": "google-sheets:addRow", "parent": { "moduleId": 2, "kind": "route", "index": 1 }, "config": { "…": "…" } },
{ "id": 5, "module": "google-drive:uploadAFile", "follows": 4, "config": { "…": "…" } }
```

- Arms are indexed from 0 with no gaps and run **sequentially in index order**; a filter on an arm's first
  module decides whether that arm runs for an item. Several arms can run for the same item.
- Routes never rejoin. A module on one route cannot reference a module on another.
- Use it for fan-out (log AND notify AND archive), not for a mutually exclusive choice — that is if-else.

