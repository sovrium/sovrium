/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One media type, `type "/" subtype`, each a token of RFC 9110 `tchar`s
 * (§5.6.2), already lower-cased. Nothing else: no list, no space, no comma.
 */
const SINGLE_MEDIA_TYPE = /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+$/

/**
 * The media type a `Content-Type` value names, lower-cased and without its
 * parameters, or `''` when the value names no single media type: absent,
 * malformed, or two values joined into one (`text/html, application/json`,
 * as two `Content-Type` headers merged by the way they were sent). A reader
 * that accepts only some types therefore refuses such a value like any other
 * type it does not accept.
 */
export const mediaTypeOf = (contentType: string | undefined): string => {
  const essence = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  return SINGLE_MEDIA_TYPE.test(essence) ? essence : ''
}

/** Whether a media type ({@link mediaTypeOf}) is JSON: `application/json`, or any `+json` type. */
export const isJsonMediaType = (mediaType: string): boolean =>
  mediaType === 'application/json' || mediaType.endsWith('+json')
