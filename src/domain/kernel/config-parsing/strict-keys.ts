/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sentinel `title` marking a struct that rejects unknown keys.
 *
 * Read back by `src/presentation/api/openapi/markers.ts`, which keeps
 * `additionalProperties: false` on a marked struct and strips it from every
 * other, then drops the marker before the document ships. It rides on `title`
 * because Effect drops every custom annotation on the way to JSON Schema, and
 * `title` is the only carrier that survives (see `optional-field.ts`).
 */
const STRICT_KEYS_TITLE = 'sovrium:strict-keys'

/**
 * The annotations a closed wire struct carries. A type alias, not an
 * interface: `annotate` takes an index-signature record, which an alias meets
 * and an interface does not.
 */
type StrictKeysAnnotation = {
  readonly strictKeys: true
  readonly title: typeof STRICT_KEYS_TITLE
  readonly identifier?: string
}

/**
 * The annotations of a struct that refuses unknown keys, named `identifier`
 * when one is given.
 *
 * Keys come in the order every hand-written copy used (`strictKeys`, `title`,
 * `identifier`), so a struct annotated through this helper publishes the same
 * JSON Schema bytes as one annotated by hand. Spread it to add a description:
 * `.annotate({ ...strictKeysAnnotation('X'), description: '…' })`.
 */
export const strictKeysAnnotation = (identifier?: string): StrictKeysAnnotation =>
  identifier === undefined
    ? { strictKeys: true, title: STRICT_KEYS_TITLE }
    : { strictKeys: true, title: STRICT_KEYS_TITLE, identifier }
