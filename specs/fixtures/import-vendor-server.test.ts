/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the fake vendor server, on a FIXTURE tree (auth, the three
 * pagination styles, 429 with and without Retry-After, expiring attachments),
 * plus a boot over the real pinned tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  IMPORT_SOURCES_DIR,
  atPath,
  routeSamples,
  type FakeBlock,
  type FakeRoute,
  type Paginate,
} from '../../scripts/drift/check-import-source-contract-drift'
import {
  loadImportContracts,
  paginateSample,
  startImportVendorServer,
  type ImportVendorServer,
} from './import-vendor-server'

const roots: string[] = []
const servers: ImportVendorServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const RECORDS = {
  records: [
    { id: 'rec1', fields: { File: [{ url: 'https://files.example.com/a/report.pdf' }] } },
    { id: 'rec2', fields: {} },
    { id: 'rec3', fields: {} },
  ],
  offset: 'sample-offset',
}

const write = (path: string, body: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}

const fixtureRoot = (
  retryAfterHeader: boolean,
  rateLimit: Record<string, unknown> = { body: { error: 'RATE_LIMIT_REACHED' } }
): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-import-vendor-'))
  roots.push(root)
  const dir = join(root, IMPORT_SOURCES_DIR, 'vendor', '2026-10-19')
  write(join(dir, 'samples', 'records.json'), JSON.stringify(RECORDS))
  write(join(dir, 'samples', 'schema.json'), JSON.stringify({ tables: [] }))
  write(
    join(dir, 'manifest.json'),
    JSON.stringify({
      tool: 'vendor',
      kinds: ['tables'],
      version: '2026-10-19',
      retrieved: '2026-10-19',
      pins: 'p',
      account: 'none',
      repull: 'r',
      pageContract: null,
      sources: [{ url: 'https://example.com' }],
      files: [
        { path: 'samples/records.json', origin: 'derived', bytes: 1, sha256: 'a'.repeat(64) },
      ],
      fake: {
        realBaseUrl: 'https://api.example.com',
        auth: { header: 'Authorization', prefix: 'Bearer ' },
        requiredHeaders: { 'Vendor-Version': '2025-09-03' },
        attachmentUrlPattern: '^https://files\\.example\\.com/',
        rateLimit: { status: 429, retryAfterHeader, ...rateLimit },
        routes: [
          { method: 'GET', path: '/v0/meta/{base}', sample: 'samples/schema.json' },
          {
            method: 'GET',
            path: '/v0/{base}/{table}',
            sample: 'samples/records.json',
            paginate: {
              style: 'token',
              in: 'query',
              itemsKey: 'records',
              sizeParam: 'pageSize',
              cursorParam: 'offset',
              nextKey: 'offset',
              doneValue: 'omit',
            },
          },
        ],
      },
    })
  )
  return root
}

const start = async (options: Parameters<typeof startImportVendorServer>[0]) => {
  const server = await startImportVendorServer(options)
  servers.push(server)
  return server
}

const HEADERS = { authorization: 'Bearer pat-fake', 'vendor-version': '2025-09-03' }

describe('startImportVendorServer', () => {
  test('refuses a request without the credential or the required header', async () => {
    const vendor = await start({ root: fixtureRoot(false) })
    expect((await fetch(`${vendor.url}/vendor/v0/meta/app1`)).status).toBe(401)
    const noVersion = await fetch(`${vendor.url}/vendor/v0/meta/app1`, {
      headers: { authorization: 'Bearer x' },
    })
    expect(noVersion.status).toBe(400)
    expect((await fetch(`${vendor.url}/vendor/nope`, { headers: HEADERS })).status).toBe(404)
  })

  test('pages a token-style list until the cursor is omitted', async () => {
    const vendor = await start({ root: fixtureRoot(false) })
    const first = (await (
      await fetch(`${vendor.url}/vendor/v0/app1/tbl1?pageSize=100`, { headers: HEADERS })
    ).json()) as { records: { id: string }[]; offset?: string }
    expect(first.records.map((r) => r.id)).toEqual(['rec1', 'rec2'])
    const second = (await (
      await fetch(`${vendor.url}/vendor/v0/app1/tbl1?offset=${first.offset}`, { headers: HEADERS })
    ).json()) as { records: { id: string }[]; offset?: string }
    expect(second.records.map((r) => r.id)).toEqual(['rec3'])
    expect(second.offset).toBeUndefined()
  })

  test('answers the vendor 429 for the first N requests, with Retry-After only when documented', async () => {
    const silent = await start({ root: fixtureRoot(false), rateLimit: { firstN: 1 } })
    const limited = await fetch(`${silent.url}/vendor/v0/meta/app1`, { headers: HEADERS })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeNull()
    expect(await limited.json()).toEqual({ error: 'RATE_LIMIT_REACHED' })
    expect((await fetch(`${silent.url}/vendor/v0/meta/app1`, { headers: HEADERS })).status).toBe(
      200
    )

    const polite = await start({
      root: fixtureRoot(true),
      rateLimit: { firstN: 1, retryAfterSeconds: 30 },
    })
    const retry = await fetch(`${polite.url}/vendor/v0/meta/app1`, { headers: HEADERS })
    expect(retry.headers.get('retry-after')).toBe('30')
  })

  test('sends a string 429 body verbatim as text, as a vendor without a JSON 429 does', async () => {
    const vendor = await start({
      root: fixtureRoot(true, {
        body: 'Requests limit for organization exceeded, please try again later.',
        contentType: 'text/html; charset=utf-8',
      }),
      rateLimit: { firstN: 1, retryAfterSeconds: 35 },
    })
    const limited = await fetch(`${vendor.url}/vendor/v0/meta/app1`, { headers: HEADERS })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(limited.headers.get('retry-after')).toBe('35')
    expect(await limited.text()).toBe(
      'Requests limit for organization exceeded, please try again later.'
    )
  })

  test('rewrites attachment URLs onto itself and expires them', async () => {
    const vendor = await start({ root: fixtureRoot(false) })
    const page = (await (
      await fetch(`${vendor.url}/vendor/v0/app1/tbl1`, { headers: HEADERS })
    ).json()) as { records: { fields: { File?: { url: string }[] } }[] }
    const assetUrl = page.records[0]?.fields.File?.[0]?.url ?? ''
    expect(assetUrl).toStartWith(`${vendor.url}/__assets/`)
    expect(assetUrl).toEndWith('/report.pdf')
    const fresh = await fetch(assetUrl)
    expect(fresh.status).toBe(200)
    expect(fresh.headers.get('content-type')).toBe('application/pdf')
    vendor.expireAttachments()
    expect((await fetch(assetUrl)).status).toBe(403)
    expect(vendor.requests().map((r) => r.status)).toEqual([200, 200, 403])
  })

  test('boots over the real pinned tree and walks every pinned route, page by page', async () => {
    const vendor = await start({})
    expect(vendor.env).toEqual({ SOVRIUM_IMPORT_FETCH_BASE_URL: vendor.url })
    const contracts = loadImportContracts(resolve(import.meta.dir, '..', '..'))
    expect(contracts.map((c) => c.tool).toSorted()).toEqual([...vendor.tools])
    for (const { tool, fake, samples } of contracts) {
      for (const route of fake.routes) {
        const label = `${tool} ${route.method} ${route.path}`
        const { paginate } = route
        const expected =
          paginate === undefined
            ? undefined
            : routeSamples(route).flatMap((path) => {
                const list = atPath(samples.get(path), paginate.itemsKey)
                return Array.isArray(list) ? list : []
              })
        const seen = await walkRoute(vendor.url, tool, fake, route)
        expect(`${label} ${seen.statuses.join(',')}`).toBe(
          `${label} ${seen.statuses.map(() => '200').join(',')}`
        )
        if (Array.isArray(expected))
          expect(`${label} ${seen.items}`).toBe(`${label} ${expected.length}`)
      }
    }
  })
})

/** Request a route the way a fetcher would, following its pagination to the end. */
/** The body a Notion query route requires: sorted by creation, optionally windowed. */
const NOTION_SORTS = [{ timestamp: 'created_time', direction: 'ascending' }]

const walkRoute = async (
  base: string,
  tool: string,
  fake: FakeBlock,
  route: FakeRoute
): Promise<{ readonly statuses: readonly number[]; readonly items: number }> => {
  const p = route.paginate
  const windowed = route.behaviour?.kind === 'notion-created-time-window'
  const statuses: number[] = []
  const ids = new Set<string>()
  let items = 0
  let cursor: string | undefined
  let after: string | undefined
  for (let request = 0; request < 40; request++) {
    const url = new URL(`${base}/${tool}${route.path.replaceAll(/\{[^}]+\}/g, 'fixture')}`)
    if ('query' in fake.auth) url.searchParams.set(fake.auth.query, 'fake-token')
    const body: Record<string, unknown> = windowed
      ? {
          sorts: NOTION_SORTS,
          ...(after === undefined
            ? {}
            : { filter: { timestamp: 'created_time', created_time: { on_or_after: after } } }),
        }
      : {}
    if (p !== undefined && cursor !== undefined) {
      if (p.in === 'query') url.searchParams.set(p.cursorParam, cursor)
      else setPath(body, p.cursorParam, cursor)
    }
    const response = await fetch(url, {
      method: route.method,
      headers: {
        ...('query' in fake.auth ? {} : { [fake.auth.header]: `${fake.auth.prefix}fake-token` }),
        ...fake.requiredHeaders,
        'content-type': 'application/json',
      },
      ...(route.method === 'POST' ? { body: JSON.stringify(body) } : {}),
    })
    statuses.push(response.status)
    if (response.status !== 200 || p === undefined) break
    const json: unknown = await response.json()
    const page = atPath(json, p.itemsKey)
    const list = Array.isArray(page) ? page : []
    // A window restarts at the last row's instant, so rows are counted once by id.
    for (const item of list) {
      const id = (item as { id?: unknown }).id
      if (windowed && typeof id === 'string') ids.add(id)
      else items += 1
    }
    cursor = nextCursor(p, json, list, cursor)
    if (cursor === undefined && windowed) {
      const status = atPath(json, 'request_status.type')
      if (status !== 'incomplete') break
      after = String((list.at(-1) as { created_time?: unknown } | undefined)?.created_time)
    } else if (cursor === undefined) break
  }
  return { statuses, items: items + ids.size }
}

const nextCursor = (
  p: Paginate,
  body: unknown,
  page: readonly unknown[],
  cursor: string | undefined
): string | undefined => {
  if (p.style === 'token' && p.itemCursorKey === undefined) {
    const next = p.nextKey === undefined ? undefined : atPath(body, p.nextKey)
    return next === undefined || next === null ? undefined : String(next)
  }
  // The fake serves at most two items a page, so a short page is the last one.
  if (page.length < 2) return undefined
  if (p.style === 'token') return String(atPath(page.at(-1), p.itemCursorKey ?? ''))
  if (p.style === 'offset') return String(Number(cursor ?? 0) + page.length)
  return String(Number(cursor ?? 1) + 1)
}

const setPath = (target: Record<string, unknown>, path: string, value: unknown): void => {
  const keys = path.split('.')
  const last = keys.pop() ?? ''
  const parent = keys.reduce<Record<string, unknown>>((node, key) => {
    node[key] ??= {}
    return node[key] as Record<string, unknown>
  }, target)
  parent[last] = value
}

describe('the real Airtable captures', () => {
  const HEADERS_AT = { authorization: 'Bearer pat-fake' }

  test('serve the Projects table over two pages, with every attachment URL rewritten and fetchable', async () => {
    const vendor = await start({})
    const base = `${vendor.url}/airtable/v0/appFixture/tbl6qet4MAKNvodU2`
    const first = await (await fetch(base, { headers: HEADERS_AT })).text()
    const page = JSON.parse(first) as { records: { id: string }[]; offset: string }
    const second = (await (
      await fetch(`${base}?offset=${page.offset}`, { headers: HEADERS_AT })
    ).json()) as { records: { id: string }[]; offset?: string }
    expect([...page.records, ...second.records].map((r) => r.id)).toEqual([
      'recBfVWoKurSLD28J',
      'recXBObf73LRULNAw',
      'recXp43aOKRr0ElRK',
    ])
    expect(second.offset).toBeUndefined()
    expect(first).not.toContain('airtableusercontent.com')
    const assets = [...first.matchAll(/"(http:\/\/127\.0\.0\.1:\d+\/__assets\/[^"]+)"/g)].map(
      (m) => m[1] ?? ''
    )
    expect(assets.length).toBeGreaterThan(0)
    for (const asset of assets) expect((await fetch(asset)).status).toBe(200)
  })

  test('serve the Clients table and the real form-view metadata', async () => {
    const vendor = await start({})
    const clients = (await (
      await fetch(`${vendor.url}/airtable/v0/appFixture/tblI5um7MIlUpD4k5?pageSize=100`, {
        headers: HEADERS_AT,
      })
    ).json()) as { records: { id: string }[] }
    expect(clients.records.map((r) => r.id)).toEqual(['recSbBA2hnoSpxXeO', 'recUcQkAPCl2212UR'])
    const view = await (
      await fetch(`${vendor.url}/airtable/v0/meta/bases/appFixture/views/viwicLa5eGx6RMrRb`, {
        headers: HEADERS_AT,
      })
    ).json()
    expect(view).toEqual({ id: 'viwicLa5eGx6RMrRb', name: 'sovrium-fixture-intake', type: 'form' })
  })
})

describe('the real Baserow capture', () => {
  test('never hands out a real S3 file URL: every one is rewritten onto the fake', async () => {
    const vendor = await start({})
    const response = await fetch(`${vendor.url}/baserow/api/database/rows/table/1/?size=100`, {
      headers: { authorization: 'Token fake-token' },
    })
    const text = await response.text()
    expect(response.status).toBe(200)
    expect(text).not.toContain('amazonaws.com')
    expect(text).toContain(`${vendor.url}/__assets/`)
  })
})

/** A file a fetcher would download: a URL ending in a file extension, or an attachment object's link. */
const FILE_EXTENSION =
  /\.(?:pdf|png|jpe?g|gif|webp|avif|svg|csv|txt|docx?|xlsx?|pptx?|zip|mp[34]|mov|json)$/i

const externalFileUrls = (value: unknown, fakeOrigin: string, found: string[] = []): string[] => {
  if (Array.isArray(value)) {
    for (const item of value) externalFileUrls(item, fakeOrigin, found)
  } else if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const isAttachment = record['type'] === 'image' || record['type'] === 'file'
    for (const [key, item] of Object.entries(record)) {
      if (typeof item !== 'string') {
        externalFileUrls(item, fakeOrigin, found)
        continue
      }
      if (!/^https?:\/\//.test(item) || item.startsWith(fakeOrigin)) continue
      const path = new URL(item).pathname
      if (FILE_EXTENSION.test(path) || (isAttachment && (key === 'href' || key === 'url'))) {
        found.push(item)
      }
    }
  }
  return found
}

describe('every served sample keeps its files on the fake', () => {
  test('no route of any tool hands out an external file URL', async () => {
    const vendor = await start({ pageSize: 10_000 })
    const contracts = loadImportContracts(resolve(import.meta.dir, '..', '..'))
    const leaks: string[] = []
    for (const { tool, fake } of contracts) {
      for (const route of fake.routes) {
        const url = new URL(
          `${vendor.url}/${tool}${route.path.replaceAll(/\{[^}]+\}/g, 'fixture')}`
        )
        if ('query' in fake.auth) url.searchParams.set(fake.auth.query, 'fake-token')
        const response = await fetch(url, {
          method: route.method,
          headers: {
            ...('query' in fake.auth
              ? {}
              : { [fake.auth.header]: `${fake.auth.prefix}fake-token` }),
            ...fake.requiredHeaders,
            'content-type': 'application/json',
          },
          ...(route.method === 'POST'
            ? { body: JSON.stringify(route.behaviour === undefined ? {} : { sorts: NOTION_SORTS }) }
            : {}),
        })
        expect(`${tool} ${route.path} ${response.status}`).toBe(`${tool} ${route.path} 200`)
        for (const leaked of externalFileUrls(await response.json(), vendor.url)) {
          leaks.push(`${tool} ${route.method} ${route.path}: ${leaked}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })
})

const precedenceRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-import-vendor-'))
  roots.push(dir)
  const at = join(dir, IMPORT_SOURCES_DIR, 'vendor', '2026-10-20')
  write(
    join(at, 'samples', 'page-1.json'),
    JSON.stringify({ records: [{ id: 'p1' }, { id: 'p2' }], offset: 'x' })
  )
  write(join(at, 'samples', 'page-2.json'), JSON.stringify({ records: [{ id: 'p3' }] }))
  write(join(at, 'samples', 'other.json'), JSON.stringify({ records: [{ id: 'o1' }] }))
  write(
    join(at, 'samples', 'unauthorized.json'),
    JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'no' } })
  )
  const paginate = {
    style: 'token',
    in: 'query',
    itemsKey: 'records',
    cursorParam: 'offset',
    nextKey: 'offset',
    doneValue: 'omit',
  }
  write(
    join(at, 'manifest.json'),
    JSON.stringify({
      tool: 'vendor',
      kinds: ['tables'],
      version: '1',
      retrieved: '2026-10-20',
      pins: 'p',
      account: 'none',
      repull: 'r',
      pageContract: null,
      sources: [{ url: 'https://example.com' }],
      files: [{ path: 'samples/page-1.json', origin: 'derived', bytes: 1, sha256: 'a'.repeat(64) }],
      fake: {
        realBaseUrl: 'https://api.example.com',
        auth: { header: 'Authorization', prefix: 'Bearer ' },
        errorSamples: { '401': 'samples/unauthorized.json' },
        routes: [
          { method: 'GET', path: '/v0/{base}/{table}', sample: 'samples/other.json', paginate },
          {
            method: 'GET',
            path: '/v0/{base}/tblProjects',
            sample: 'samples/page-1.json',
            appendSamples: ['samples/page-2.json'],
            paginate,
          },
        ],
      },
    })
  )
  return dir
}
const getVendor = async (base: string, path: string, auth = true) =>
  fetch(`${base}/vendor${path}`, { headers: auth ? { authorization: 'Bearer t' } : {} })

describe('route precedence, joined pages and vendor error bodies', () => {
  test('a literal table id wins over the template, whatever the row order', async () => {
    const vendor = await start({ root: precedenceRoot() })
    const projects = (await (await getVendor(vendor.url, '/v0/app1/tblProjects')).json()) as {
      records: { id: string }[]
    }
    expect(projects.records.map((r) => r.id)).toEqual(['p1', 'p2'])
    const other = (await (await getVendor(vendor.url, '/v0/app1/tblOther')).json()) as {
      records: { id: string }[]
    }
    expect(other.records.map((r) => r.id)).toEqual(['o1'])
  })

  test('appended captures are served as one paginated list', async () => {
    const vendor = await start({ root: precedenceRoot() })
    const first = (await (await getVendor(vendor.url, '/v0/app1/tblProjects')).json()) as {
      offset: string
    }
    const second = (await (
      await getVendor(vendor.url, `/v0/app1/tblProjects?offset=${first.offset}`)
    ).json()) as {
      records: { id: string }[]
      offset?: string
    }
    expect(second.records.map((r) => r.id)).toEqual(['p3'])
    expect(second.offset).toBeUndefined()
  })

  test('a 401 answers the vendor documented body', async () => {
    const vendor = await start({ root: precedenceRoot() })
    const denied = await getVendor(vendor.url, '/v0/app1/tblProjects', false)
    expect(denied.status).toBe(401)
    expect(await denied.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'no' } })
  })
})

describe('paginateSample', () => {
  const sample = { results: [1, 2, 3, 4, 5], count: 0, next: 'x' }

  test('offset style echoes offset, limit and total', () => {
    expect(
      paginateSample({
        sample: { items: [1, 2, 3], pagination: {} },
        paginate: {
          style: 'offset',
          in: 'query',
          itemsKey: 'items',
          cursorParam: 'offset',
          sizeParam: 'limit',
          offsetKey: 'pagination.offset',
          limitKey: 'pagination.limit',
          totalKey: 'pagination.total',
        },
        params: { offset: '2', limit: '100' },
        pageSize: 2,
        nextPageUrl: () => '',
      })
    ).toEqual({ items: [3], pagination: { offset: 2, limit: 2, total: 3 } })
  })

  test('page style writes the next page URL, then null', () => {
    const paginate = {
      style: 'page',
      in: 'query',
      itemsKey: 'results',
      cursorParam: 'page',
      nextKey: 'next',
      doneValue: 'null',
      totalKey: 'count',
    } as const
    const page = (n: string) =>
      paginateSample({
        sample,
        paginate,
        params: { page: n },
        pageSize: 2,
        nextPageUrl: (p) => `u?page=${p}`,
      })
    expect(page('1')).toEqual({ results: [1, 2], count: 5, next: 'u?page=2' })
    expect(page('3')).toEqual({ results: [5], count: 5, next: null })
  })

  test('body-borne token style with a has-more flag', () => {
    const paginate = {
      style: 'token',
      in: 'body',
      itemsKey: 'results',
      cursorParam: 'start_cursor',
      nextKey: 'next_cursor',
      doneValue: 'null',
      hasMoreKey: 'has_more',
    } as const
    const first = paginateSample({
      sample,
      paginate,
      params: {},
      pageSize: 3,
      nextPageUrl: () => '',
    }) as {
      next_cursor: string
      has_more: boolean
    }
    expect(first.has_more).toBe(true)
    const last = paginateSample({
      sample,
      paginate,
      params: { start_cursor: first.next_cursor },
      pageSize: 3,
      nextPageUrl: () => '',
    })
    expect(last).toMatchObject({ results: [4, 5], next_cursor: null, has_more: false })
  })

  test('item-keyed token style continues after the named item', () => {
    const paginate = {
      style: 'token',
      in: 'query',
      itemsKey: 'items',
      cursorParam: 'before',
      itemCursorKey: 'token',
    } as const
    const items = { items: [{ token: 'a' }, { token: 'b' }, { token: 'c' }] }
    const next = (before?: string) =>
      paginateSample({
        sample: items,
        paginate,
        params: before === undefined ? {} : { before },
        pageSize: 2,
        nextPageUrl: () => '',
      })
    expect(next()).toEqual({ items: [{ token: 'a' }, { token: 'b' }] })
    expect(next('b')).toEqual({ items: [{ token: 'c' }] })
  })
})

const AT = { authorization: 'Bearer pat-fake' }
const NOTION = { authorization: 'Bearer secret', 'notion-version': '2025-09-03' }
const SOURCES = {
  projects: '22222222-2222-4222-8222-222222222222',
  archive: '33333333-3333-4333-8333-333333333333',
  clients: '55555555-5555-4555-8555-555555555555',
}
const ROW_1 = '61616161-0000-4000-8000-000000000001'

const notionQuery = async (base: string, source: string, body: Record<string, unknown>) =>
  fetch(`${base}/notion/v1/data_sources/${source}/query`, {
    method: 'POST',
    headers: { ...NOTION, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('interruptAfterPages', () => {
  test('drops the connection after N pages of a route, and a second server resumes from the cursor', async () => {
    const flaky = await start({ interruptAfterPages: { tool: 'airtable', pages: 1 } })
    const projects = '/airtable/v0/appX/tbl6qet4MAKNvodU2'
    const first = (await (await fetch(`${flaky.url}${projects}`, { headers: AT })).json()) as {
      offset: string
    }
    await expect(
      fetch(`${flaky.url}${projects}?offset=${first.offset}`, { headers: AT })
    ).rejects.toThrow()
    // A client may retry a reset GET once on its own; every attempt after the first page is cut.
    const [served, ...cut] = flaky.requests().map((r) => r.status)
    expect(served).toBe(200)
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.every((status) => status === 0)).toBe(true)
    // A route that is not paginated is never cut.
    expect(
      (await fetch(`${flaky.url}/airtable/v0/meta/bases/appX/tables`, { headers: AT })).status
    ).toBe(200)

    const steady = await start({})
    const rest = (await (
      await fetch(`${steady.url}${projects}?offset=${first.offset}`, { headers: AT })
    ).json()) as { records: { id: string }[] }
    expect(rest.records.map((r) => r.id)).toEqual(['recXp43aOKRr0ElRK'])
  })

  test('answers a 503 instead when asked, and only on the named path', async () => {
    const vendor = await start({
      interruptAfterPages: {
        tool: 'airtable',
        path: '/v0/{baseId}/tblI5um7MIlUpD4k5',
        pages: 0,
        mode: 'error',
      },
    })
    expect(
      (await fetch(`${vendor.url}/airtable/v0/appX/tblI5um7MIlUpD4k5`, { headers: AT })).status
    ).toBe(503)
    expect(
      (await fetch(`${vendor.url}/airtable/v0/appX/tbl6qet4MAKNvodU2`, { headers: AT })).status
    ).toBe(200)
  })
})

describe('the Notion fake, keyed by id', () => {
  const sorted = { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] }

  test('serves a distinct schema per data source, with the dual relation back', async () => {
    const vendor = await start({})
    const titles: string[] = []
    for (const id of Object.values(SOURCES)) {
      const schema = (await (
        await fetch(`${vendor.url}/notion/v1/data_sources/${id}`, { headers: NOTION })
      ).json()) as { id: string; title: { plain_text: string }[] }
      expect(schema.id).toBe(id)
      titles.push(schema.title[0]?.plain_text ?? '')
    }
    expect(titles).toEqual(['Projects', 'Archive 2025', 'Clients'])
    const clients = (await (
      await fetch(`${vendor.url}/notion/v1/data_sources/${SOURCES.clients}`, { headers: NOTION })
    ).json()) as {
      properties: { Projects: { relation: { data_source_id: string; type: string } } }
    }
    expect(clients.properties.Projects.relation).toMatchObject({
      data_source_id: SOURCES.projects,
      type: 'dual_property',
    })
  })

  test('the page-property routes answer that property only', async () => {
    const vendor = await start({ pageSize: 100 })
    const read = async (property: string) =>
      (
        await fetch(`${vendor.url}/notion/v1/pages/${ROW_1}/properties/${property}`, {
          headers: NOTION,
        })
      ).json()
    const relation = (await read('proj')) as { results: unknown[]; property_item: { type: string } }
    expect(relation.results).toHaveLength(27)
    expect(relation.property_item.type).toBe('relation')
    expect(await read('roll')).toMatchObject({
      property_item: { type: 'rollup', rollup: { number: 189_000 } },
    })
    expect(await read('calc')).toEqual({
      object: 'property_item',
      id: 'calc',
      type: 'formula',
      formula: { type: 'number', number: 16 },
    })
  })

  test('a query not sorted by created_time is refused, and the capped source windows to the end', async () => {
    const vendor = await start({ pageSize: 100 })
    const refused = await notionQuery(vendor.url, SOURCES.archive, {})
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: 'validation_error' })

    const seen: string[] = []
    let after: string | undefined
    let windows = 0
    for (; windows < 10; windows++) {
      const page = (await (
        await notionQuery(vendor.url, SOURCES.archive, {
          ...sorted,
          ...(after === undefined
            ? {}
            : { filter: { timestamp: 'created_time', created_time: { on_or_after: after } } }),
        })
      ).json()) as {
        results: { id: string; created_time: string }[]
        has_more: boolean
        request_status?: { type: string; incomplete_reason: string }
      }
      expect(page.has_more).toBe(false)
      for (const row of page.results) if (!seen.includes(row.id)) seen.push(row.id)
      if (page.request_status?.type !== 'incomplete') break
      expect(page.request_status.incomplete_reason).toBe('query_result_limit_reached')
      after = page.results.at(-1)?.created_time
    }
    expect(windows).toBe(3)
    expect(seen).toHaveLength(5)
  })
})

describe('the Google Sheets fake', () => {
  test('answers a row block of one sheet through ranges and fields, tables[] included', async () => {
    const vendor = await start({})
    const ask = async (query: string) =>
      (
        await fetch(
          `${vendor.url}/google-sheets/v4/spreadsheets/1SyntheticSpreadsheetId?${query}`,
          {
            headers: AT,
          }
        )
      ).json()
    const fields = encodeURIComponent(
      'sheets(properties(sheetId),data(startRow,rowData(values(formattedValue))))'
    )
    const first = (await ask(
      `ranges=${encodeURIComponent("'Deals'!1:1000")}&fields=${fields}`
    )) as {
      sheets: { properties: { sheetId: number }; data: { rowData: unknown[] }[] }[]
    }
    expect(first.sheets.map((sheet) => sheet.properties)).toEqual([{ sheetId: 2 }])
    expect(first.sheets[0]?.data[0]?.rowData).toHaveLength(4)
    const second = (await ask(
      `ranges=${encodeURIComponent("'Deals'!1001:1500")}&fields=${fields}`
    )) as {
      sheets: { data: { startRow: number; rowData?: unknown[] }[] }[]
    }
    expect(second.sheets[0]?.data[0]).toEqual({ startRow: 1000 })
    const schema = (await ask(
      `fields=${encodeURIComponent('sheets(properties(title),tables)')}`
    )) as {
      sheets: { properties: { title: string }; tables?: { columnProperties: unknown[] }[] }[]
    }
    expect(schema.sheets.map((sheet) => sheet.properties.title)).toEqual([
      'Contacts',
      'Chart',
      'Deals',
    ])
    expect(schema.sheets[2]?.tables?.[0]?.columnProperties).toHaveLength(4)
    const contacts = (await ask(
      `ranges=Contacts!1:1000&fields=${encodeURIComponent('sheets(data(rowData(values(formattedValue))))')}`
    )) as { sheets: { data: { rowData: { values: { formattedValue: string }[] }[] }[] }[] }
    expect(contacts.sheets[0]?.data[0]?.rowData[1]?.values[1]?.formattedValue).toBe('2024-10-15')
    const bad = await fetch(`${vendor.url}/google-sheets/v4/spreadsheets/x?ranges=Nope!1:2`, {
      headers: AT,
    })
    expect(bad.status).toBe(400)
  })
})

const WF = { authorization: 'Bearer wf-token' }
const WF_SITE = '580e63e98c9a982ac9b8b741'

describe('refuse', () => {
  test('answers one route with the forced status and the vendor body, leaving the rest alone', async () => {
    const vendor = await start({
      refuse: [{ tool: 'webflow', path: '/v2/sites/{site_id}/webhooks', status: 403 }],
    })
    const refused = await fetch(`${vendor.url}/webflow/v2/sites/${WF_SITE}/webhooks`, {
      headers: WF,
    })
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ code: 'missing_scopes' })
    expect(
      (await fetch(`${vendor.url}/webflow/v2/sites/${WF_SITE}/forms`, { headers: WF })).status
    ).toBe(200)
  })

  test('a refusal naming no pinned route stops the server from starting', async () => {
    await expect(
      startImportVendorServer({ refuse: [{ tool: 'webflow', path: '/v2/nope', status: 403 }] })
    ).rejects.toThrow('no pinned route')
  })
})

describe('the Webflow fakes, keyed by id', () => {
  test('the CMS site lists two collections, and the references of one name the other', async () => {
    const vendor = await start({ pageSize: 100 })
    const list = (await (
      await fetch(`${vendor.url}/webflow-cms/v2/sites/${WF_SITE}/collections`, { headers: WF })
    ).json()) as { collections: { id: string; displayName: string }[] }
    expect(list.collections.map((c) => c.displayName)).toEqual([
      'Guide Entries',
      'Encyclopedia Entries',
    ])
    const [guide, encyclopedia] = list.collections.map((c) => c.id)
    const schema = (await (
      await fetch(`${vendor.url}/webflow-cms/v2/collections/${guide}`, { headers: WF })
    ).json()) as { fields: { type: string; validations: { collectionId?: string } | null }[] }
    const references = schema.fields.filter(
      (f) => f.type === 'Reference' || f.type === 'MultiReference'
    )
    expect(references.map((f) => f.validations?.collectionId)).toEqual([encyclopedia, encyclopedia])
    const targets = (await (
      await fetch(`${vendor.url}/webflow-cms/v2/collections/${encyclopedia}/items`, { headers: WF })
    ).json()) as { items: { id: string }[] }
    const items = (await (
      await fetch(`${vendor.url}/webflow-cms/v2/collections/${guide}/items`, { headers: WF })
    ).json()) as { items: { fieldData: Record<string, unknown> }[] }
    const named = items.items.flatMap((item) => [
      ...(typeof item.fieldData['related-entry'] === 'string'
        ? [item.fieldData['related-entry']]
        : []),
      ...((item.fieldData['mentioned-in-entries'] as string[] | undefined) ?? []),
    ])
    const ids = new Set(targets.items.map((item) => item.id))
    expect(named.length).toBeGreaterThan(0)
    expect(named.every((id) => ids.has(id))).toBe(true)
  })

  test('each form answers submissions keyed by its own field labels; the member site has a Password field', async () => {
    const vendor = await start({ pageSize: 100 })
    const forms = (await (
      await fetch(`${vendor.url}/webflow/v2/sites/${WF_SITE}/forms`, { headers: WF })
    ).json()) as { forms: { id: string; fields: Record<string, { displayName: string }>[] }[] }
    for (const form of forms.forms) {
      const labels = form.fields
        .map((field) => Object.values(field)[0]?.displayName ?? '')
        .toSorted()
      const subs = (await (
        await fetch(`${vendor.url}/webflow/v2/sites/${WF_SITE}/forms/${form.id}/submissions`, {
          headers: WF,
        })
      ).json()) as { formSubmissions: { formResponse: Record<string, string> }[] }
      expect(subs.formSubmissions).toHaveLength(3)
      for (const sub of subs.formSubmissions)
        expect(Object.keys(sub.formResponse).toSorted()).toEqual(labels)
    }
    const member = (await (
      await fetch(`${vendor.url}/webflow/v2/sites/6a1b2c3d4e5f6a7b8c9d0e1f/forms`, { headers: WF })
    ).json()) as { forms: { displayName: string; fields: Record<string, { type: string }>[] }[] }
    expect(member.forms.map((form) => form.displayName)).toEqual(['Member sign-up'])
    expect(member.forms[0]?.fields.map((field) => Object.values(field)[0]?.type)).toContain(
      'Password'
    )
  })
})

describe('the n8n list', () => {
  test('holds one archived workflow, Legacy invoice sync', async () => {
    const vendor = await start({ pageSize: 100 })
    const list = (await (
      await fetch(`${vendor.url}/n8n/api/v1/workflows`, { headers: { 'x-n8n-api-key': 'k' } })
    ).json()) as { data: { name: string; isArchived?: boolean }[] }
    expect(list.data.filter((workflow) => workflow.isArchived === true).map((w) => w.name)).toEqual(
      ['Legacy invoice sync']
    )
  })
})
