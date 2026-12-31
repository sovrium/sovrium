# ADR 056: `Component` is `TypedComponent`; render dispatch decodes `props` once per component type

**Status**: Accepted
**Date**: 2026-10-29
**Decision Makers**: Founder + Architecture Review
**Related**: `src/domain/models/app/pages/components/component.ts` (the alias and the closed type) · `src/domain/models/app/pages/components/component-types/component-type-union.ts` · `src/presentation/render/registry/` (the dispatch) · `scripts/drift/check-island-props-forwarding.ts` · [coding-standards.md](../claude-md/coding-standards.md) (UI component props, reworded 2026-10-29)

---

## Context

The page tree is typed `any` at its root, and the render layer rebuilds the types by hand:

- `component.ts` declares `export type Component = any`; **143 files** import it (131 in
  presentation). The codec `ComponentSchema` is `Schema.Codec<any, any, never>`, and that half is
  FORCED: the 89-branch union exceeds the declaration-emit serialization limit (TS7056).
- The closed replacement already exists: `TypedComponent` (and `ComponentOfType<K>`), derived from
  the same `allComponents` tuple the decoder iterates and proven to reject unknown keys. It has two
  users. The file's own docblock measured re-pointing the alias at **179 errors across 32 files**,
  mostly the recursive page walkers that rewrite a component without caring which type it is.
- Downstream, renderers read an untyped props bag: **446 `as Record<string, unknown>` casts** in
  the render tree (`open-drawer-dispatch-resolver.ts` 10, `record-template-substitution.ts` 8, …).
  `Island Props Forwarding` names the root cause: "ComponentPropsSchema is a Schema.Record —
  undecidable by construction". Three shipped bugs (a prop absent from the type, a prop typed but
  never decoded) each cost a full RED cycle instead of a compile error.

## Decision

### D1 — The exported TYPE points at the closed union; the codec stays `any`

`export type Component = TypedComponent`. `ComponentSchema` keeps its `any` encoded side (TS7056 is
a real constraint) and is annotated `Schema.Schema<TypedComponent, any, never>`, so its decoded
side is the closed union. Nothing about the runtime decode changes.

### D2 — Dispatch decodes `props` once, per component type

`render/registry/` decodes a component's `props` against THAT type's schema — the per-component
`component-types/data/<c>/schema.ts` composers already exist — once, at dispatch, and hands the
renderer the decoded value typed `ComponentOfType<K>['props']`. Renderers stop casting; a
renderer that needs a field the schema does not declare is a compile error, which is the point.

### D3 — Walkers use a typed rewrite seam

The recursive walkers (`data-source-resolver`, `component-renderer`, `render-page`) rewrite
through one helper, `mapComponentChildren(component, f): TypedComponent`, that carries the one
unavoidable cast for TypeScript's discriminated-union re-assignment (microsoft/TypeScript#30581)
in a single audited place instead of one per seam.

## Migration order

1. **D1 — the alias** (product-specs-architect owns the schema file), behind a temporary
   `LegacyComponent = any` alias the unmigrated importers switch to in the same commit, so the
   typecheck stays green and the remaining work is a grep for `LegacyComponent`.
2. **D2..Dn — consumers, one component-type directory per batch (≤ 40 files)**, each slice green
   on `bun check`: the walkers first (D3), then the registry dispatch, then the renderers of each
   type, deleting that type's casts. A `pages/<subdir>` domain sweep after each batch.
3. **Delete `LegacyComponent`** when it has no importer.

## The shim kept during migration

`LegacyComponent = any`, exported beside `Component` and documented as the migration alias: the
ONE place the open type survives, greppable, counted. It is deleted with its last importer.

## The gate proving completion

- `sovrium/no-double-assertion`'s frozen counts and the `as Record<string, unknown>` census in the
  render tree drop per batch (read off the gates; the programme's target is the 446 casts retired).
- `Island Props Forwarding` stops reporting the props bag as undecidable for every migrated type.
- `bun run typecheck:declarations` green after D1 (the emit constraint is the reason D1 keeps the
  encoded side `any`).
- 0 importers of `LegacyComponent`, after which the alias is deleted; that deletion is the last
  commit of the D-series that touches types.

## Consequences

- **Positive**: a prop the schema does not declare stops compiling; the render tree loses its casts;
  the three bug classes become type errors.
- **Negative**: ~140 files change type annotations; the walkers need the rewrite seam.
- **Risk**: medium, compile-time only — the runtime decode is unchanged, which is what makes the
  batches safe to land one directory at a time.

## Alternatives considered

- **Leave `Component = any`, add per-renderer guards.** The status quo with more code: every guard
  is a hand copy of the schema, which is exactly the 446-cast problem.
- **Type the codec's encoded side too.** Blocked by TS7056 on the 89-branch union.

---

## Amendments

### A1 (2026-10-30) — As built

- **D1 landed in two steps.** The exported type moved first, keeping `ComponentSchema`'s decoded side
  open, because typing it retypes every page tree read off a decoded `App`; the readers migrated
  next, and the schema's decoded side followed with the deletion of `LegacyComponent`. Both are
  compile-time only.
- **The annotation is `Schema.Codec`, not `Schema.Schema`**: `Schema.Codec<TypedComponent, any,
never>`. `Schema.Schema` has a single type parameter in Effect 4, so it cannot state that the
  encoded side stays `any`.
- **D2 narrows; it does not decode.** The runtime decode the ADR names did not land, as its own Risk
  line ("compile-time only") already implied: the config's decode at boot is the decode. Dispatch
  narrows `props` once, in `drawComponentType<K>`, through `ComponentRenderer<K>` and a
  `ComponentRegistry` mapped per type. A prop the schema does not declare stops compiling; nothing
  re-checks it at render.
- **`mapComponentChildren`** (D3) lives in `src/presentation/render/resolve/component-rewrite.ts`.
