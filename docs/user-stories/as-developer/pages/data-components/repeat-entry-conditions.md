# Repeat Copies Gated by Their Own Entry

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/visibility.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned, no schema change and no spec yet.

---

## Context

**The need.** An error-monitoring event page prints an exception as one text `stack` field in a `code` block. What the reader wants is a frame list in which the app's own frames stand out and library frames recede.

**What exists.**

- The data is already there. The `protocol: sentry` webhook trigger hands its run each event's exception chain as `[{ type, value, frames: [{ filename, function, lineno, colno, in_app }] }]` (`webhook-telemetry-triggers.docs.md`). Storing it in a `json` column is configuration.
- Drawing the list is already there. A `container` `repeat` on a page bound to one record draws one copy per element on the server and may nest under a name (`repeat: { record: frames, as: frame }`, `container.ts`, `record-repeat-expansion.ts`). A `json` column written by an automation repeats like one written by a client.
- Telling the copies apart is not. Inside a copy, only `content`, string children and `data-*` props resolve against the entry; every other prop, `className` included, keeps its tokens verbatim (`propsInScope`). `visibility.record` is evaluated by `filterChildrenForRecord` against the page's record, never against the copy's entry: `expandRepeat` substitutes and does not filter. So an `in_app` frame cannot be drawn differently from a library frame.

**The irreducible gap.** A per-copy condition. Nothing about stack traces is missing: given a per-copy gate, the author draws two variants of a frame (the app's own, emphasised; a library frame, muted), each gated on `in_app`.

**Rejected alternatives.**

- A `stack-trace` component: a new primitive that serves one kind of screen. The array, the repeat and the gate all exist; only the gate's scope is missing.
- Substituting tokens into `className`: the repeat module declines it on purpose, because a class can carry an arbitrary value into a stylesheet selector. Escaping per destination is a larger question than this story.
- A class variant on a data attribute: `data-in-app="$frame.in_app"` resolves per copy, but styling a copy hides nothing from the HTML, and depends on the shipped stylesheet carrying the variant.

**Decision.** Extend the existing per-row gate rather than add a key: inside a repeat copy, `visibility.record` reads the nearest record in scope, which is the rule `repeat.record` follows (the enclosing copy's entry, else the bound record). Whether a named repeat (`as`) keeps reading the bound record for `visibility.record` is a compatibility question to settle against ADR-039 before the schema moves.

---

## US-PAGES-DATA-COMPONENTS-REPEAT-ENTRY-CONDITIONS: A repeat copy can be shown or hidden by its own entry

**As a** developer drawing a list a record carries — the frames of a stack trace, the legs of a trip —
**I want to** show or hide part of each copy according to a field of that copy's own entry,
**so that** the entries that matter stand out without a dedicated component for every kind of list.

### Proposed configuration

```text
# Proposed shape — not valid configuration until this story ships.
- type: container
  repeat: { record: frames }
  children:
    - type: text
      visibility: { record: { field: in_app, eq: true } }
      content: "$record.function  $record.filename:$record.lineno"
      props: { className: font-semibold }
    - type: text
      visibility: { record: { field: in_app, eq: false } }
      content: "$record.function  $record.filename:$record.lineno"
      props: { className: text-foreground-muted }
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                                   | Status |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | On a page bound to one record, a child of a repeat copy gated on a field of the entry is drawn only in the copies that pass | [ ]    |
| _planned_ | A copy that fails the gate omits that child from the HTML rather than hiding it, as a failing row does                      | [ ]    |
| _planned_ | In a nested repeat the gate reads the innermost entry, so each frame of each exception is judged on its own                 | [ ]    |
| _planned_ | Inside a record-bound drawer the same gate gives the same copies as on the server-rendered page                             | [ ]    |
| _planned_ | A gate outside any repeat keeps reading the page's record, so existing detail pages draw exactly what they drew before      | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`record`, the per-row gate whose scope widens)
- **Server expansion**: `src/presentation/render/resolve/record-repeat-expansion.ts` (`expandRepeat`, `nodeInScope` — the copies are built here and not filtered)
- **Page-record gate**: `src/presentation/render/resolve/page-system-record-binding.ts` and `record-visibility.ts` (`filterChildrenForRecord`)
- **Drawer twin**: `src/presentation/islands/overlays/record-drawer-repeat.ts`
- **The data such a page would read**: `src/domain/models/app/automations/trigger/webhook-telemetry-triggers.docs.md` (the normalised `exception[].frames`)
