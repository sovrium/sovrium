# Render-Time Component Expansion

**Status**: Established (four resolvers in the pipeline as of 2026-08)
**Enforced by**: `eslint/boundaries.config.ts` (the boundary it exists to respect), `src/presentation/render/page/render-page.tsx` (the pipeline slot)

## The problem it solves

The application layer composes pages. The presentation layer knows how to draw
things. Sometimes a page can only be composed correctly by drawing something —
and the arrow only points one way.

The canonical example is the design-system catalog's **field specimens**. A
field type is a table _column_ type, not a page component, so it has no renderer
of its own; its visual surface is a control that some other surface draws for
it. Drawing that control means calling presentation code. But the catalog is
composed in `src/application/use-cases/admin/` (`design-system.ts` and its
`design-system-*` siblings; the `dashboard-surfaces/` directory this sentence
named was deleted when the console became declarative config), and
`src/application/` has **zero** `@/presentation` imports — a property worth
keeping, since the moment one lands the layer stops being a layer.

## The pattern

**The application emits a descriptor. A presentation resolver expands it during
the render pipeline.**

The descriptor is inert data naming _what_ to draw. It carries no markup, no
component reference, and no rendering decision. The resolver — running inside
`applyPageComponentFilters` in `render-page.tsx` — recognises it and rewrites it
into something the component registry already renders, usually `customHTML` +
`trustedContent`.

The application layer gains no import. The rendering decision never leaves
presentation. This is the relationship _every_ component already has with its
renderer — `{ type: 'table', dataSource: … }` is a descriptor too — with a
private vocabulary in place of a schema-declared one.

### Why this is not a boundary violation in a pattern's clothes

The enforced layering rule (see
`docs/architecture/layer-based-architecture.md#enforcement` and the
`APPLICATION_INFRASTRUCTURE_ALLOWLIST` note in `eslint/boundaries.config.ts`) is
narrower than "outer never names inner". It is: **application logic must not
reach across a layer for BEHAVIOUR.** It may name a Layer at a composition seam,
plus error types, logging, and pure utilities.

A descriptor is not behaviour. It is a plain object of strings that the
application layer could construct with no knowledge that a renderer exists. It
is closer to `{ type: 'form', formRef: 'contact' }` than to a function call. The
test that settles it: _does the application layer acquire a new import?_ For
this pattern the answer is no, by construction — and any variant where the
answer is yes has stopped being this pattern.

## The four resolvers

All four live in the same pipeline slot, in `applyPageComponentFilters`:

| Resolver                                                                     | Descriptor                                                               | Rewrites to                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `expandFormRefs` (`rendering/forms/form-ref-resolver.ts`)                    | `{ type: 'form' \| 'dialog', formRef }` — schema-declared                | `customHTML` + `trustedContent`, or `_formRefHtml` on a dialog |
| `resolveEditorContext` (`rendering/editors/editor-context-resolver.ts`)      | config-editor `inlinePrefill` tokens                                     | a literal `_submitContext` the island merges                   |
| `resolveOpenDrawerDispatches` (`rendering/open-drawer-dispatch-resolver.ts`) | a drawer named by a sibling `onRowClick`                                 | `_openDrawerDispatchedById`                                    |
| `expandFieldSpecimens` (`rendering/field-specimen-resolver.ts`)              | `{ type: '_fieldSpecimen', … }` — **synthesized, never schema-declared** | `customHTML` + `trustedContent`                                |

The first three read something an author wrote. The fourth is the first whose
descriptor the _application layer_ synthesizes, which is why the contract type
had to move somewhere both layers may import.

## Where each piece goes

**The descriptor type → beside the feature it describes**, today
`src/domain/models/app/design/field-specimen.ts`. Both layers must name the same
shape or they drift silently, and a domain model is what both may import
(`SessionInfo` crosses these exact two layers from
`src/domain/models/app/auth/session-info.ts`).

It was `domain/types/`, and that directory no longer exists — W4 of the
layout programme dissolved it along with `domain/utils/`, `domain/services/` and
`domain/validators/`, because a directory named after a language feature accepts
any file and so decides nothing.

**Not published by `AppSchema` — and the guarantee moved with the file.** The
rule used to be stated as a location ("never `src/domain/models/app/`", because
that directory _is_ the public config surface). The location is now exactly
where the descriptor lives, so the rule is restated where it actually bites: a
file under a property directory is published only if that property's `index.ts`
**re-exports** it, and `design/index.ts` does not name `field-specimen`.
Verify rather than trust the sentence — it is one command against the document
the binary actually publishes:

```bash
bun run src/cli/index.ts schema | grep -c '_fieldSpecimen'   # must be 0
```

Nothing about the safety property changed; what changed is that it is now
enforced by a barrel's contents rather than by a directory's name, and
`Layout Drift`'s `manifest-reexports-logic` rule is what watches the barrel.
The corollary still holds — a synthesized
descriptor is **undecodable**: `AppSchema` rejects it. That is not a problem to
solve, it is the safety property. Descriptors are only ever synthesized _after_
decode, into a surface app handed straight to `renderPage`
(`admin-dashboard-routes.ts` never re-decodes), so a schema author can no more
supply one than they can supply `trustedContent`.

**The resolver → `src/presentation/render/resolve/`.** One file per resolver, called
from `applyPageComponentFilters`, never inlined into `render-page.tsx`.

## Rules

1. **`trustedContent`, not `content`.** The `customHTML` renderer runs the
   rich-text allowlist sanitiser over `content`, and that sanitiser drops every
   interactive element (`<form>`, `<input>`, `<select>`, `<textarea>`,
   `<label>`). Expanded markup on `content` arrives stripped to bare label text.
   `trustedContent` is safe from injection because the component is synthesized
   after decode — the decoded `customHTML` schema exposes only `content` and
   `htmlSrc`.

2. **Reach the descriptor wherever an author may place it.** A component can sit
   at the top level, inside a container's `children`, in a slot another component
   declares, in a breakpoint's own `children`, or behind a `{ component: name }`
   reference. A pass that looks only at the top level makes its feature work only
   there. `expandFormRefs` walks children, slots and breakpoints, and leaves a
   reference to the section renderer that resolves it; `expandFieldSpecimens`
   recurses into `children`, because a catalog specimen sits four levels down.
   When you add a pass, extend
   `specs/pages/page-components/placement-independent-rendering.spec.ts`.
   **Silence is the failure mode of this pattern**: an unexpanded
   descriptor does not throw, it renders as an empty box. Prove your walk
   reaches the descriptor before believing it works.

3. **No control-like attribute on the wrapper.** Expanded markup is verified by
   comparing it against the same thing drawn elsewhere, and those comparisons
   anchor on an element inside. `rich-text` is the case that makes this
   load-bearing: its first _descendant_ control is a `div[role=status]`
   placeholder — post-hydration, a toolbar button — not the hidden mirror input
   that carries the `name`. A self-or-first-descendant extractor pointed at a
   wrapper reads a different element on each side and compares two unrelated
   things. Emit provenance attributes on the wrapper; leave the anchor to the
   control, and report which anchor the markup actually turned out to have.

4. **Keep it cheap for every other page.** These resolvers run on every render
   of every page. One `type ===` comparison per node is the budget.

5. **Expect strings where the types promise objects.** A walk meets a text child,
   or a `$variable` standing for a whole `dataSource`, action or column. The
   typecheck passes, then `'key' in value` throws a `TypeError` and the page
   answers 500. Read a key through `keyOf` from
   `src/presentation/render/resolve/component-rewrite.ts`.

6. **Rewrite the tree, never the HTML.** A regex over the rendered page misses
   every component nested in tabs: those are serialised into the island's
   `data-island-props`, JSON- and HTML-escaped, so the pattern does not match and
   the feature is missing only there. Resolve on the component tree before
   rendering, as `code-highlight-resolver.ts` does.

## The island-SSR sub-seam

`expandFieldSpecimens` needed the markup a **hydrated** island draws, not the
one the SSR skeleton draws — and those genuinely differ (`long-text` is
`input:text` in `crud-form-skeleton.tsx` and `textarea` in the island's
`renderField`; a user only ever looks at the second). That required an SSR file
to import an island module, which nothing outside `src/presentation/islands/`
did anywhere in the tree.

The resolution WAS a boundary element type one directory wide —
`presentation-island-ssr`, over an `island-ssr/` directory inside the old
rendering tree (named without a path, because that tree no longer exists and a
backticked `src/…` here would be a promise that it resolves). It was declared
before `presentation-rendering` because it was a subpath, and
eslint-plugin-boundaries takes the first matching type.

**Since W6 it is PATH PINS instead**, `RENDER_TO_ISLAND_PINS` in
`eslint/boundaries.config.ts`, naming
`src/presentation/render/elements/field-specimen-renderer.ts` and the two island
modules it may reach — today `islands/parts/crud-form/fields.tsx` and
`islands/runtime/query-client.ts`, which W7 moved into the island tier ladder.
Read the list off that constant rather than off this paragraph: it holds eight
rows now, six of them `open-specimen-renderer.ts` reaching popup bodies, and it
is a STANDING list rather than a drain. It was `RENDER_TO_ISLAND_DRAIN` and every
row carried `exit: 'W7'`; W7 arrived, exactly one row closed — the select recipe
crossed into `presentation/design/`, where the SSR tree may already reach it —
and the other eight were re-examined rather than re-dated, because a deadline
rolled forward is indistinguishable from a decision nobody has made. Closing any
survivor needs the dependency inverted in CODE, the catalog handed its renderer,
not another layout wave; so no row carries a wave number any more. The directory could not survive W6 for a reason that
is about the directory rather than about the rule: it held ONE non-test file, and
the move engine refuses to create a single-file destination. A pin is also
narrower than the directory ever was — a directory admits a new member silently,
a pin does not — so this is a tightening rather than a workaround. It is not a
general recommendation: a pin only works while the reaching files can be
enumerated, and the moment there are five of them the directory is the better
shape again.

Why neither of those rather than widening `presentation-render →
presentation-island`: a static import of an island runs that module's **scope in
the server process**, so one island touching `window`/`document` at module scope
becomes a boot crash rather than a client-side error. Confining the hazard to
files written knowing about it is the point, and that argument is unchanged by
the mechanism.

**A file in `island-ssr/` must report its own fidelity, and must measure it.** An
SSR string never mounts, so a control that loads itself on mount
(`useDeferredComponent`) is frozen at its pre-mount placeholder _permanently_.
`renderFieldSpecimen` therefore returns `'exact' | 'deferred'` and the anchor it
actually found — both read off the markup it just produced, never off a
hand-written table of widget names, so a control that becomes deferred tomorrow
cannot keep claiming exactness.

Measured on this tree:

| field type         | fidelity | anchor   | control                           |
| ------------------ | -------- | -------- | --------------------------------- |
| `single-line-text` | exact    | yes      | `input:text`                      |
| `long-text`        | exact    | yes      | `textarea`                        |
| `email`            | exact    | yes      | `input:email`                     |
| `url`              | exact    | yes      | `input:url`                       |
| `phone-number`     | exact    | yes      | `input:text`                      |
| `rich-text`        | deferred | yes      | `input:hidden` (the mirror input) |
| `code`             | deferred | **none** | —                                 |

`code` is the standing limit: neither its loading placeholder nor the loaded
CodeMirror editor emits a name-bearing control, so a `code` specimen can be
_shown_ but not mechanically compared against a real form. Reported, not thrown
— a limit a caller can read is worth more than a crash.

## When NOT to reach for this

- **The thing is a real config option.** Then it belongs in
  `src/domain/models/app/`, goes through `AppSchema`, gets documented, and needs
  no private vocabulary. `formRef` is on that side of the line.
- **The application layer needs a VALUE back.** A resolver rewrites a tree
  during render; it returns nothing to the composer. If the application layer
  needs an answer, it needs an application **port** with an implementation
  Layer, not this.
- **The work is asynchronous or does I/O.** `applyPageComponentFilters` is
  synchronous. `resolveSelectOptionSources` is the async counter-example and
  runs in its own pass for that reason.
- **Anything but a page render needs it.** A resolver only runs on the page
  pipeline. A CLI, an API route, or an export path gets nothing from it.

## Related

- `docs/architecture/layer-based-architecture.md` — what the layer arrow does and does not forbid
- `docs/architecture/decisions/022-admin-dashboard-operational-data-console.md` — why the admin console is composed as config in the first place
- `src/presentation/design/field-type-behavior.ts` — the three field-drawing surfaces, and the note that they legitimately differ
