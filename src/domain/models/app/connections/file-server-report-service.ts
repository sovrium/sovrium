/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * A decode problem inside an `sftp` or `ftp` connection, named by the
 * connection: `connections[0].props` says where, `connection 'carrier-sftp'`
 * says which server an operator has to fix. The problem's first line gains the
 * name; the rest is the decoder's own. Any other place is left as it was.
 * Pure.
 */
/** The `sftp` or `ftp` connection at `connections[index]`, or `undefined`. */
const fileServerAt = (
  document: unknown,
  index: number
): { readonly type: string; readonly name: string } | undefined => {
  const list = isRecord(document) ? document['connections'] : undefined
  const connection = Array.isArray(list) ? list[index] : undefined
  if (!isRecord(connection)) return undefined
  const { type, name } = connection
  return (type === 'sftp' || type === 'ftp') && typeof name === 'string'
    ? { type, name }
    : undefined
}

export const nameFileServerConnection = (
  lines: readonly string[],
  document: unknown,
  segments: readonly (string | number)[]
): readonly string[] => {
  const [top, index] = segments
  if (top !== 'connections' || typeof index !== 'number' || lines.length === 0) return lines
  const connection = fileServerAt(document, index)
  return connection === undefined
    ? lines
    : [`${connection.type} connection '${connection.name}': ${lines[0] ?? ''}`, ...lines.slice(1)]
}
