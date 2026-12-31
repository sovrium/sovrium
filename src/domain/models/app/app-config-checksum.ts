/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * App config checksum: a content hash of the WHOLE decoded app.
 *
 * An answer kept in memory was computed under one config: its tables, its
 * roles and grants, its views, its pages and its read models. Any of them may
 * change what the same read answers, so the digest of all of it is part of
 * every kept answer's key, and a changed config asks for none of the old ones.
 *
 * It differs from the two narrower digests on purpose: the migration checksum
 * covers the tables only, and the render checksum
 * (`app-render-checksum.ts`) only what changes a page's HTML.
 */

import { createHash } from 'node:crypto'

/** `value` with every object's keys in one order, so equal content serialises equally. */
const sorted = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(sorted)
  const record = value as Readonly<Record<string, unknown>>
  return Object.fromEntries(
    Object.keys(record)
      .toSorted()
      .map((key) => [key, sorted(record[key])])
  )
}

/**
 * A stable SHA-256 hex digest of everything `app` declares. Equal content
 * (whatever its key order) gives an equal digest; any change gives another.
 */
export const computeAppConfigChecksum = (app: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(sorted(app)) ?? '')
    .digest('hex')
