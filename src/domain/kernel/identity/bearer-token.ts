/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Authorization: Bearer <token>`: the scheme in any case, one or more spaces
 * or tabs, then one run of non-space characters, trailing whitespace ignored.
 */
const BEARER_HEADER = /^bearer[ \t]+(\S+)\s*$/i

/**
 * The token an `Authorization` header presents as a bearer credential, or
 * `undefined` for a missing header, another scheme, or anything that is not
 * exactly one token.
 */
export const readBearerToken = (header: string | undefined): string | undefined =>
  header === undefined ? undefined : BEARER_HEADER.exec(header)?.[1]
