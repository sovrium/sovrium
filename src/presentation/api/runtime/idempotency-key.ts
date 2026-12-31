/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a request says about its idempotency key (`idempotency.ts`): the key
 * it carries, the body without it, and the digest two bodies are compared by.
 */

import { createHash } from 'node:crypto'

/** The body field a native form post carries its key in. */
export const IDEMPOTENCY_FIELD = '_idempotency'

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

/** What a request says about its key. */
export type IdempotencyKeyReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'key'; readonly key: string }

/** The request's key: the header when one is sent, else the body field. */
export function readIdempotencyKey(
  header: string | undefined,
  field: unknown
): IdempotencyKeyReading {
  const supplied = header ?? field
  if (supplied === undefined) return { kind: 'absent' }
  return typeof supplied === 'string' && KEY_PATTERN.test(supplied)
    ? { kind: 'key', key: supplied }
    : { kind: 'invalid' }
}

/** The body without its key field: what is stored, run and compared. */
export function withoutIdempotencyField(
  body: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([name]) => name !== IDEMPOTENCY_FIELD))
}

/** A value with its object keys sorted and each file reduced to its name, type and size. */
function canonical(value: unknown): unknown {
  if (value instanceof File) return { name: value.name, type: value.type, size: value.size }
  if (Array.isArray(value)) return value.map(canonical)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((name) => [name, canonical((value as Record<string, unknown>)[name])])
  )
}

/** The digest two bodies are compared by: the same values, whatever their order. */
export function fingerprintOf(body: Readonly<Record<string, unknown>>): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(body)) ?? '')
    .digest('hex')
}
