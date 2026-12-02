/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  MUTATION_ID_HEADER,
  MUTATION_ID_MAX_LENGTH,
  READ_SET_HEADER,
  WRITE_RECEIPT_HEADER,
} from '@/domain/models/api/write-receipt'
import { writeContractRouteOf } from '@/presentation/api/runtime/write-receipt-headers'

/**
 * The write contract in the API reference: every operation that accepts a
 * mutation id documents it as a header parameter, and each of its `2xx`
 * answers documents `X-Sovrium-Wrote`; an automation entry point's answers
 * also document `X-Sovrium-Read-Set`. Applied once to the assembled document,
 * with the door's own route list (`writeContractRouteOf`), so the reference
 * and the door cannot disagree about which operation takes the header.
 */

type Operation = Readonly<Record<string, unknown>>
type PathItem = Readonly<Record<string, unknown>>

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'])

const MUTATION_ID_PARAMETER = {
  in: 'header',
  name: MUTATION_ID_HEADER,
  required: false,
  description:
    "A token the page chooses for this write, to recognise the change events it causes: they carry it back on the connections of the writer's own session only. 1 to 64 letters, digits, '-' or '_'; a malformed value is refused with 400 before anything else is checked. A correlation token, never a permission: the same id sent twice writes twice.",
  schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$', maxLength: MUTATION_ID_MAX_LENGTH },
}

const WRITE_RECEIPT_RESPONSE_HEADER = {
  description:
    'Compact JSON naming each table the request wrote, its own commit and a run it started that ended before the answer, that the caller may read: `{"tables":[{"table":"orders","generation":12,"ids":["41"]}]}`, sorted by table. `ids` lists the written records the caller may read, before or after the write; `gone` lists those of them she could read before the write and can no longer read after it (an update that took the record out of her row-level read rule), absent when there are none. Past 100 ids, or past 4,096 bytes with them, every table is listed without `ids` and `gone`. `pending: true` when a run was still running; `incomplete: true` when tables were dropped to stay within 4,096 bytes.',
  schema: { type: 'string' },
}

const READ_SET_RESPONSE_HEADER = {
  description:
    'Compact JSON naming each table the run read rows from that the caller may read, with its generation at the time of the read: `{"tables":[{"table":"deals","generation":7}]}`.',
  schema: { type: 'string' },
}

/** Whether a response key is a `2xx` status. */
const isSuccess = (status: string): boolean => /^2\d\d$/.test(status) || status === '2XX'

/** `operation` documenting the contract of its route. */
const withContract = (operation: Operation, entryPoint: boolean): Operation => {
  const parameters = Array.isArray(operation['parameters'])
    ? (operation['parameters'] as readonly unknown[])
    : []
  const responses = (operation['responses'] ?? {}) as Readonly<Record<string, Operation>>
  const answerHeaders = {
    [WRITE_RECEIPT_HEADER]: WRITE_RECEIPT_RESPONSE_HEADER,
    ...(entryPoint ? { [READ_SET_HEADER]: READ_SET_RESPONSE_HEADER } : {}),
  }
  return {
    ...operation,
    parameters: [...parameters, MUTATION_ID_PARAMETER],
    responses: Object.fromEntries(
      Object.entries(responses).map(([status, response]) => [
        status,
        isSuccess(status)
          ? {
              ...response,
              headers: {
                ...((response['headers'] ?? {}) as Readonly<Record<string, unknown>>),
                ...answerHeaders,
              },
            }
          : response,
      ])
    ),
  }
}

/** A path's operations, each accepting route documenting the contract. */
const withPathContract = (path: string, item: PathItem): PathItem =>
  Object.fromEntries(
    Object.entries(item).map(([key, value]) => {
      const route = HTTP_METHODS.has(key) ? writeContractRouteOf(key, path) : undefined
      return [
        key,
        route === undefined ? value : withContract(value as Operation, route === 'entry-point'),
      ]
    })
  )

/** The document with the write contract documented on every accepting operation. */
export const withWriteContractDocumented = <D extends { readonly paths?: unknown }>(
  document: D
): D => {
  const paths = (document.paths ?? {}) as Readonly<Record<string, PathItem>>
  return {
    ...document,
    paths: Object.fromEntries(
      Object.entries(paths).map(([path, item]) => [path, withPathContract(path, item)])
    ),
  }
}
