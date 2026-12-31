# Effect Schema -> OpenAPI (via `@hono/zod-openapi`)

## Overview

**Package**: `@hono/zod-openapi`
**Version**: 1.6.4
**Purpose**: Assembles the OpenAPI document. It is a document GENERATOR here and
nothing else — no Zod schema passes through it, and `zod` is not installed.
**Scope**: the `src/presentation/api/openapi/` tier — `document.ts`,
`schema-to-json.ts`, `route-spec.ts`, `expand-routes.ts`
**Enforced By**: `eslint/infrastructure.config.ts` bans `zod` across `src/`

> **The filename still says "zod" because the PACKAGE still does.** The library
> whose name it carries is gone; the OpenAPI generator built on top of it is not.
> Renaming the file would break the inbound links and buy nothing.

Sovrium has ONE validation library. Every request and response contract under
`src/domain/models/api/` is an Effect Schema, decoded by the same
`decodeOrThrow` the domain uses, and rendered into the published document by an
adapter. [ADR-001](../../architecture/decisions/001-validation-library-split.md)
recorded the two-library split this replaced, and is marked superseded.

## Why the split ended

The split existed because the OpenAPI tooling could not read Effect Schema. That
was true of the TOOLING, not of the schemas:

- `Schema.toJsonSchemaDocument` emits ordinary JSON Schema.
- `@hono/zod-openapi` accepts a RAW JSON Schema object in three positions — a
  response, a `request.body` media type, and a top-level `parameters[]` entry.
- It REJECTS one in `request.query` and `request.params`, which reach for
  `schema._zod.parent` and throw.

So the adapter feeds the three accepting positions and hand-builds the fourth.
That is the whole trick. Both published documents — the config-driven one and
the app-absent fallback — came out byte-identical to the Zod ones.

## The adapter

`src/presentation/api/openapi/schema-to-json.ts`

| Helper                               | Position it serves                     |
| ------------------------------------ | -------------------------------------- |
| `effectJsonResponse(schema, desc)`   | `responses[code]`                      |
| `effectJsonBody(schema)`             | `request.body`                         |
| `effectParameters(schema, location)` | top-level `parameters[]` (path/query)  |
| `effectSchema(schema)`               | a bare media-type schema, any position |

A route spec therefore looks like this, with no schema library named at all:

```ts
{
  method: 'post',
  pathTemplate: '/api/tables/{tableId}/records',
  operationIdBase: 'createRecord',
  parameters: effectParameters(
    Schema.Struct({ tableId: Schema.String.annotate({ description: 'Table id' }) }),
    'path'
  ),
  request: { body: effectJsonBody(createRecordRequestSchema) },
  responses: { 201: effectJsonResponse(createRecordResponseSchema, 'Record created') },
}
```

### Components are hoisted by `identifier`

A schema annotated `{ identifier: 'Record' }` is published as
`components/schemas/Record` and referenced by `$ref`. Everything else is inlined,
which is what a bare `z.object()` used to produce.

Two things the adapter has to undo, because Effect hoists for a second reason:

- **De-duplication.** Effect lifts a repeated anonymous shape into `$defs` under
  a generated name (`Objects_`). Publishing that would put a generated key into
  the API's component namespace, so declared names are read off the AST and the
  rest is inlined.
- **`Schema.suspend`.** A recursive schema cannot be emitted in place, so Effect
  lifts the loop into a generated definition and leaves the annotated node as an
  alias to it — three definitions where the document wants one.
  `adoptAliasedBodies` moves the body back under the declared name.

### Collision detection is not optional

Effect keys `$defs` by the `identifier` annotation, and when two schemas claim
one name **one silently wins and the loser's entire subtree vanishes** — no
error, a valid document. `mergeComponents` compares by CONTENT and throws at
document-build time, which for a served instance means boot. That severity is
deliberate: the alternative failure mode is silent data loss in a published
contract.

## The 3.0 dialect

`getOpenAPIDocument` runs `OpenApiGeneratorV3` even though the document declares
`openapi: 3.1.0`, so what ships is the 3.0 dialect. Effect emits JSON Schema
proper. Five transforms reconcile them, and all five are deleted by a future
switch to `getOpenAPI31Document`:

| Transform                 | 3.0 needs it because                                        |
| ------------------------- | ----------------------------------------------------------- |
| `collapseNullableUnion`   | 3.0 spells nullability `nullable: true`, not a union        |
| `nullTypeToNullable`      | 3.0 has no `null` type                                      |
| `composeRefSiblings`      | a `$ref` sibling is DISCARDED, so it must become `allOf`    |
| `collapseExclusiveBounds` | 3.0 spells exclusive bounds as a boolean flag               |
| `restateImplicitElements` | 3.0 readers do not infer an unconstrained container element |

`defaultedKeysAreOptional` sits alongside them and is NOT dialect-specific: a
field a client may omit because the server supplies a default cannot also be
`required`, in any version.

## Sentinels

Three things the document must say cannot be expressed in an Effect annotation,
so they travel as a marker on `title` and are stripped before emission. A unit
test asserts no `sovrium:` string ever ships.

| Marker                           | Says                                                            |
| -------------------------------- | --------------------------------------------------------------- |
| `sovrium:strict-keys`            | this struct REJECTS unknown keys (Effect strips them)           |
| `sovrium:open-keys`              | this struct KEEPS them (`StructWithRest`, was `.passthrough()`) |
| `sovrium:extends=<C>\|own=<a,b>` | this was `.extend()` on a named component — keep the `$ref`     |
| `sovrium:document-input`         | document the ENCODED side; this node transforms                 |
| `sovrium:explicit-null-union`    | `union([X, Null])`, which 3.0 did NOT collapse                  |

`describedRef` in `src/domain/kernel/config-parsing/described-ref.ts` carries a
sixth: a description belonging to the REFERENCE rather than to the schema.
Annotating an identified schema emits a full duplicate of its body, and the
first duplicate encountered claims the clean name — so without the marker one
endpoint's wording silently relabels the shared component for every other.

## Two Effect behaviours worth knowing before you touch a schema

- **`Schema.Unknown` DISCARDS annotations.** `Unknown.annotate({ description })`
  renders as a bare `{}`. Use `describedUnknown(text)`, which routes through
  `Schema.Any` (identical at runtime) and casts the type back to `unknown`.
- **`required` is a statement about the WIRE.** It must be read off the ENCODED
  side; the decoded side lists a defaulted field as present, because it is.

## Validating live traffic

`effectValidator(target, schema)` in `src/presentation/api/runtime/` replaces
`zValidator`. It emits the canonical 400 envelope
(`{ success: false, code: 'VALIDATION_ERROR', … }`) on every target, which
`@hono/zod-validator` did not — its default answered a raw `ZodError`.

## References

- Effect Schema: `@docs/infrastructure/framework/effect.md`
- Hono: `@docs/infrastructure/framework/hono.md`
- Layer rules: `@docs/architecture/layer-based-architecture.md`
- `@hono/zod-openapi`: https://github.com/honojs/middleware/tree/main/packages/zod-openapi
- OpenAPI 3.1: https://spec.openapis.org/oas/v3.1.0
