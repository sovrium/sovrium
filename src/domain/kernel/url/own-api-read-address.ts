/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Is `address` one a page element may read from this app's own API?
 *
 * The check the server applies before it reads a page element's endpoint on
 * the render path, as the visitor (`isReadableOwnApiEndpoint`). An address
 * that fails is never requested; the element reads nothing.
 *
 * It holds when the address:
 *  - names a path under `/api/` (an absolute address is judged by its path;
 *    which origin it may name is each reader's own rule);
 *  - has no segment that reads as `.` or `..`, in any spelling;
 *  - holds no backslash, no fragment, no space and no control character.
 *
 * Kept free of imports, so a browser reader can adopt it without a payload.
 */
export const isOwnApiReadAddress = (address: string): boolean => {
  const segments = (address.replace(ORIGIN, '').split('?')[0] ?? '').split('/').map(decoded)
  return (
    !UNSAFE.test(address) &&
    segments[0] === '' &&
    segments[1] === 'api' &&
    segments.length > 2 &&
    !segments.some((segment) => segment === '.' || segment === '..')
  )
}

/** A character outside printable text, a backslash or a fragment. */
const UNSAFE = /[^!-~\u00a0-\uffff]|[\\#]/

/** The scheme and authority of an absolute address. */
const ORIGIN = /^[a-z][\w+.-]*:\/\/[^/?#]*/i

/** One percent-decoding, or the text as written when it is not valid encoding. */
const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
