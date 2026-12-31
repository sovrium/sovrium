/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import {
  IMPORT_SOURCES_DIR,
  atPath,
  readImportSourceFolder,
  routeSamples,
  type FakeBlock,
  type FakeRoute,
  type Paginate,
} from '../../scripts/drift/check-import-source-contract-drift'
import {
  notionQueryProblem,
  notionValidationError,
  notionWindow,
  sheetsGrid,
} from './import-vendor-behaviours'
import type { AddressInfo } from 'node:net'

/**
 * A fake vendor server for `sovrium import fetch`, so no E2E test ever calls a
 * real vendor API.
 *
 * It is DATA-DRIVEN: every route it answers is a `fake.routes[]` row of a pinned
 * manifest under `scripts/baselines/import-sources/<tool>/<version>/`, and every
 * body it sends is that row's pinned sample, so the server can never drift from
 * the contract `Import Source Contract Drift` holds. Each tool is served under
 * `/<tool>/…` (`/airtable/v0/meta/bases/app1/tables`), so one server answers
 * every vendor and the fetcher reaches it through ONE override:
 *
 *   SOVRIUM_IMPORT_FETCH_BASE_URL=http://127.0.0.1:<port>
 *
 * makes the fetcher call `${SOVRIUM_IMPORT_FETCH_BASE_URL}/<tool><vendor path>`
 * instead of `<realBaseUrl><vendor path>`. (The fetcher must honour it for a
 * LOOPBACK origin only: the override receives the user's vendor token.)
 *
 * What it reproduces, beyond the bodies:
 *
 *  - **Auth.** A request without the vendor's credential (`fake.auth`: a header
 *    with its prefix, or a query parameter) gets `401`; a missing or different
 *    `fake.requiredHeaders` value (Notion-Version) gets `400`.
 *  - **Pagination.** A route's `paginate` row re-slices the sample's list
 *    (`itemsKey`) into pages of `min(requested size, pageSize)` items (default
 *    page size 2, so a three-item sample always takes two pages), in the
 *    vendor's own style: `token` (an opaque cursor), `offset` or `page`
 *    (1-based), read from the query or the JSON body (a dot-path reaches a
 *    nested body key), written back to `nextKey`
 *    (omitted or `null` when done), `hasMoreKey`, `totalKey`, `offsetKey`,
 *    `limitKey` and `pageCountKey`. With `itemCursorKey` the token is a key of
 *    the last item served (Typeform's `before`). A `page`-style `nextKey` holds the next
 *    page's URL, as Baserow's `next` does.
 *  - **Rate limits.** `rateLimit.firstN` makes the first N matching requests of
 *    each route answer the vendor's documented 429 (`fake.rateLimit.status` and
 *    `body`), with `Retry-After: <retryAfterSeconds>` only when the vendor sends
 *    one (`retryAfterHeader`) — a fetcher must survive both. A string `body` is
 *    sent verbatim as text (`contentType`, default `text/plain`), for a vendor
 *    whose 429 is not JSON.
 *  - **Expiring attachment URLs.** Every string in a response matching the
 *    tool's `attachmentUrlPattern` is rewritten to an asset URL on this server
 *    that expires `attachmentTtlMs` after the response was sent (Airtable's are
 *    2 h, Notion's 1 h). Fetched in time it serves deterministic bytes; after
 *    expiry, or after `expireAttachments()`, it answers `403` — so a fetcher that
 *    defers downloads fails the way it would in production.
 *
 *  - **Forced refusals.** `refuse` answers one route with a fixed status (a 403
 *    for a missing scope), with the vendor's pinned error body when there is one.
 *  - **Interruptions.** `interruptAfterPages` cuts a paginated route after N
 *    pages served (dropped connection, or a 503), so a fetch that stops halfway
 *    can be resumed against a second server from the cursors it saved.
 *  - **Request-dependent answers.** A route's `behaviour` reproduces what a
 *    vendor reads from the request (`import-vendor-behaviours.ts`): Google's
 *    `ranges` and `fields` on `spreadsheets.get`, and Notion's
 *    `created_time`-sorted, windowed and 10,000-row-capped data-source query.
 *
 * Every request is RECORDED (tool, method, path, query, body, headers, status),
 * so a spec asserts what crossed the wire. Unknown routes answer `404` with the
 * reason, never a silent empty list.
 *
 * Runs on `127.0.0.1` with an ephemeral port. A standalone mode serves the real
 * tree for manual runs and prints the env line: `bun specs/fixtures/import-vendor-server.ts`.
 *
 * @example
 * ```typescript
 * const vendor = await startImportVendorServer({ rateLimit: { tool: 'airtable', firstN: 1 } })
 * try {
 *   const result = await runCli(['import', 'fetch', 'airtable:appFixture', '--out', dir], {
 *     env: { ...vendor.env, AIRTABLE_TOKEN: 'pat-fake' },
 *   })
 *   expect(vendor.requests().filter((r) => r.status === 429)).toHaveLength(1)
 * } finally {
 *   await vendor.close()
 * }
 * ```
 */

/** The env var the fetcher reads to reach this server instead of the vendors. */
export const IMPORT_FETCH_BASE_URL_ENV = 'SOVRIUM_IMPORT_FETCH_BASE_URL'

export interface ImportVendorServerOptions {
  /** Repository root holding the pinned tree (default: this checkout). */
  readonly root?: string
  /** Largest page served, whatever the client asks (default 2). */
  readonly pageSize?: number
  /** Answer the first `firstN` requests of each matching route with the vendor's 429. */
  readonly rateLimit?: {
    readonly tool?: string
    readonly firstN: number
    readonly retryAfterSeconds?: number
  }
  /** Lifetime of a rewritten attachment URL (default 60 s). */
  readonly attachmentTtlMs?: number
  /**
   * Cut a paginated route after it has served `pages` pages: every later request
   * to that route has its connection dropped (`mode: 'drop'`, the default) or
   * answers a 503 (`mode: 'error'`). Counted per route, restricted to `tool` and
   * to one path template (`path`, as the manifest writes it) when given. A
   * second server started without it serves the rest, so a fetch can resume.
   */
  /**
   * Answer every request to one route with a forced status, the vendor's own
   * body for it when the manifest pins one (`fake.errorSamples`), for instance
   * `{ tool: 'webflow', path: '/v2/sites/{site_id}/webhooks', status: 403 }`, the
   * answer a token without the needed scope gets. `path` is the manifest's
   * template; a pair naming no pinned route throws when the server starts.
   */
  readonly refuse?: readonly {
    readonly tool: string
    readonly path: string
    readonly status: number
  }[]
  readonly interruptAfterPages?: {
    readonly tool?: string
    readonly path?: string
    readonly pages: number
    readonly mode?: 'drop' | 'error'
  }
}

export interface ImportVendorRequest {
  readonly tool: string
  readonly method: string
  readonly path: string
  readonly query: Readonly<Record<string, string>>
  readonly body: unknown
  readonly headers: Readonly<Record<string, string>>
  readonly status: number
}

export interface ImportVendorServer {
  /** `http://127.0.0.1:<port>`, the value of `SOVRIUM_IMPORT_FETCH_BASE_URL`. */
  readonly url: string
  /** `{ SOVRIUM_IMPORT_FETCH_BASE_URL: url }`, to spread into a spawned env. */
  readonly env: Readonly<Record<string, string>>
  /** The tools served (folder names under the pinned tree). */
  readonly tools: readonly string[]
  readonly requests: () => readonly ImportVendorRequest[]
  /** Make every attachment URL issued so far answer 403. */
  readonly expireAttachments: () => void
  readonly close: () => Promise<void>
}

interface ToolContract {
  readonly tool: string
  readonly dir: string
  readonly fake: FakeBlock
  readonly samples: ReadonlyMap<string, unknown>
}

const DEFAULT_PAGE_SIZE = 2

/** Load every pinned folder that declares a `fake` block. The newest version wins. */
export const loadImportContracts = (root: string): readonly ToolContract[] => {
  const base = join(root, IMPORT_SOURCES_DIR)
  if (!existsSync(base)) throw new Error(`import-vendor-server: ${base} is missing`)
  return readdirSync(base)
    .filter((tool) => statSync(join(base, tool)).isDirectory())
    .flatMap((tool) => {
      const versions = readdirSync(join(base, tool))
        .filter((v) => statSync(join(base, tool, v)).isDirectory())
        .toSorted()
      const latest = versions.at(-1)
      if (latest === undefined) return []
      const dir = join(base, tool, latest)
      const folder = readImportSourceFolder(dir, `${tool}/${latest}`)
      if (folder.manifest === undefined) {
        throw new Error(`import-vendor-server: ${tool}/${latest}: ${folder.manifestError ?? '?'}`)
      }
      const fake = folder.manifest.fake
      if (fake === undefined) return []
      const paths = [
        ...fake.routes.flatMap((route) => routeSamples(route)),
        ...Object.values(fake.errorSamples ?? {}),
      ]
      const samples = new Map(
        paths.map((path) => [path, JSON.parse(readFileSync(join(dir, path), 'utf8'))] as const)
      )
      return [{ tool, dir, fake, samples }]
    })
}

const routeRegex = (template: string): RegExp =>
  new RegExp(
    `^${template
      .replace(/\/$/, '')
      .split(/(\{[^}]+\})/)
      .map((part) =>
        /^\{[^}]+\}$/.test(part) ? '[^/]+' : part.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
      )
      .join('')}/?$`
  )

/** How many `{param}` segments a template has: fewer is more specific. */
const paramCount = (template: string): number => (template.match(/\{[^}]+\}/g) ?? []).length

/**
 * The route a request reaches. When several templates match, the one with the
 * fewest `{param}` segments wins, so a literal table id
 * (`/v0/{baseId}/tbl6qet4MAKNvodU2`) takes precedence over `/v0/{baseId}/{table}`;
 * a tie goes to the earlier row.
 */
export const matchRoute = (
  routes: readonly FakeRoute[],
  method: string,
  path: string
): FakeRoute | undefined =>
  routes
    .filter((route) => route.method === method && routeRegex(route.path).test(path))
    .reduce<FakeRoute | undefined>(
      (best, route) =>
        best === undefined || paramCount(route.path) < paramCount(best.path) ? route : best,
      undefined
    )

/** A route's sample, with every appended sample's list joined onto the first one's. */
const joinSamples = (contract: ToolContract, route: FakeRoute): unknown => {
  const first = contract.samples.get(route.sample)
  const { appendSamples, paginate } = route
  if (appendSamples === undefined || paginate === undefined) return first
  const joined = structuredClone(first)
  const items = [route.sample, ...appendSamples].flatMap((path) => {
    const list = atPath(contract.samples.get(path), paginate.itemsKey)
    return Array.isArray(list) ? list : []
  })
  setAtPath(joined, paginate.itemsKey, items)
  return joined
}

/** Shape a route's sample for its behaviour, or the vendor's 400 for a request it refuses. */
const shapeForBehaviour = (
  route: FakeRoute,
  sample: unknown,
  body: unknown,
  target: URL
): { readonly sample: unknown; readonly capped: boolean } | { readonly refused: unknown } => {
  const behaviour = route.behaviour
  if (behaviour === undefined) return { sample, capped: false }
  if (behaviour.kind === 'google-sheets-grid') {
    try {
      const fields = target.searchParams.get('fields') ?? undefined
      return {
        sample: sheetsGrid(sample, target.searchParams.getAll('ranges'), fields),
        capped: false,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { refused: { error: { code: 400, message, status: 'INVALID_ARGUMENT' } } }
    }
  }
  const problem = notionQueryProblem(body)
  if (problem !== undefined) return { refused: notionValidationError(problem) }
  const itemsKey = route.paginate?.itemsKey ?? 'results'
  const rows = atPath(sample, itemsKey)
  const window = notionWindow(Array.isArray(rows) ? rows : [], body, behaviour.limit)
  const shaped = structuredClone(sample)
  setAtPath(shaped, itemsKey, window.rows)
  return { sample: shaped, capped: window.capped }
}

/** On the last page of a capped window, say so the way Notion does. */
const capWindow = (page: unknown, paginate: Paginate | undefined): unknown => {
  const more = paginate?.hasMoreKey === undefined ? false : atPath(page, paginate.hasMoreKey)
  if (more === true) return page
  const out = structuredClone(page)
  setAtPath(out, 'request_status', {
    type: 'incomplete',
    incomplete_reason: 'query_result_limit_reached',
  })
  return out
}

const errorBody = (contract: ToolContract, status: string): unknown => {
  const path = contract.fake.errorSamples?.[status]
  return path === undefined ? undefined : contract.samples.get(path)
}

const setAtPath = (target: unknown, path: string, value: unknown): void => {
  const keys = path.split('.')
  const last = keys.pop()
  if (last === undefined) return
  const parent = keys.reduce<Record<string, unknown>>(
    (node, key) => {
      const next = node[key]
      if (next === null || typeof next !== 'object') node[key] = {}
      return node[key] as Record<string, unknown>
    },
    target as Record<string, unknown>
  )
  if (value === undefined) {
    delete parent[last]
  } else {
    parent[last] = value
  }
}

const encodeToken = (offset: number): string =>
  Buffer.from(`fake-cursor:${offset}`).toString('base64url')

const decodeToken = (token: string | undefined): number => {
  if (token === undefined || token === '') return 0
  const match = /^fake-cursor:(\d+)$/.exec(Buffer.from(token, 'base64url').toString('utf8'))
  if (match === null) throw new Error(`unknown cursor ${token}`)
  return Number(match[1])
}

/** A request parameter: a flat key first (`pg[offset]`), else a dot-path into a JSON body. */
const param = (params: Readonly<Record<string, unknown>>, key: string): unknown =>
  key in params ? params[key] : atPath(params, key)

/** Offset just past the item whose `key` equals the cursor (0 without a cursor). */
const afterItem = (items: readonly unknown[], key: string, cursor: string | undefined): number => {
  if (cursor === undefined || cursor === '') return 0
  const index = items.findIndex((item) => String(atPath(item, key)) === cursor)
  if (index === -1) throw new Error(`unknown cursor ${cursor}`)
  return index + 1
}

/** Re-slice one sample into the page a request asks for. Pure; exported for the unit test. */
export const paginateSample = (input: {
  readonly sample: unknown
  readonly paginate: Paginate
  readonly params: Readonly<Record<string, unknown>>
  readonly pageSize: number
  readonly nextPageUrl: (page: number) => string
}): unknown => {
  const { paginate: p, params } = input
  const items = atPath(input.sample, p.itemsKey)
  if (!Array.isArray(items)) throw new TypeError(`itemsKey ${p.itemsKey} is not an array`)
  const asked = p.sizeParam === undefined ? undefined : Number(param(params, p.sizeParam))
  const size = Math.max(
    1,
    Math.min(Number.isFinite(asked) && asked ? asked : Infinity, input.pageSize)
  )
  const raw = param(params, p.cursorParam)
  const cursor = raw === undefined || raw === null ? undefined : String(raw)
  const offset =
    p.style === 'token'
      ? p.itemCursorKey === undefined
        ? decodeToken(cursor)
        : afterItem(items, p.itemCursorKey, cursor)
      : p.style === 'offset'
        ? Number(cursor ?? 0)
        : (Number(cursor ?? 1) - 1) * size
  const page = items.slice(offset, offset + size)
  const more = offset + size < items.length
  const body = structuredClone(input.sample)
  setAtPath(body, p.itemsKey, page)
  if (p.nextKey !== undefined) {
    const next =
      p.style === 'token'
        ? encodeToken(offset + size)
        : p.style === 'page'
          ? input.nextPageUrl(Math.floor(offset / size) + 2)
          : offset + size
    setAtPath(body, p.nextKey, more ? next : p.doneValue === 'null' ? null : undefined)
  }
  if (p.hasMoreKey !== undefined) setAtPath(body, p.hasMoreKey, more)
  if (p.totalKey !== undefined) setAtPath(body, p.totalKey, items.length)
  if (p.offsetKey !== undefined) setAtPath(body, p.offsetKey, offset)
  if (p.limitKey !== undefined) setAtPath(body, p.limitKey, size)
  if (p.pageCountKey !== undefined) setAtPath(body, p.pageCountKey, Math.ceil(items.length / size))
  return body
}

const rewriteStrings = (value: unknown, rewrite: (s: string) => string): unknown => {
  if (typeof value === 'string') return rewrite(value)
  if (Array.isArray(value)) return value.map((item) => rewriteStrings(item, rewrite))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewriteStrings(item, rewrite)])
    )
  }
  return value
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  csv: 'text/csv',
  txt: 'text/plain',
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })

const authorised = (fake: FakeBlock, req: IncomingMessage, query: URLSearchParams): boolean => {
  if ('query' in fake.auth) return (query.get(fake.auth.query) ?? '') !== ''
  const value = req.headers[fake.auth.header.toLowerCase()]
  const header = Array.isArray(value) ? value[0] : value
  return (
    header !== undefined &&
    header.startsWith(fake.auth.prefix) &&
    header.length > fake.auth.prefix.length
  )
}

const send = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

export const startImportVendorServer = async (
  options: ImportVendorServerOptions = {}
): Promise<ImportVendorServer> => {
  const root = options.root ?? resolve(import.meta.dir, '..', '..')
  const contracts = new Map(loadImportContracts(root).map((c) => [c.tool, c] as const))
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const ttl = options.attachmentTtlMs ?? 60_000
  const log: ImportVendorRequest[] = []
  const limited = new Map<string, number>()
  const served = new Map<string, number>()
  for (const refusal of options.refuse ?? []) {
    const routes = contracts.get(refusal.tool)?.fake.routes ?? []
    if (!routes.some((route) => route.path === refusal.path)) {
      throw new Error(
        `import-vendor-server: refuse names ${refusal.tool} ${refusal.path}, which no pinned route serves`
      )
    }
    if (!Number.isInteger(refusal.status) || refusal.status < 400 || refusal.status > 599) {
      throw new Error(`import-vendor-server: refuse status ${refusal.status} is not a 4xx or 5xx`)
    }
  }
  // Server state: reset by expireAttachments().
  let expiredBefore = 0
  // Set once the server listens.
  let url = ''

  const serveAsset = (res: ServerResponse, segments: readonly string[]): number => {
    const [, issuedRaw, expiresRaw, hash, name] = segments
    const issued = Number(issuedRaw)
    if (Date.now() > Number(expiresRaw) || issued <= expiredBefore) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('Request has expired')
      return 403
    }
    const ext = (name ?? '').split('.').pop()?.toLowerCase() ?? ''
    res.writeHead(200, { 'content-type': CONTENT_TYPES[ext] ?? 'application/octet-stream' })
    res.end(`fake attachment ${hash}\n`)
    return 200
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const target = new URL(req.url ?? '/', url)
    const [tool = '', ...rest] = target.pathname.split('/').filter((s) => s !== '')
    // Keep a trailing slash: Baserow's paths end in one, and the route regex accepts both forms.
    const vendorPath = `/${rest.join('/')}${target.pathname.endsWith('/') && rest.length > 0 ? '/' : ''}`
    const text = await readBody(req)
    const body: unknown = text === '' ? undefined : JSON.parse(text)
    const query = Object.fromEntries(target.searchParams)
    const headers = Object.fromEntries(
      Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : (v ?? '')])
    )
    const record = (status: number) =>
      log.push({
        tool,
        method: req.method ?? 'GET',
        path: vendorPath,
        query,
        body,
        headers,
        status,
      })

    if (tool === '__assets')
      return record(serveAsset(res, target.pathname.split('/').filter(Boolean)))

    const contract = contracts.get(tool)
    const route = matchRoute(contract?.fake.routes ?? [], req.method ?? 'GET', vendorPath)
    if (contract === undefined || route === undefined) {
      record(404)
      // A tool's own 404 body when it documents one; the reason travels in a header.
      return send(
        res,
        404,
        (contract === undefined ? undefined : errorBody(contract, '404')) ?? {
          error: 'no pinned route',
          tool,
          method: req.method,
          path: vendorPath,
        },
        { 'x-fake-vendor': `no pinned route for ${req.method ?? 'GET'} ${vendorPath}` }
      )
    }
    if (!authorised(contract.fake, req, target.searchParams)) {
      record(401)
      return send(res, 401, errorBody(contract, '401') ?? { error: 'unauthorized', tool })
    }
    for (const [name, expected] of Object.entries(contract.fake.requiredHeaders ?? {})) {
      if (req.headers[name.toLowerCase()] !== expected) {
        record(400)
        return send(
          res,
          400,
          errorBody(contract, '400') ?? { error: `missing or wrong ${name}`, expected }
        )
      }
    }
    const refusal = options.refuse?.find(
      (entry) => entry.tool === tool && entry.path === route.path
    )
    if (refusal !== undefined) {
      record(refusal.status)
      return send(
        res,
        refusal.status,
        errorBody(contract, String(refusal.status)) ?? {
          error: 'refused by the fake vendor server',
        }
      )
    }
    const key = `${tool} ${route.method} ${route.path}`
    const rate = options.rateLimit
    if (rate !== undefined && (rate.tool === undefined || rate.tool === tool)) {
      const count = limited.get(key) ?? 0
      if (count < rate.firstN) {
        limited.set(key, count + 1)
        record(contract.fake.rateLimit?.status ?? 429)
        const retry = contract.fake.rateLimit?.retryAfterHeader ?? true
        const text = contract.fake.rateLimit?.body
        if (typeof text === 'string') {
          res.writeHead(contract.fake.rateLimit?.status ?? 429, {
            'content-type': contract.fake.rateLimit?.contentType ?? 'text/plain; charset=utf-8',
            ...(retry ? { 'retry-after': String(rate.retryAfterSeconds ?? 1) } : {}),
          })
          return res.end(text)
        }
        return send(
          res,
          contract.fake.rateLimit?.status ?? 429,
          contract.fake.rateLimit?.body ?? {},
          retry ? { 'retry-after': String(rate.retryAfterSeconds ?? 1) } : {}
        )
      }
    }
    const cut = options.interruptAfterPages
    if (
      cut !== undefined &&
      route.paginate !== undefined &&
      (cut.tool === undefined || cut.tool === tool) &&
      (cut.path === undefined || cut.path === route.path)
    ) {
      const pages = served.get(key) ?? 0
      if (pages >= cut.pages) {
        if (cut.mode === 'error') {
          record(503)
          return send(res, 503, { error: 'interrupted by the fake vendor server' })
        }
        record(0)
        return req.socket.destroy()
      }
      served.set(key, pages + 1)
    }
    const shaped = shapeForBehaviour(route, joinSamples(contract, route), body, target)
    if ('refused' in shaped) {
      record(400)
      return send(res, 400, shaped.refused)
    }
    const { sample, capped } = shaped
    const params: Record<string, unknown> =
      route.paginate?.in === 'body' ? ((body ?? {}) as Record<string, unknown>) : query
    const paged =
      route.paginate === undefined
        ? sample
        : paginateSample({
            sample,
            paginate: route.paginate,
            params,
            pageSize,
            nextPageUrl: (page) => {
              const next = new URL(target)
              next.searchParams.set(route.paginate?.cursorParam ?? 'page', String(page))
              return next.toString()
            },
          })
    const payload = capped ? capWindow(paged, route.paginate) : paged
    const pattern =
      contract.fake.attachmentUrlPattern === undefined
        ? undefined
        : new RegExp(contract.fake.attachmentUrlPattern)
    const issued = Date.now()
    const out =
      pattern === undefined
        ? payload
        : rewriteStrings(payload, (s) => {
            if (!pattern.test(s)) return s
            const hash = createHash('sha256').update(s).digest('hex').slice(0, 16)
            const name = new URL(s).pathname.split('/').pop() || 'file'
            return `${url}/__assets/${issued}/${issued + ttl}/${hash}/${name}`
          })
    record(200)
    return send(res, 200, out)
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      send(res, 500, { error: error instanceof Error ? error.message : String(error) })
    })
  })
  const port = await new Promise<number>((resolvePort) => {
    server.listen(0, '127.0.0.1', () => resolvePort((server.address() as AddressInfo).port))
  })
  url = `http://127.0.0.1:${port}`
  return {
    url,
    env: { [IMPORT_FETCH_BASE_URL_ENV]: url },
    tools: [...contracts.keys()].toSorted(),
    requests: () => [...log],
    expireAttachments: () => {
      expiredBefore = Date.now()
    },
    close: () =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections()
        server.close(() => resolveClose())
      }),
  }
}

if (import.meta.main) {
  const vendor = await startImportVendorServer()
  process.stdout.write(
    `${IMPORT_FETCH_BASE_URL_ENV}=${vendor.url}\nserving: ${vendor.tools.join(', ')}\n`
  )
}
