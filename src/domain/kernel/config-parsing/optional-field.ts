/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Sentinel `title` marking a field that accepts an EXPLICIT `undefined`.
 *
 * Read back by `stripOptionalUndefined` in
 * `src/presentation/api/openapi/markers.ts`,
 * which drops the `undefined` branch this helper adds before the document
 * ships. It rides on `title` for the same reason the `sovrium:strict-keys`
 * marker next to it does: Effect drops every CUSTOM annotation on the way to
 * JSON Schema, and `title` is the only carrier that survives. The
 * `sovrium:` prefix puts it under the blanket assertion in
 * `openapi/document.test.ts` that no internal marker ever reaches the document.
 */
export const OPTIONAL_UNDEFINED_MARKER = 'sovrium:optional-undefined'

/**
 * An optional field that also accepts a present key holding `undefined`.
 *
 * WHY THIS FILE EXISTS
 *
 * An optional input has THREE cases: the key absent, the key present holding `undefined`,
 * and the key present holding a value. Effect splits that into two combinators:
 *
 * | spelling                     | absent | present `undefined` | present value |
 * | ---------------------------- | ------ | ------------------- | ------------- |
 * | `optionalField(String)`       | OK     | OK                  | OK            |
 * | `Schema.optionalKey(String)`  | OK     | **REJECTED**        | OK            |
 * | `Schema.optional(String)`     | OK     | OK                  | OK            |
 *
 * `optionalKey` is EXACT-optional: it makes the key omittable and nothing more,
 * so a present key holding `undefined` fails with `Expected string at ["x"]`.
 * That is narrower than the published contract, and it matters for two structural
 * reasons:
 *
 *   - **Requests.** Query and body inputs are assembled as explicit allow-list
 *     objects with EVERY key present, because Hono silently drops an undeclared
 *     query param (an admin read names its own in `queryParams`, in
 *     `src/application/use-cases/admin/admin-read-operation.ts`). An
 *     unsupplied param therefore arrives as a present key holding
 *     `undefined`, not as an absent key — which `optionalKey` answers with a
 *     400.
 *   - **Responses.** A database row carries a `NULL` column into the response
 *     encoder as `undefined`, so the ENCODE side fails the same way and the
 * route would answer 500.
 *
 * `Schema.optional(S)` is defined upstream as `optionalKey(UndefinedOr(S))` and
 * accepts all three cases, while still REJECTING a present key of the wrong
 * type — and still rejecting `null`, which is a different contract this helper
 * deliberately does not widen to.
 *
 * WHY IT IS A HELPER AND NOT A BARE `Schema.optional`
 *
 * The `UndefinedOr` half is invisible at runtime and LOUD in the published
 * document: `Schema.toJsonSchemaDocument` renders an `Undefined` member as
 * `{ "type": "null" }`, so a bare `Schema.optional(Schema.String)` emits
 * `anyOf: [{ type: 'string' }, { type: 'null' }]` rather than a bare
 * `{ type: 'string' }`. That is not cosmetic — it tells every generated client
 * and every Scalar reader that the field accepts `null`, which it does not.
 *
 * The branch cannot be suppressed at the source: an annotation on the `Schema.Undefined`
 * member itself is DROPPED by the emitter, so the member cannot be marked. The marker
 * therefore
 * goes on the wrapper, where `title` does survive, and the adapter removes the
 * branch and the marker together. Routing every call site through one function
 * is what keeps that pairing from being forgotten one field at a time.
 *
 * @example
 * ```ts
 * import { optionalField } from './optional-field'
 *
 * const querySchema = Schema.Struct({
 *   cursor: optionalField(Schema.String),
 *   status: optionalField(Schema.Literals(['open', 'closed'])),
 * })
 * ```
 */
export const optionalField = <S extends Schema.Top & { readonly Rebuild: S }>(
  self: S
): Schema.optional<S> => Schema.optional(self).annotate({ title: OPTIONAL_UNDEFINED_MARKER })
