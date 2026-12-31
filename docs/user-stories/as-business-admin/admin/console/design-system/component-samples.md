# Design System Component Samples — Each Template Framed in Its Main State

> **Feature Area**: Native Admin Dashboard — the viewport frames of a template's own page on the design-system console's Components page
> **Config**: `src/application/use-cases/design/component-frame.ts` (the app a frame renders), `src/domain/models/app/pages/component-sample-service.ts` (the sample a template is drawn on)
> **E2E Specs**: `specs/admin/console/design-system/component-samples.spec.ts`
> **Decision**: ADR-022 amendments A2 (read-only, confidentiality bound) and A3

---

## Overview

A template's own page on the Components page frames it at three widths, each frame a document of its own. Since `ADMIN-DESIGN-SYSTEM-282` a frame draws the template on the `vars` the first embedding page gives it. Some templates take their words from the PAGE rather than from `vars`: a code step that needs a waiting sign-in, an invitation card that needs a token, a history that needs a record, an editor that needs a record and its table. In a frame none of those exist, so each block is drawn on a sample that puts it in its main state.

The console story ([`console.md`](console.md)) keeps what the SECTION is; what one page draws is here.

### What each block shows in its main state

Four library blocks of the app-starter template take their words from the page:

| Block                    | Its main state                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `auth-two-factor`        | The code entry: its field, Verify, and the recovery-code offer (`-308`)                |
| `auth-invitation-accept` | The pending invitation: who invited you to what, Email, Role, Accept, Decline (`-298`) |
| `record-history`         | A few entries (`-299`)                                                                 |
| `record-edit-sections`   | The heading on a sample title, each field labelled in its section (`-300`)             |

No section heading of the editor is drawn larger than its page heading, so a reader takes the page in its own order (WCAG 1.3.1, `-301`).

### The sample constraints

A frame draws a template on a SAMPLE, and the sample is bounded the way the rest of the console is:

- **Synthesised from config, never read.** The table's field definitions, the app's display name and the invitation's documented shape are configuration; a record, a user or an invitation row is data, and ADR-022 A2 keeps data out of the design system. `-302` creates a real project — whose history is written under the admin's real name — and asserts neither reaches a frame, and that no frame document reads the records API at all.
- **Nothing in a frame writes.** Every framed form is inert: `-302` submits the code, both invitation answers and the editor's Save, and asserts no frame document sent anything but a GET.
- **A sample is clearly a sample.** It is reached only from the console, is `noindex`, and carries no real value by the first rule. How the page labels it is the surface's copy, not a criterion here.

The frame document is pinned to `en-US` by construction, so the engine copy these criteria read ("Verification code") is asserted in English only.

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-COMPONENT-SAMPLES: Each Template Framed in the State Its Users Meet

**As a** Sovrium operator reviewing my app's templates,
**I want to** see each template framed in the state its users actually meet — the code step, the pending invitation, a history with entries, an editor on a record —
**so that** I review my design rather than its failure modes, without any of my real records or users appearing in the design system.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                  | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DESIGN-SYSTEM-308                          | The two-step code block is framed on its code entry, with the code field and Verify at every width, never the lapsed sign-in notice                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-298                          | The invitation block is framed on a pending invitation from sample facts, with its Email and Role and both answers, and neither the expired nor the invalid branch                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-299                          | The record-history block is framed with a few sample entries, never its empty state                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-300                          | The record editor is framed on a sample record, its heading naming it with no `$record` token and its fields labelled inside their sections                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-301                          | No section heading of the framed record editor is drawn larger than its page heading                                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-302                          | Every framed sample is drawn from config alone, reading no record and no user, and every framed form is inert                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-309                          | No viewport frame draws the dev-mode notice — neither its panel nor its title or credentials — even on an instance whose own pages show it, since a frame shows the operator's template and nothing the hosting environment adds around it | ✅     |
| ADMIN-DESIGN-SYSTEM-311                          | A template declared `render: transparent` is not listed on the Components index, and its own page answers 404, while the app's other templates are listed                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-312                          | With the console mounted on an app, the Components pages list that app's templates only, never one of the console's own                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-313                          | A template the app names like one of the console's own templates is drawn as the app wrote it on its Components pages, on the index and at every width of its own page                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-COMPONENT-SAMPLES-REGRESSION | An operator reviews four app-starter blocks, each framed in the state its users meet                                                                                                                                                       | ✅     |

### Which templates the Components pages draw (`-311` … `-313`)

The Components pages review the templates **the app** declares. Two kinds of template are not that:

- **A transparent template** (`render: transparent`) is the app's own furniture, drawn exactly as the tree it holds, with no name of its own on the page. It is not listed and has no page of its own (`-311`).
- **The console's own templates** draw the console. They are never listed on an app's Components pages (`-312`), and they are named with a reserved `console-` prefix. If the app declares a template under a name the console also uses, the app's template is the one drawn on those pages (`-313`); the console's own pages keep resolving the console's. `sovrium validate` warns about an app template named `console-…` (`CLI-COMMANDS-VALIDATE-013`).

### Implementation References

- **Listing**: `src/domain/models/app/design/design-system-usage-facet-service.ts` (the templates the index and the component pages read)
- **Mount**: `src/application/use-cases/admin/components-surface-merge.ts` (the app's templates merged into the console on the Components pages, where a component's own drawing resolves the app's template first)
- **Frame app**: `src/application/use-cases/design/component-frame.ts`
- **Sample vars**: `src/domain/models/app/pages/component-sample-service.ts`
- **Section headings**: `src/presentation/render/elements/crud-form/crud-form-sections.tsx`
- **E2E Spec**: `specs/admin/console/design-system/component-samples.spec.ts`

### Not specified here

- **The `vars` sample a template's own variables are drawn on** — `ADMIN-DESIGN-SYSTEM-282` and `-283` in [`console.md`](console.md).
- **The dev-mode notice itself** — when it shows and what it says is `US-CLI-COMMANDS-DEV-NOTICE` (`docs/user-stories/as-developer/cli/commands/dev-notice.md`); `-309` only keeps it out of a frame.
- **Who may read a frame** — `ADMIN-DESIGN-SYSTEM-245` in [`console.md`](console.md): an anonymous caller gets the 404 the page itself answers.

## Regression Tests

| Spec ID                                            | Workflow                                                                             | Status |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| `ADMIN-DESIGN-SYSTEM-COMPONENT-SAMPLES-REGRESSION` | An operator reviews four app-starter blocks, each framed in the state its users meet | `[x]`  |
