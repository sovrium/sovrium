# Code Blocks Composed From an Endpoint's Rows

> **Feature Area**: Pages - Rich Content Display
> **Schema**: `src/domain/models/app/pages/components/component-types/content/code-content-from.ts` (`CodeContentFromSchema`)
> **E2E Specs**: `specs/pages/layout/code-content-from.spec.ts`

---

## Overview

A collection can reach a page as row ELEMENTS: a system row template clones an arbitrary child once per row. `contentFrom` folds a collection into a single STRING instead — one runnable, copyable, syntax-highlighted artifact whose lines are derived from the reader's own data.

A row template inside a code block is not a substitute:

- a row template inside a code block emits a synthesized `<li>` per row, which inside a `<pre>` is invalid markup and renders as a bulleted list wearing a code frame;
- the highlight pre-pass reads a component's `content` and nothing else, so a children-based block loses syntax attribution entirely, and the copy affordance — which resolves its payload from the command `<pre>` — starts copying list items.

`contentFrom` names a read endpoint and a per-row line; the resolver fetches the rows, substitutes `$record.*` into the line once per row, joins the results, and sets the block's content before anything else looks at it. What comes out is an ordinary code block: highlighted, copyable, one artifact.

The alternative — an endpoint publishing the joined string ready-made — is refused by [DEC-117](../../../decisions.md): a rendered string freezes the page's own prose and whitespace into an API contract, and forecloses translating a line the page wrote.

### Component Types Covered

| Component | Schema Type | Purpose                                                         |
| --------- | ----------- | --------------------------------------------------------------- |
| Code      | `code`      | A syntax-attributed block whose content may be folded from rows |

---

## US-PAGES-LAYOUT-CODE-CONTENT-FROM: Code Blocks Composed From an Endpoint's Rows

**As a** developer,
**I want to** compose one code block's content from one templated line per row of a read endpoint,
**so that** a reader gets a single runnable artifact naming their own data, rather than a list of fragments or a placeholder they must hand-substitute.

### Configuration

```yaml
pages:
  - name: api-docs
    path: /api-docs
    components:
      - type: code
        props:
          language: http
        contentFrom:
          endpoint: /api/admin/instance
          rowsKey: tables
          query:
            limit: 4
          template: 'GET  /api/tables/$record.name/records      # List “$record.name”'
          separator: "\n"
          empty: 'GET  /api/tables/{table}/records      # List a table’s records'
```

Four declared tables produce four lines in one `<pre>`, highlighted as HTTP, with one copy button covering all of them.

`separator` defaults to a newline, which is what a code block wants. Declare `", "` for an inline enumeration.

`empty` is what renders when the endpoint returns no rows. The template is **never** rendered on an empty result: a leaked `$record.name` in a block a reader is invited to paste into a shell is worse than silence.

The read happens on the render path with the **caller's own credentials**, exactly as a system row template's does. An endpoint the caller may not see yields no rows and the block falls back to `empty` — the same fail-closed degradation the option-source resolver takes, rather than an error that would turn one unreachable endpoint into a blank page.

### What the decoder refuses

Four declarations that would validate and then quietly do nothing:

| Declaration                                  | Why it is refused                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `content` beside `contentFrom`               | Two answers to what the block holds; the composed one wins silently                           |
| `children` beside `contentFrom`              | The renderer falls back to children only when there is no content, so they could never render |
| A `template` with no `$record.` reference    | Every row renders the same constant, so four rows print one line four times                   |
| A `contentFrom` inside a system row template | The block is cloned per row and each clone fetches, so one declaration becomes N reads        |

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                            | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-FROM-001 | A code block renders one templated line per row of its endpoint, in a single block                                                                                   | ✅     |
| APP-PAGES-CONTENT-FROM-002 | The composed block is syntax-highlighted and carries the copy affordance                                                                                             | ✅     |
| APP-PAGES-CONTENT-FROM-003 | An endpoint returning no rows renders the declared `empty` content                                                                                                   | ✅     |
| APP-PAGES-CONTENT-FROM-004 | An empty result with no `empty` renders an empty block, leaking no `$record.` token                                                                                  | ✅     |
| APP-PAGES-CONTENT-FROM-005 | Lines join on a newline by default, and on the declared separator when one is given                                                                                  | ✅     |
| APP-PAGES-CONTENT-FROM-006 | The rows are read on the CALLER's credentials, never the server's                                                                                                    | ✅     |
| APP-PAGES-CONTENT-FROM-007 | A row value beginning with `<` renders as text, never as markup                                                                                                      | ✅     |
| APP-PAGES-CONTENT-FROM-008 | Static `query` params narrow which rows the block folds                                                                                                              | ✅     |
| APP-PAGES-CONTENT-FROM-009 | An `empty` fallback that is a `$t:` key reads that key in the page language                                                                                          | ✅     |
| APP-PAGES-CONTENT-FROM-010 | A visitor's copy of the page never shows rows only a signed-in reader may see, also right after a signed-in reader or a script calling with an API key opened it     | ✅     |
| APP-PAGES-CONTENT-FROM-011 | A page whose text comes from an endpoint is drawn afresh for each reader: a visitor's visits are never served from a shared copy and are answered `public, no-cache` | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/code-content-from.ts` (`CodeContentFromSchema`)
- **Component wiring**: `src/domain/models/app/pages/components/component-types/content/code-element.ts` (`codeElementFields.contentFrom`)
- **Decode refusals**: `src/domain/models/app/pages/component-rule-validation.ts` (`codeContentFromViolations`), collected by `src/domain/models/app/pages/page-binding-validation.ts`
- **Fetch seam**: `src/presentation/api/runtime/page-endpoint-readers.ts` — the same in-process reader `expandSystemRowTemplates` and the system option source use, so the read borrows the CALLER's identity
- **Substitution**: `src/domain/models/app/pages/substitute-record-vars.ts` (`substituteRecordVars`, re-exported by `src/presentation/render/resolve/data-source-contracts.ts`)
- **Render ordering**: `src/presentation/render/page/page-row-scope-resolver.ts` (`applyRowScopedPasses`) — after `expandSystemRowTemplates`, BEFORE `resolvePageCodeHighlights` (still called from `render-page.tsx`)
- **Renderer**: `src/presentation/render/registry/code-block-component.tsx`
- **E2E Spec**: `specs/pages/layout/code-content-from.spec.ts`

---

## Implementation Notes

**Where the fold runs.** Between the system row-template expansion and the code-highlight pre-pass: the highlight pass reads `content`, so the fold has to have produced it by then.

**The result is always text.** Content substitution decides between React children and the raw-HTML sink by testing whether the string starts with `<`. A row value is DATA and must not pick the sink, so a folded result is pinned to the text branch whatever it begins with. An author templating an XML example gets a code block, not markup.

**One read per declaration.** The clone ceiling that caps a row template at 1000 rows caps the LINES here too, for the same reason: the rows are server-rendered into the page, so an unbounded read inlines a whole corpus into the HTML.

**Inspiration**: Docusaurus and GitBook both generate endpoint reference blocks from a spec file at build time. The difference here is that the rows are read at request time, on the reader's own authority, so the block reflects what THIS instance is running rather than what the docs were built against.
