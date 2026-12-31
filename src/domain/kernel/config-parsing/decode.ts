/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Result, Schema } from 'effect'

/**
 * The decoding helpers the API models are read with.
 *
 * They are deliberately thin. `decodeOrThrow` is `Schema.decodeUnknownSync` under a name
 * that says what it does at a call site, and {@link decodeSafe} returns a discriminated
 * result rather than Effect's `Result`, because that is what the call sites branch on.
 */

/**
 * Decode options derived from the schema's own annotations.
 *
 * Effect takes strictness as a decode-time option. Reading it off a `strictKeys`
 * annotation keeps it ON THE SCHEMA, which matters for the generic gates: a helper that
 * receives a schema as a parameter and validates a response through it cannot know
 * whether that schema is meant to reject unknown keys, so each such boundary — the
 * invitation response gate included — takes the answer from the schema.
 */
export const optionsFor = (schema: Schema.Top): { readonly onExcessProperty?: 'error' } => {
  const annotations = (schema as { ast?: { annotations?: Record<string, unknown> } }).ast
    ?.annotations
  return annotations?.['strictKeys'] === true ? { onExcessProperty: 'error' } : {}
}

/**
 * Decode, throwing on failure. Curried, so the schema is bound once and the value comes
 * last: `decodeOrThrow(X)(v)`.
 */
export const decodeOrThrow =
  <S extends Schema.Top>(schema: S) =>
  (value: unknown): S['Type'] =>
    // `Schema.Top` rather than `Codec<A, I, never, never>`: the tighter bound
    // reads better but does not survive a long `.annotate(...).pipe(check)`
    // chain, where the compiler widens the schema's service parameters and then
    // rejects schemas that decode perfectly well. The cast is confined here, and
    // the models it serves describe a WIRE FORMAT — synchronous and
    // dependency-free by construction, so a service-requiring schema could not
    // reach this function without also failing loudly on the first request.
    Schema.decodeUnknownSync(schema as never, optionsFor(schema))(value) as S['Type']

/** The outcome of a non-throwing decode. */
export type SafeDecodeResult<A> =
  | { readonly success: true; readonly data: A }
  | { readonly success: false; readonly error: Schema.SchemaError }

/**
 * Decode without throwing.
 *
 * Returns `{ success, data | error }` rather than Effect's `Result` on purpose: every
 * call site branches on `.success`. `error` is Effect's `SchemaError`, whose `message`
 * already renders the failing path.
 */
export const decodeSafe =
  <S extends Schema.Top>(schema: S) =>
  (value: unknown): SafeDecodeResult<S['Type']> => {
    // Same widening reason as `decodeOrThrow` above.
    const result = Schema.decodeUnknownResult(schema as never, optionsFor(schema))(value)
    return Result.isSuccess(result)
      ? { success: true, data: result.success as S['Type'] }
      : { success: false, error: result.failure }
  }
