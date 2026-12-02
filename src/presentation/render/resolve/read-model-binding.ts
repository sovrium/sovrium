/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import { classifyCurrentUserValue } from '@/domain/models/app/pages/current-user-ref'
import {
  READ_MODEL_DEFAULT_PAGE_SIZE,
  readModelSystemSource,
  type ReadModelBindingValue,
} from '@/domain/models/app/pages/data-plan/read-model-read-service'
import { normalizeRouteParamRef } from '@/domain/models/app/pages/route-param-ref'
import { isComponentReferenceNode } from '@/presentation/render/resolve/component-reference'
import { componentFields, keyOf } from './component-rewrite'
import { rewriteSlotListsAsync, type ComponentListEntry } from './component-slot-walk'
import {
  resolveFilter,
  scopeTablesOf,
  type CurrentUserResolutionContext,
} from './current-user-resolver'
import { UNAUTHORIZED, type DataSourceDb } from './data-source-contracts'
import { expandSystemRowTemplates } from './system-rows-template-resolver'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * A component bound to a read model (`dataSource: { readModel, params }`),
 * made concrete for this request: its binding gains the system source that
 * names the read model's own read (`GET /api/read-models/<name>`, its params
 * resolved as query parameters), wherever the component sits on the page.
 *
 * From here on a read-model binding IS a system source of the page, so every
 * pass and every island that draws one draws a read model the same way: the
 * page data plan answers it in process as the reader, an island starts from
 * the page's data block, a row template is cloned once per row of the answer.
 * The binding keeps its `readModel` name beside the system source: it is what
 * says the rows are read-only, whoever the reader is.
 *
 * A param value is one of three things, each resolved to ONE value handed to
 * the read model as a query parameter, which checks it against the param's
 * declared type and binds it (never text spliced into a query):
 *
 *  - a literal, as written;
 *  - `$param.<segment>`, the matched segment of the page's path;
 *  - `$currentUser.<path>`, the reader's own value. A page whose binding needs
 *    one answers a request without a session as a `$currentUser` filter does
 *    (`UNAUTHORIZED`, the page's 401). A reader an assignment scope does not
 *    bind (an unrestricted administrator) leaves the param out, as her filter
 *    is dropped.
 *
 * A value that cannot be resolved to one value (a segment the route did not
 * match, a value the reader does not have, a list) refuses the binding: its
 * element reads nothing, rather than a read with the condition left out.
 *
 * Runs before anything serialises a binding for the browser, as the
 * `$currentUser` filter pass does. Identity-preserving: a page with no
 * read-model binding comes back by reference.
 */

type Resolved = { readonly value?: string } | 'refused' | typeof UNAUTHORIZED

/** The `$currentUser` value of one param: hers, none (a scope that does not bind her), or refused. */
const currentUserValue = async (
  value: ReadModelBindingValue,
  ctx: CurrentUserResolutionContext
): Promise<Resolved> => {
  const resolution = await resolveFilter({ field: 'param', operator: 'eq', value }, ctx)
  if (resolution.kind === 'unauthorized') return UNAUTHORIZED
  if (resolution.kind === 'bypass') return {}
  const { operator, value: resolved } = resolution.filter
  if (operator !== 'eq' || typeof resolved === 'object') return 'refused'
  return { value: String(resolved) }
}

/** One param's value for this request. */
const resolveParam = async (
  value: ReadModelBindingValue,
  routeParams: Readonly<Record<string, string>>,
  ctx: CurrentUserResolutionContext
): Promise<Resolved> => {
  const routed = normalizeRouteParamRef(value)
  if (routed !== undefined) {
    const segment = routeParams[routed.name]
    return segment === undefined || segment === '' ? 'refused' : { value: segment }
  }
  if (classifyCurrentUserValue(value).kind !== 'literal') return currentUserValue(value, ctx)
  return { value: String(value) }
}

/** The binding of a node with its read model's system source, or the page's 401. */
const boundSource = async (
  { binding, type }: { readonly binding: unknown; readonly type: unknown },
  routeParams: Readonly<Record<string, string>>,
  ctx: CurrentUserResolutionContext
): Promise<object | typeof UNAUTHORIZED> => {
  const params = Object.entries(
    (keyOf(binding, 'params') ?? {}) as Readonly<Record<string, ReadModelBindingValue>>
  )
  const resolved = await Promise.all(
    params.map(([, value]) => resolveParam(value, routeParams, ctx))
  )
  if (resolved.includes(UNAUTHORIZED)) return UNAUTHORIZED
  const values = Object.fromEntries(
    params.flatMap(([name], index) => {
      const one = resolved[index]
      return typeof one === 'object' && one.value !== undefined ? [[name, one.value] as const] : []
    })
  )
  const system = readModelSystemSource(keyOf(binding, 'readModel'), {
    params: values,
    value: keyOf(binding, 'value'),
    type,
  })
  const { params: _spent, ...kept } = binding as Readonly<Record<string, unknown>>
  return {
    ...kept,
    system:
      system === undefined || resolved.includes('refused')
        ? { ...system, endpoint: REFUSED_ENDPOINT }
        : system,
  }
}

/** Whether a binding names a read model and is not bound yet. */
const namesReadModel = (binding: unknown): boolean =>
  typeof keyOf(binding, 'readModel') === 'string' && keyOf(binding, 'system') === undefined

type Context = {
  readonly routeParams: Readonly<Record<string, string>>
  readonly currentUser: CurrentUserResolutionContext
}

/** A list of nodes, bound; by reference when none changed. */
async function bindList(nodes: readonly unknown[], ctx: Context): Promise<unknown> {
  const bound = await Promise.all(nodes.map((child) => bindNode(child, ctx)))
  if (bound.includes(UNAUTHORIZED)) return UNAUTHORIZED
  return bound.every((child, index) => child === nodes[index]) ? nodes : bound
}

/** Every `responsive.<breakpoint>`, bound; by reference when none changed. */
async function bindResponsive(responsive: unknown, ctx: Context): Promise<unknown> {
  if (typeof responsive !== 'object' || responsive === null) return responsive
  const variants = Object.entries(responsive)
  const bound = await Promise.all(variants.map(([, variant]) => bindNode(variant, ctx)))
  if (bound.includes(UNAUTHORIZED)) return UNAUTHORIZED
  return bound.every((variant, index) => variant === variants[index]?.[1])
    ? responsive
    : Object.fromEntries(variants.map(([breakpoint], index) => [breakpoint, bound[index]]))
}

/** The node's own binding, bound: its read model's system source, and a grid's page size. */
async function bindOwn(
  fields: Readonly<Record<string, unknown>>,
  ctx: Context
): Promise<Readonly<Record<string, unknown>> | typeof UNAUTHORIZED> {
  const { dataSource: binding, type } = fields
  if (!namesReadModel(binding)) return {}
  const dataSource = await boundSource({ binding, type }, ctx.routeParams, ctx.currentUser)
  if (dataSource === UNAUTHORIZED) return UNAUTHORIZED
  // A grid pages a read model by the page the read model's own read answers.
  const paged = type === 'table' && fields['pagination'] === undefined
  return {
    dataSource,
    ...(paged && { pagination: { pageSize: READ_MODEL_DEFAULT_PAGE_SIZE } }),
  }
}

/**
 * The node's children, its breakpoints' and the node a specimen draws, each as
 * a patch entry; its slots are {@link bindSlots}'.
 */
async function bindNested(
  fields: Readonly<Record<string, unknown>>,
  ctx: Context
): Promise<Readonly<Record<string, unknown>> | typeof UNAUTHORIZED> {
  const [children, responsive, component] = await Promise.all([
    bindNode(fields['children'], ctx),
    bindResponsive(fields['responsive'], ctx),
    bindNode(fields['component'], ctx),
  ])
  const nested = { children, responsive, component }
  if (Object.values(nested).includes(UNAUTHORIZED)) return UNAUTHORIZED
  return Object.fromEntries(Object.entries(nested).filter(([key, value]) => value !== fields[key]))
}

const isUnauthorized = (value: unknown): value is typeof UNAUTHORIZED => value === UNAUTHORIZED

/** Each slot its type declares (a card's `footer`), bound as `children` are. */
const bindSlots = (node: object, ctx: Context) =>
  rewriteSlotListsAsync(
    node,
    (entries) =>
      bindList(entries, ctx) as Promise<readonly ComponentListEntry[] | typeof UNAUTHORIZED>,
    isUnauthorized
  )

async function bindNode(node: unknown, ctx: Context): Promise<unknown> {
  if (Array.isArray(node)) return bindList(node, ctx)
  if (typeof node !== 'object' || node === null || isComponentReferenceNode(node)) return node
  const fields = componentFields(node)
  const [own, nested, slotted] = await Promise.all([
    bindOwn(fields, ctx),
    bindNested(fields, ctx),
    bindSlots(node, ctx),
  ])
  if (own === UNAUTHORIZED || nested === UNAUTHORIZED || slotted === UNAUTHORIZED) {
    return UNAUTHORIZED
  }
  const patch = { ...own, ...nested }
  return Object.keys(patch).length === 0 ? slotted : { ...slotted, ...patch }
}

/** What binding a page's read models needs of the request. */
export interface ReadModelBindingInput {
  readonly app: { readonly auth?: { readonly scopeTables?: readonly string[] } }
  readonly routeParams: Readonly<Record<string, string>>
  readonly session: SessionInfo | undefined
  readonly cookies: Readonly<Record<string, string>> | undefined
  readonly db: Pick<DataSourceDb, 'fetchUserAssignments'>
}

/**
 * `page` with every read-model binding bound for this request, or
 * `UNAUTHORIZED` when one needs the reader and the request has no session.
 */
export async function bindReadModels(
  page: Page,
  input: ReadModelBindingInput
): Promise<Page | typeof UNAUTHORIZED> {
  if (page.components === undefined) return page
  const components = await bindNode(page.components, {
    routeParams: input.routeParams,
    currentUser: {
      session: input.session,
      cookies: input.cookies,
      fetchAssignments: input.db.fetchUserAssignments,
      scopeTables: scopeTablesOf(input.app),
    },
  })
  if (components === UNAUTHORIZED) return UNAUTHORIZED
  return components === page.components
    ? page
    : ({ ...page, components: components as Page['components'] } as Page)
}

/**
 * The page with its read models bound, then every row template over a system
 * source (a read model's included) cloned once per row of its answer
 * (`expandSystemRowTemplates`). `{ unauthorized: true }` is the page's 401.
 */
export async function expandBoundRowTemplates(
  page: Page,
  input: ReadModelBindingInput & Parameters<typeof expandSystemRowTemplates>[1],
  db: Parameters<typeof expandSystemRowTemplates>[2]
): Promise<Page | { readonly unauthorized: true }> {
  const bound = await bindReadModels(page, input)
  return bound === UNAUTHORIZED
    ? { unauthorized: true }
    : expandSystemRowTemplates(bound, input, db)
}
