/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write Receipt Coverage — ENFORCING: every write operation of the API
 * reference declares the write-refresh contract.
 *
 * WHY
 * ---
 * A page refreshes what a write touched from the write's answer: the request
 * carries a mutation id (`X-Sovrium-Mutation-Id`) and the answer a write
 * receipt (`X-Sovrium-Wrote`), ADR-068 D1 and D2 as amended (A1). A write
 * route that does neither leaves every element of the page stale after it. The
 * API reference is the contract a client is written against, so the gate reads
 * that: an operation that accepts the id but does not document it is a client
 * nobody can write.
 *
 * WHAT COUNTS AS A WRITE OPERATION
 * --------------------------------
 * Whatever the door says: `writeContractRouteOf`
 * (`src/presentation/api/runtime/write-receipt-headers.ts`), the one function
 * the mutation-id middleware and the API reference both read. This gate
 * imports it and keeps no route list of its own, so a family the door gains is
 * censused at once. The door's three answers are the census kinds:
 *
 * - `write`: a write under `/api/tables/`, a form submission and the edit of
 *   one, and the engine's own writes (buckets, signature requests, links, an
 *   automation's pause and resume, design-system shares);
 * - `entry-point`: a webhook (any method), a manual trigger, a page button, a
 *   decision on a run's approval request, a function endpoint under `/fn/`;
 * - `directory`: a write about a person (the user directory and their own
 *   account). Never a sign-in, a sign-up or a sign-out.
 *
 * The operations are read off the OpenAPI document `getOpenAPIDocument()`
 * builds (`src/presentation/api/openapi/document.ts`), with no app config: the
 * generic `{tableId}` paths, which every config expands per table, so one
 * generic operation stands for all of its expansions. The door is asked about
 * the path as the reference writes it (`{param}` segments included), exactly
 * as the reference's own documenter asks it.
 *
 * Each write operation is checked for (a) a header parameter named
 * `X-Sovrium-Mutation-Id` (case-insensitive, `$ref` parameters resolved) and
 * (b) an `X-Sovrium-Wrote` header on any of its responses (`$ref` responses
 * resolved). An entry point is also checked for `X-Sovrium-Read-Set`
 * (DEC-1665 point 12), reported, never required: a run reads rows only when
 * its steps do.
 *
 * WHAT THE GATE CAN AND CANNOT CATCH
 * ----------------------------------
 * The reference documents the contract with the same function
 * (`withWriteContractDocumented`), so the gate cannot catch a route the door
 * does not list: door and reference are wrong together there. It catches what
 * the documenter leaves out: an accepting operation that declares no `2xx`
 * answer (the receipt is documented on `2xx` answers only), a document
 * assembled without the documenter, and an empty document. To make the first
 * blind spot visible, the census counts the non-read operations of the
 * reference the door does NOT list; `--outside` prints them, for a reader to
 * judge whether one of them is a page's write.
 *
 * ROUTES OUTSIDE THE REFERENCE
 * ----------------------------
 * Part of what the door serves is not in the API reference at all, so no
 * operation exists to check: most of Better Auth's own routes
 * (`/api/auth/organization/*`, `update-user`, the session revocations), the
 * operator console's write routes (`/api/admin/buckets`, `/api/admin/links`,
 * the design-system shares, an automation's pause and resume), the signature
 * routes, and every function endpoint (`/fn/*` is a plain Hono route beside
 * the OpenAPI app). `DOOR_PROBES` below holds one real request per such
 * family: the gate fails when the door stops listing one, and the census says
 * how many of the probes the reference documents and names those it does not.
 * That is the whole hold on those routes here. Their full route table is held
 * by the door's own unit test
 * (`src/presentation/api/runtime/write-receipt-headers.test.ts`), and whether
 * a route ACTUALLY reads the id and emits the header by the write-refresh
 * specs; this gate sees neither.
 *
 * ENFORCING (ADR-068 A1): any write operation lacking either half of the
 * contract fails, with no baseline and no ignore list. A broken instrument fails too: the floor on
 * write operations and the canaries throw, because a census of an empty
 * document is not a clean one.
 *
 * Skip flag: `--skip-write-receipt-coverage`.
 */

import {
  MUTATION_ID_HEADER,
  READ_SET_HEADER,
  WRITE_RECEIPT_HEADER,
} from '@/domain/models/api/write-receipt'
import { getOpenAPIDocument } from '@/presentation/api/openapi/document'
import {
  writeContractRouteOf,
  type WriteContractRoute,
} from '@/presentation/api/runtime/write-receipt-headers'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'Write Receipt Coverage'

export { MUTATION_ID_HEADER, READ_SET_HEADER, WRITE_RECEIPT_HEADER }

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const

const READ_METHODS: ReadonlySet<string> = new Set(['get', 'head', 'options', 'trace'])

/** What the door says an operation is to the write contract. */
export type WriteKind = NonNullable<WriteContractRoute>

const WRITE_KINDS = ['write', 'entry-point', 'directory'] as const satisfies readonly WriteKind[]

/**
 * Whether the door serves `method path` the write contract, and as what. The
 * door's own answer, never a list kept here.
 */
export const writeKindOf = (method: string, path: string): WriteKind | undefined =>
  writeContractRouteOf(method, path)

/** The part of the API an operation belongs to: `/api/<area>/…`, or `fn`. */
export const areaOf = (path: string): string => {
  const [first, second] = path.split('/').filter((segment) => segment !== '')
  return first === 'api' ? (second ?? 'api') : (first ?? '/')
}

/** The slice of an OpenAPI document this gate reads. */
interface OpenApiLike {
  readonly paths?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>
  readonly components?: {
    readonly parameters?: Readonly<Record<string, unknown>>
    readonly responses?: Readonly<Record<string, unknown>>
  }
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Follow a local `#/components/<kind>/<name>` reference, once. */
const resolve = (
  value: unknown,
  doc: OpenApiLike,
  kind: 'parameters' | 'responses'
): Readonly<Record<string, unknown>> | undefined => {
  if (!isObject(value)) return undefined
  const ref = value['$ref']
  if (typeof ref !== 'string') return value
  const prefix = `#/components/${kind}/`
  if (!ref.startsWith(prefix)) return undefined
  const target = doc.components?.[kind]?.[ref.slice(prefix.length)]
  return isObject(target) ? target : undefined
}

const sameHeader = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Whether the operation (or its path item) takes `header` as a header parameter. */
export const declaresHeaderParameter = (
  operation: Readonly<Record<string, unknown>>,
  pathItem: Readonly<Record<string, unknown>>,
  doc: OpenApiLike,
  header: string
): boolean =>
  [operation['parameters'], pathItem['parameters']]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .map((parameter) => resolve(parameter, doc, 'parameters'))
    .some(
      (parameter) =>
        parameter?.['in'] === 'header' &&
        typeof parameter['name'] === 'string' &&
        sameHeader(parameter['name'], header)
    )

/** Whether any response of the operation declares `header`. */
export const declaresResponseHeader = (
  operation: Readonly<Record<string, unknown>>,
  doc: OpenApiLike,
  header: string
): boolean => {
  const { responses } = operation
  if (!isObject(responses)) return false
  return Object.values(responses)
    .map((response) => resolve(response, doc, 'responses'))
    .some((response) => {
      const headers = response?.['headers']
      return isObject(headers) && Object.keys(headers).some((name) => sameHeader(name, header))
    })
}

export interface WriteOperation {
  readonly id: string
  readonly kind: WriteKind
  readonly mutationId: boolean
  readonly wrote: boolean
  /** Only meaningful for an entry point. */
  readonly readSet: boolean
}

/** Every write operation of the document, with what it declares. */
export const writeOperationsOf = (doc: OpenApiLike): readonly WriteOperation[] =>
  Object.entries(doc.paths ?? {}).flatMap(([path, item]) => {
    if (item === undefined) return []
    return HTTP_METHODS.flatMap((method) => {
      const operation = item[method]
      const kind = writeKindOf(method, path)
      if (!isObject(operation) || kind === undefined) return []
      return [
        {
          id: `${method.toUpperCase()} ${path}`,
          kind,
          mutationId: declaresHeaderParameter(operation, item, doc, MUTATION_ID_HEADER),
          wrote: declaresResponseHeader(operation, doc, WRITE_RECEIPT_HEADER),
          readSet: declaresResponseHeader(operation, doc, READ_SET_HEADER),
        },
      ]
    })
  })

/** An operation is covered when it declares both halves of the contract. */
export const isCovered = (operation: WriteOperation): boolean =>
  operation.mutationId && operation.wrote

/** A one-operation document, for the canaries. */
const docOf = (
  method: string,
  path: string,
  operation: Readonly<Record<string, unknown>>
): OpenApiLike => ({ paths: { [path]: { [method]: operation } } })

const BOTH_DECLARED = {
  parameters: [{ in: 'header', name: 'x-sovrium-mutation-id', schema: { type: 'string' } }],
  responses: { '201': { description: 'Created', headers: { 'X-Sovrium-Wrote': {} } } },
}

/** Canary verdict: a write operation the census would list as uncovered. */
const flagsUncovered = (doc: OpenApiLike): boolean =>
  writeOperationsOf(doc).some((operation) => !isCovered(operation))

const CANARIES: readonly Canary<OpenApiLike>[] = [
  {
    name: 'a record create declaring neither header',
    input: docOf('post', '/api/tables/{tableId}/records', {
      responses: { '201': { description: 'Created' } },
    }),
    expect: 'flag',
    why: 'the classifier no longer sees a table write, so the census reads complete while no write declares the contract',
  },
  {
    name: 'a webhook declaring the id but no receipt',
    input: docOf('post', '/api/automations/{name}/webhook', {
      parameters: BOTH_DECLARED.parameters,
      responses: { '200': { description: 'OK' } },
    }),
    expect: 'flag',
    why: 'half the contract is not the contract: a page cannot refresh from an answer that does not say what it wrote',
  },
  {
    name: 'a record update declaring both, through $ref',
    input: {
      paths: {
        '/api/tables/{tableId}/records/{recordId}': {
          patch: {
            parameters: [{ $ref: '#/components/parameters/MutationId' }],
            responses: { '200': { $ref: '#/components/responses/Wrote' } },
          },
        },
      },
      components: {
        parameters: { MutationId: BOTH_DECLARED.parameters[0] },
        responses: { Wrote: { description: 'OK', headers: { 'x-sovrium-wrote': {} } } },
      },
    },
    expect: 'silent',
    why: 'a shared parameter or response component is how a contract is declared once; not resolving it would flag every covered route',
  },
  {
    name: 'a record read',
    input: docOf('get', '/api/tables/{tableId}/records', { responses: { '200': {} } }),
    expect: 'silent',
    why: 'a read accepts no mutation id; counting it would bury the writes in noise',
  },
  {
    name: 'a run replay',
    input: docOf('post', '/api/automations/runs/{id}/replay', { responses: { '200': {} } }),
    expect: 'silent',
    why: 'the door does not list the run controls other than an approval decision; they are not page writes',
  },
  {
    name: 'a ban declaring neither header',
    input: docOf('post', '/api/auth/admin/ban-user', { responses: { '200': {} } }),
    expect: 'flag',
    why: 'the gate does not ask the door: a write about a person is a write operation, and a census blind to it reads complete',
  },
  {
    name: 'an approval decision declaring the id but no receipt',
    input: docOf('post', '/api/automations/runs/{runId}/approvals/{approvalId}/approve', {
      parameters: BOTH_DECLARED.parameters,
      responses: { '200': { description: 'OK' } },
    }),
    expect: 'flag',
    why: 'a decision resumes a run that writes; the door lists it as an entry point and the reference must say what it wrote',
  },
  {
    name: 'a sign-in',
    input: docOf('post', '/api/auth/sign-in/email', { responses: { '200': {} } }),
    expect: 'silent',
    why: 'a sign-in changes who is reading and the page loads again; the door never lists it',
  },
]

/** One real request the door serves the contract on, from a family the reference may not hold. */
export interface DoorProbe {
  readonly method: string
  readonly path: string
  readonly kind: WriteKind
}

/**
 * One request per family of the door (see ROUTES OUTSIDE THE REFERENCE). A
 * probe the door stops listing fails the gate: the family left the contract,
 * which is a decision to record here, never a silent loss. This is a tripwire
 * on the import, not a route list: what counts as a write is still the door's
 * answer alone.
 */
export const DOOR_PROBES: readonly DoorProbe[] = [
  { method: 'POST', path: '/api/tables/orders/records', kind: 'write' },
  { method: 'POST', path: '/api/forms/contact/submissions', kind: 'write' },
  { method: 'PUT', path: '/api/forms/contact/submissions/edit/t0k3n', kind: 'write' },
  { method: 'POST', path: '/api/buckets/docs/files', kind: 'write' },
  { method: 'POST', path: '/api/signatures/sign', kind: 'write' },
  { method: 'POST', path: '/api/admin/buckets/docs/files', kind: 'write' },
  { method: 'POST', path: '/api/admin/links', kind: 'write' },
  { method: 'POST', path: '/api/admin/design-system/shares', kind: 'write' },
  { method: 'POST', path: '/api/admin/automations/intake/pause', kind: 'write' },
  { method: 'POST', path: '/api/admin/automations/intake/resume', kind: 'write' },
  { method: 'POST', path: '/api/automations/intake/webhook', kind: 'entry-point' },
  { method: 'POST', path: '/api/automations/intake/trigger', kind: 'entry-point' },
  { method: 'POST', path: '/api/automations/intake/form-action', kind: 'entry-point' },
  { method: 'POST', path: '/api/automations/runs/r1/approvals/a1/approve', kind: 'entry-point' },
  { method: 'POST', path: '/api/automations/runs/r1/approvals/a1/reject', kind: 'entry-point' },
  { method: 'POST', path: '/fn/quote', kind: 'entry-point' },
  { method: 'POST', path: '/api/auth/admin/ban-user', kind: 'directory' },
  { method: 'POST', path: '/api/auth/organization/add-team-member', kind: 'directory' },
  { method: 'POST', path: '/api/auth/update-user', kind: 'directory' },
  { method: 'POST', path: '/api/auth/revoke-other-sessions', kind: 'directory' },
  { method: 'PUT', path: '/api/admin/users/u1/groups', kind: 'directory' },
  { method: 'POST', path: '/api/admin/invitations/i1/resend', kind: 'directory' },
  { method: 'POST', path: '/api/account/avatar', kind: 'directory' },
  { method: 'POST', path: '/api/account/delete', kind: 'directory' },
]

const idOf = (probe: DoorProbe): string => `${probe.method} ${probe.path}`

/** The probes the door no longer lists as their kind. */
export const lostProbes = (
  probes: readonly DoorProbe[],
  door: (method: string, path: string) => WriteKind | undefined = writeKindOf
): readonly string[] =>
  probes
    .filter((probe) => door(probe.method, probe.path) !== probe.kind)
    .map(
      (probe) =>
        `${idOf(probe)} (expected ${probe.kind}, the door says ${String(door(probe.method, probe.path))})`
    )

/** A reference path as a pattern over real paths: `{param}` is one segment. */
const templatePattern = (template: string): RegExp =>
  new RegExp(
    `^${template
      .split(/\{[^}/]+\}/)
      .map((literal) => literal.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))
      .join('[^/]+')}/?$`
  )

/** Whether the reference holds an operation serving `probe`. */
export const isDocumented = (probe: DoorProbe, doc: OpenApiLike): boolean =>
  Object.entries(doc.paths ?? {}).some(
    ([template, item]) =>
      isObject(item?.[probe.method.toLowerCase()]) && templatePattern(template).test(probe.path)
  )

/** The non-read operations of the reference the door does not list. */
export const outsideOperationsOf = (doc: OpenApiLike): readonly string[] =>
  Object.entries(doc.paths ?? {})
    .flatMap(([path, item]) =>
      HTTP_METHODS.filter(
        (method) =>
          !READ_METHODS.has(method) &&
          isObject(item?.[method]) &&
          writeKindOf(method, path) === undefined
      ).map((method) => `${method.toUpperCase()} ${path}`)
    )
    .toSorted()

/**
 * Fewer write operations than this in the config-less document means the
 * document was not built, or the door lost a family, not that the API lost its
 * writes. The population is the write routes, which the contract does not
 * remove.
 */
const MIN_WRITE_OPERATIONS = 30

const LIST_LIMIT = 40

const countBy = (values: readonly string[], order?: readonly string[]): string => {
  const keys = order ?? [...new Set(values)].toSorted()
  return keys.map((key) => `${values.filter((value) => value === key).length} ${key}`).join(', ')
}

export const runWriteReceiptCoverage = (): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flagsUncovered)
  const lost = lostProbes(DOOR_PROBES)
  if (lost.length > 0) {
    throw new Error(
      `${CHECK}: the door (writeContractRouteOf) no longer serves the write contract on ${lost.length} probed route(s):\n` +
        lost.map((line) => `  ${line}`).join('\n') +
        '\nA family left the write contract. If that is decided, update DOOR_PROBES in the same commit as the door; otherwise the door lost a route and every page writing through it goes stale.'
    )
  }
  const doc = getOpenAPIDocument() as OpenApiLike
  const operations = writeOperationsOf(doc)
  assertFloor({
    check: CHECK,
    name: 'write operation(s) in the API reference',
    actual: operations.length,
    min: MIN_WRITE_OPERATIONS,
    why: 'the document holds too few writes to census; an empty document reports every write covered by reading none',
  })
  WRITE_KINDS.forEach((kind) =>
    assertFloor({
      check: CHECK,
      name: `${kind} operation(s) in the API reference`,
      actual: operations.filter((operation) => operation.kind === kind).length,
      min: 1,
      why: 'a kind the door lists has no operation left in the reference, so that kind is censused by reading none',
    })
  )
  const undocumented = DOOR_PROBES.filter((probe) => !isDocumented(probe, doc))
  const outside = outsideOperationsOf(doc)

  censusLine(CHECK, [
    `${operations.length} write operation(s) (${countBy(
      operations.map((operation) => operation.kind),
      WRITE_KINDS
    )}; by area: ${countBy(operations.map((operation) => areaOf(operation.id.split(' ')[1] ?? '')))})`,
    `${DOOR_PROBES.length} door probe(s), ${DOOR_PROBES.length - undocumented.length} documented, ${undocumented.length} served outside the reference (${undocumented.map(idOf).join(', ')})`,
    `${outside.length} non-read operation(s) of the reference outside the contract (--outside lists them)`,
    canaryCensus(CANARIES),
    'not covered: a route the door does not list, the routes outside the reference beyond their probe (the unit test of the door holds their table), and whether a route actually reads the id and emits the header; ENFORCING',
  ])
  return coverageOutcome(operations)
}

/**
 * The verdict over a list of write operations: every one declares both halves
 * of the contract, or the check fails naming each that does not.
 */
export const coverageOutcome = (operations: readonly WriteOperation[]): DriftOutcome => {
  const count = (predicate: (operation: WriteOperation) => boolean): number =>
    operations.filter(predicate).length
  const entryPoints = operations.filter((operation) => operation.kind === 'entry-point')
  const uncovered = operations.filter((operation) => !isCovered(operation))
  const missing = uncovered.map(
    (operation) =>
      `  ${operation.id}: missing ${[
        ...(operation.mutationId ? [] : [MUTATION_ID_HEADER]),
        ...(operation.wrote ? [] : [WRITE_RECEIPT_HEADER]),
      ].join(' and ')}`
  )
  const summary =
    `${CHECK}: ${operations.length} write operation(s); ` +
    `${count((operation) => operation.mutationId)} declare ${MUTATION_ID_HEADER}, ` +
    `${count((operation) => operation.wrote)} declare ${WRITE_RECEIPT_HEADER}, ` +
    `${count(isCovered)} declare both; ` +
    `${entryPoints.filter((operation) => operation.readSet).length} of ${entryPoints.length} ` +
    `entry point(s) declare ${READ_SET_HEADER}.`
  if (uncovered.length === 0) return { ok: true, report: summary }
  const lines = [
    summary,
    `${uncovered.length} write operation(s) without the full contract:`,
    ...missing.slice(0, LIST_LIMIT),
    ...(missing.length > LIST_LIMIT ? [`  … and ${missing.length - LIST_LIMIT} more`] : []),
    'Fix: the reference documents the contract on exactly the routes the door serves it on',
    '(`withWriteContractDocumented` in src/presentation/api/openapi/write-contract.ts, driven by',
    '`writeContractRouteOf` in src/presentation/api/runtime/write-receipt-headers.ts). A new write',
    'route the door does not list is the defect: add it there, so the route is served the contract',
    'and documents it. Never exempt an operation here.',
  ]
  return { ok: false, report: lines.join('\n') }
}

if (import.meta.main) {
  const outcome = runWriteReceiptCoverage()
  console.log(outcome.report)
  if (process.argv.includes('--outside')) {
    console.log(outsideOperationsOf(getOpenAPIDocument() as OpenApiLike).join('\n'))
  }
  process.exit(outcome.ok ? 0 : 1)
}
