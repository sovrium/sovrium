/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A generic record sheet's Permissions tab: for each role, and each person a
 * grant names on the record, whether she reads, changes and deletes it and
 * which fields she reads and sets — read from
 * `/api/admin/tables/:table/records/:recordId/access`.
 *
 * Read-only, and it says so: no control inside it. The server offers the tab
 * to an admin only, the one reader the permissions read answers.
 */

import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import type { AccessWords } from './record-drawer-access-tab'
import type { ReactElement } from 'react'

interface AccessRow {
  readonly role: string
  readonly userName?: string
  readonly read: string
  readonly update: string
  readonly delete: string
  readonly readableFields: readonly string[]
  readonly writableFields: readonly string[]
  readonly condition?: string
}

async function fetchMatrix(
  table: string,
  recordId: string,
  signal: AbortSignal
): Promise<readonly AccessRow[]> {
  const path = `/api/admin/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/access`
  const res = await readAddress(path, { signal })
  if (!res.ok) return []
  const body = (await res.json()) as { roles?: AccessRow[]; grants?: AccessRow[] }
  return [...(body.roles ?? []), ...(body.grants ?? [])]
}

const CELL = 'py-1 pr-3 align-top text-sm'

/** One row of the matrix: who, the three verdicts, and the fields. */
function MatrixRow({ row, words }: { readonly row: AccessRow; readonly words: AccessWords }) {
  const who = row.userName === undefined ? row.role : `${row.userName} · ${row.role}`
  const reads = row.readableFields.join(', ')
  const sets = row.writableFields.join(', ')
  return (
    <tr>
      <td className={CELL}>
        {who}
        {row.condition !== undefined && (
          <p className="text-muted-foreground text-xs">{row.condition}</p>
        )}
      </td>
      {[row.read, row.update, row.delete].map((verdict, index) => (
        <td
          key={index}
          className={CELL}
        >
          {words[verdict] ?? verdict}
        </td>
      ))}
      <td className={CELL}>
        {reads !== '' && (words['permissionsReads'] ?? '{fields}').replace('{fields}', reads)}
        {sets !== '' && (
          <p className="text-muted-foreground text-xs">
            {(words['permissionsSets'] ?? '{fields}').replace('{fields}', sets)}
          </p>
        )}
      </td>
    </tr>
  )
}

const HEADS = [
  'accessRole',
  'permissionsRead',
  'permissionsChange',
  'permissionsDelete',
  'permissionsFields',
] as const

/** The matrix: a header row, then a row per role and per grant-holder. */
function MatrixTable({
  rows,
  words,
}: {
  readonly rows: readonly AccessRow[]
  readonly words: AccessWords
}): ReactElement {
  return (
    <table className="w-full text-left">
      <thead>
        <tr className="text-muted-foreground">
          {HEADS.map((head) => (
            <th
              key={head}
              className={CELL}
            >
              {words[head]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <MatrixRow
            key={index}
            row={row}
            words={words}
          />
        ))}
      </tbody>
    </table>
  )
}

/** The Permissions tab's panel. */
export function PermissionsPanel({
  table,
  recordId,
  words,
}: {
  readonly table: string
  readonly recordId: string
  readonly words: AccessWords
}): ReactElement {
  const matrix = usePlannedQuery({
    queryKey: ['record-drawer', 'permissions', table, recordId],
    // Read when the tab opens, as before: no write of the page reads it again.
    meta: { reads: [], class: 'derived' },
    queryFn: ({ signal }) => fetchMatrix(table, recordId, signal),
    retry: false,
    refetchOnWindowFocus: false,
  })
  return (
    <section
      aria-label={words['permissions']}
      className="flex flex-col gap-3"
    >
      <p className="text-muted-foreground text-sm">{words['permissionsBody']}</p>
      {matrix.data === undefined ? (
        <p
          role="status"
          aria-live="polite"
          className="text-muted-foreground text-sm"
        >
          {words['loading']}
        </p>
      ) : (
        <MatrixTable
          rows={matrix.data}
          words={words}
        />
      )}
    </section>
  )
}
