/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readKeyOf } from '@/domain/models/api/tables/read-key'

/**
 * The read a component bound to a read model makes: the wire read of the read
 * model (`GET /api/read-models/<name>`), its params as query parameters.
 *
 * A binding is drawn as a system source of the page is: the same planned read,
 * the same in-process answer as the reader, the same data block. So a binding
 * is written here as the system source that names that read, and everything
 * that draws, plans or seeds a system source serves a read model with no
 * second path. The source's `endpoint` is the read whole, its params and its
 * window in its query, each written as one query value: it is the key the
 * page's data block carries the answer under, and the address an island reads.
 */

/** Where the read models answer, before the name. */
export const READ_MODEL_ENDPOINT_PREFIX = '/api/read-models/'

/** The key of the answer its rows sit under. */
export const READ_MODEL_ROWS_KEY = 'rows'

/** A read model's name, as its schema allows it: nothing an address needs encoded. */
const READ_MODEL_NAME = /^[a-z][a-z0-9-]{0,63}$/

/** The address of the read model `name`, or `undefined` for a name no read model can have. */
export const readModelEndpoint = (name: unknown): string | undefined =>
  typeof name === 'string' && READ_MODEL_NAME.test(name)
    ? `${READ_MODEL_ENDPOINT_PREFIX}${name}`
    : undefined

/** Whether `endpoint` is the address of a read model, with or without its query. */
export const isReadModelEndpoint = (endpoint: unknown): boolean => {
  if (typeof endpoint !== 'string' || !endpoint.startsWith(READ_MODEL_ENDPOINT_PREFIX)) return false
  const [path = ''] = endpoint.split('?')
  return READ_MODEL_NAME.test(path.slice(READ_MODEL_ENDPOINT_PREFIX.length))
}

/** A param value as a binding writes it, or as a request resolved it. */
export type ReadModelBindingValue = string | number | boolean

/** The rows one page of a read model holds when its read names no `limit`: the wire's default. */
export const READ_MODEL_DEFAULT_PAGE_SIZE = 20

/** The most rows one read of a read model answers: the wire's ceiling. */
export const READ_MODEL_MAX_ROWS = 100

/**
 * The window a component of `type` reads a read model through, as the `limit`
 * its read names. A KPI shows the first row and a grid pages by itself, so
 * neither names one here; every other element draws all it is given, and asks
 * for as many rows as one read answers.
 */
export const readModelWindowOf = (type: unknown): string | undefined =>
  type === 'kpi' || type === 'table' ? undefined : String(READ_MODEL_MAX_ROWS)

/** The system source a read-model binding is drawn as. */
export interface ReadModelSystemSource {
  /** The read whole: the read model's address, its params and its window in its query. */
  readonly endpoint: string
  readonly rowsKey: typeof READ_MODEL_ROWS_KEY
  /** A KPI's figure: the named column of the answer's first row. */
  readonly valuePath?: string
}

/** What a binding says beside its read model's name. */
export interface ReadModelBindingParts {
  /** Each param's value: as written, or as resolved for a request. */
  readonly params?: Readonly<Record<string, ReadModelBindingValue>> | undefined
  /** The column a KPI shows. */
  readonly value?: unknown
  /** The type of the component that carries the binding: it decides the window. */
  readonly type?: unknown
}

/**
 * The system source of a binding to the read model `name`: its read, with its
 * params as query parameters (each value as text, written as one query value;
 * the read model checks it against its declared type) and the window its
 * component reads through. `undefined` for a name no read model can have.
 */
export function readModelSystemSource(
  name: unknown,
  { params, value, type }: ReadModelBindingParts = {}
): ReadModelSystemSource | undefined {
  const endpoint = readModelEndpoint(name)
  if (endpoint === undefined) return undefined
  const window = readModelWindowOf(type)
  const query = {
    ...Object.fromEntries(
      Object.entries(params ?? {}).map(([param, given]) => [param, String(given)] as const)
    ),
    ...(window !== undefined && { limit: window }),
  }
  return {
    endpoint: readKeyOf(endpoint, query),
    rowsKey: READ_MODEL_ROWS_KEY,
    ...(typeof value === 'string' && { valuePath: `${READ_MODEL_ROWS_KEY}.0.${value}` }),
  }
}
