/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

type EnvRecord = Readonly<Record<string, string | undefined>>

/**
 * The address a file kept with an outside S3-compatible provider is read
 * from, as the storage client addresses it: the endpoint itself in path style
 * (`STORAGE_S3_FORCE_PATH_STYLE=true`), the bucket under the endpoint's host
 * otherwise. `undefined` when the files are kept by the server itself (on
 * disk or in the database), or when the endpoint does not parse.
 *
 * It says where the files are, not whether a page may load them: a reader of
 * it judges the address it gets.
 */
export const storagePublicAddressOf = (env: EnvRecord): string | undefined => {
  if (env['STORAGE_PROVIDER'] !== 's3') return undefined
  const endpoint = parseUrl(env['STORAGE_S3_ENDPOINT'] ?? '')
  if (endpoint === undefined) return undefined
  if (env['STORAGE_S3_FORCE_PATH_STYLE'] === 'true') return endpoint.origin
  const bucket = env['STORAGE_S3_BUCKET'] ?? ''
  if (bucket === '') return undefined
  const port = endpoint.port === '' ? '' : `:${endpoint.port}`
  return `${endpoint.protocol}//${bucket}.${endpoint.hostname}${port}`
}
