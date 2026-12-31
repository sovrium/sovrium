/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { Schema } from 'effect'
import {
  ImportSnapshotManifestSchema,
  type ImportSnapshotManifest,
} from '@/domain/models/import/snapshot-manifest'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { startRetoolDatabaseFixture } from '@/specs/fixtures/retool-database'

/**
 * E2E Tests for `sovrium import fetch`
 *
 * Source: docs/user-stories/as-developer/cli/import/fetch.md
 *
 * The one network step of the migration importer: read a tool's API
 * read-only, with a token taken from the environment, and write a snapshot
 * folder — `snapshot.json`, `raw/`, `assets/` — that the offline conversion
 * reads and nothing else.
 *
 * NO REAL VENDOR API. Every spec talks to the fake vendor server, which serves
 * the contracts pinned under `scripts/baselines/import-sources/<tool>/` and
 * logs every request it receives. The CLI reaches it through one environment
 * variable the fetchers honour instead of the vendors' hosts.
 *
 * Decision: ADR-022 amendment A14, bounds 9, 10, 11 and 14.
 */

/** One request the fake server logged. */
interface VendorRequest {
  readonly tool: string
  readonly method: string
  readonly path: string
  readonly query: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string>>
  readonly status: number
}

/** The shape `startImportVendorServer()` resolves to. */
interface FakeVendor {
  readonly url: string
  readonly env: Readonly<Record<string, string>>
  readonly requests: () => readonly VendorRequest[]
  readonly close: () => Promise<void>
}

/**
 * The server's options. `interruptAfterPages` is the one this file
 * needs — cut the connection once a paginated route has
 * served that many pages — so the resume spec has a deterministic interruption.
 */
interface FakeVendorOptions {
  readonly pageSize?: number
  readonly rateLimit?: {
    readonly tool?: string
    readonly firstN: number
    readonly retryAfterSeconds?: number
  }
  readonly interruptAfterPages?: { readonly tool: string; readonly pages: number }
}

const startFakeVendor = async (options: FakeVendorOptions = {}): Promise<FakeVendor> => {
  return startImportVendorServer(options)
}

/** The pinned base the fake server answers for any base id. */
const AIRTABLE_BASE = 'appX9kQ2vLmN7'

/** The Projects table of the pinned base: the table the interrupted fetch stops in. */
const AIRTABLE_PROJECTS_TABLE = 'tbl6qet4MAKNvodU2'

/** A token with the prefix of an Airtable personal access token, unique enough to grep for. */
const AIRTABLE_TOKEN = 'patEXAMPLE.not-a-real-token'

/** The default variable each scheme reads, which every refusal must name. */
const ACCEPTED_SCHEMES = [
  'airtable:',
  'notion:',
  'sheets:',
  'baserow:',
  'retool-db:',
  'n8n:',
  'make:',
  'typeform:',
  'zite:',
]

/**
 * The only POST requests a fetch may send: a vendor query whose API answers
 * reads on POST, matched as `<tool> <vendor path>`. Any other POST, and every
 * PUT, PATCH and DELETE, is a write.
 */
const READ_ONLY_POSTS: readonly RegExp[] = [
  /^notion \/v1\/data_sources\/[^/]+\/query$/,
  /^notion \/v1\/databases\/[^/]+\/query$/,
  /^airtable \/v0\/[^/]+\/[^/]+\/listRecords$/,
  // Zite lists records with a POST whose body carries offset and limit
  // (scripts/baselines/import-sources/zite/2026-10-20/facts.md, rows a6 and b1).
  /^zite \/api\/v1\/bases\/[^/]+\/tables\/[^/]+\/records\/list$/,
]

/** True when a recorded request can only read: a GET, or a pinned read-only POST query. */
const isRead = (request: VendorRequest): boolean =>
  request.method === 'GET' ||
  (request.method === 'POST' &&
    READ_ONLY_POSTS.some((pattern) => pattern.exec(`${request.tool} ${request.path}`) !== null))

const decodeManifest = Schema.decodeUnknownSync(ImportSnapshotManifestSchema)

/** A fresh project directory per spec, with a config so the fetch has a project root. */
async function project(): Promise<{ readonly dir: string; readonly cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-fetch-'))
  await writeFile(join(dir, 'app.yaml'), 'name: northwind-ops\n', 'utf-8')
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

async function fetchSource(
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string> }
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  return captureCliCommand('import', ['fetch', ...args], options)
}

async function readManifest(snapshot: string): Promise<ImportSnapshotManifest> {
  return decodeManifest(JSON.parse(await readFile(join(snapshot, 'snapshot.json'), 'utf-8')))
}

/** Every file under a directory, relative, sorted. */
async function listTree(dir: string): Promise<readonly string[]> {
  return (await readdir(dir, { recursive: true })).map(String).toSorted()
}

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** The text of every file in a folder, concatenated — to grep a whole snapshot for a secret. */
async function allText(dir: string): Promise<string> {
  const files = await listTree(dir)
  const contents = await Promise.all(
    files.map(async (file) => {
      const full = join(dir, file)
      return (await stat(full)).isFile() ? readFile(full, 'utf-8') : ''
    })
  )
  return contents.join('\n')
}

/**
 * A name that spells nothing private and that the engine's resolver answers
 * with 127.0.0.1 through the test hint (`SOVRIUM_TEST_RESOLVE_HOST`), as an
 * internal file server's name resolves to its intranet address. The hint is
 * honoured only while the deployment's address is loopback, so the fetch runs
 * with a loopback bind host and no `BASE_URL`.
 */
const PRIVATE_HOP_HOST = 'billing-sidecar.test'

/**
 * A one-base Airtable stand-in whose only attachment link 302s to
 * `http://billing-sidecar.test/…`, and which is also the fetch's HTTP proxy.
 *
 * The fetch reaches the stand-in through the loopback override, directly. Every
 * NAME leaves through the proxy, which answers the private hop itself and
 * COUNTS it, so a hop the guard wrongly follows is delivered and counted
 * instead of failing at the machine's resolver: the counter is the oracle.
 * `relaxed` sets the opt-out with everything else unchanged — the control.
 */
/** Answer `body` as JSON. */
const json = (res: ServerResponse, body: unknown): void => {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function startPrivateHopVendor(): Promise<{
  readonly env: (options?: { readonly relaxed?: boolean }) => Record<string, string>
  readonly privateHopHits: () => number
  readonly close: () => Promise<void>
}> {
  const hits: string[] = []
  const state = { origin: '' }
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '', 'http://127.0.0.1')
    if (url?.hostname === PRIVATE_HOP_HOST) {
      hits.push(url.pathname)
      res.writeHead(200, { 'Content-Type': 'application/pdf' })
      res.end('%PDF-1.7 Northwind master services agreement, signed\n')
      return
    }
    const path = url?.pathname ?? ''
    if (path === `/airtable/v0/meta/bases/${AIRTABLE_BASE}/tables`) {
      json(res, {
        tables: [
          {
            id: 'tblContracts',
            name: 'Contracts',
            primaryFieldId: 'fldCustomer',
            fields: [
              { id: 'fldCustomer', name: 'Customer', type: 'singleLineText' },
              { id: 'fldSignedScan', name: 'Signed scan', type: 'multipleAttachments' },
            ],
            views: [{ id: 'viwAllContracts', name: 'All contracts', type: 'grid' }],
          },
        ],
      })
      return
    }
    if (path === `/airtable/v0/${AIRTABLE_BASE}/tblContracts`) {
      json(res, {
        records: [
          {
            id: 'recNorthwindMsa',
            createdTime: '2026-09-14T08:30:00.000Z',
            fields: {
              fldCustomer: 'Northwind Traders',
              fldSignedScan: [
                {
                  id: 'attNorthwindMsa',
                  url: `${state.origin}/files/northwind-msa.pdf`,
                  filename: 'northwind-msa.pdf',
                },
              ],
            },
          },
        ],
      })
      return
    }
    if (path === '/files/northwind-msa.pdf') {
      res.writeHead(302, { Location: `http://${PRIVATE_HOP_HOST}/exports/northwind-msa.pdf` })
      res.end()
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  state.origin = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  const direct = 'localhost,127.0.0.1,::1'
  return {
    env: (options = {}) => ({
      SOVRIUM_IMPORT_FETCH_BASE_URL: state.origin,
      AIRTABLE_TOKEN,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: options.relaxed === true ? '1' : '',
      SOVRIUM_TEST_RESOLVE_HOST: `${PRIVATE_HOP_HOST}=127.0.0.1`,
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      BASE_URL: '',
      HTTP_PROXY: state.origin,
      http_proxy: state.origin,
      HTTPS_PROXY: state.origin,
      https_proxy: state.origin,
      NO_PROXY: direct,
      no_proxy: direct,
    }),
    privateHopHits: () => hits.length,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

test.describe('US-CLI-IMPORT-FETCH: sovrium import fetch', () => {
  test(
    'CLI-IMPORT-FETCH-001: Fetching an Airtable base writes a snapshot with its manifest, raw pages and downloaded attachments',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the fake vendor server serving the pinned Airtable base, two records per page
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor({ pageSize: 2 })
      try {
        const out = join(dir, 'crm-snapshot')

        // WHEN: the base is fetched
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: { ...vendor.env, AIRTABLE_TOKEN },
        })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: snapshot.json decodes and describes an Airtable API fetch of that base
        const manifest = await readManifest(out)
        expect(manifest).toMatchObject({ tool: 'airtable', exportKind: 'api', apiVersion: 'v0' })
        expect(manifest.source.ids).toContain(AIRTABLE_BASE)
        expect(manifest.domains).toEqual(['tables', 'data', 'forms'])

        // AND: every file it lists exists, with the hash it records
        const files = await listTree(out)
        for (const file of manifest.files) {
          expect(files).toContain(file.path)
          const bytes = await readFile(join(out, file.path))
          expect(new Bun.CryptoHasher('sha256').update(bytes).digest('hex')).toBe(file.sha256)
        }
        expect(manifest.files.some((file) => file.path.startsWith('raw/'))).toBe(true)

        // AND: the attachments were downloaded during the fetch, named by their hash
        const assets = manifest.files.filter((file) => file.path.startsWith('assets/'))
        expect(assets).toHaveLength(manifest.attachments.downloaded)
        expect(assets.length).toBeGreaterThan(0)
        for (const asset of assets) expect(asset.path).toContain(asset.sha256)

        // AND: every paginated resource reached its last page
        expect(manifest.cursors.every((cursor) => cursor.complete)).toBe(true)
        expect(manifest.cursors.some((cursor) => cursor.pages > 1)).toBe(true)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-002: The token is read from the environment and never written to the snapshot or the output',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the token in a variable named with --token-env
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const out = join(dir, 'snapshot')

        // WHEN: the base is fetched with that variable
        const result = await fetchSource(
          [`airtable:${AIRTABLE_BASE}`, '--out', out, '--token-env', 'CRM_MIGRATION_TOKEN'],
          { cwd: dir, env: { ...vendor.env, CRM_MIGRATION_TOKEN: AIRTABLE_TOKEN } }
        )
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the vendor received it as a bearer token on every request
        const requests = vendor.requests().filter((request) => request.tool === 'airtable')
        expect(requests.length).toBeGreaterThan(0)
        for (const request of requests)
          expect(request.headers.authorization).toBe(`Bearer ${AIRTABLE_TOKEN}`)

        // AND: the token appears in no file of the snapshot, nor in the output
        expect(await allText(out)).not.toContain(AIRTABLE_TOKEN)
        expect(result.stdout).not.toContain(AIRTABLE_TOKEN)
        expect(result.stderr).not.toContain(AIRTABLE_TOKEN)

        // AND (positive control): the snapshot is not empty, so the absence above is meaningful
        expect((await readManifest(out)).files.length).toBeGreaterThan(0)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-003: A missing token variable is refused naming the variable, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: no Airtable token in the environment
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const out = join(dir, 'snapshot')
        const before = await listTree(dir)

        // WHEN: the base is fetched
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: { ...vendor.env, AIRTABLE_TOKEN: '' },
        })

        // THEN: it is refused, naming the variable and --token-env
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('AIRTABLE_TOKEN')
        expect(result.stderr).toContain('--token-env')

        // AND: no request reached the vendor, and nothing was written
        expect(vendor.requests()).toEqual([])
        expect(await listTree(dir)).toEqual(before)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-004: A token passed as a command-line flag is refused, naming the environment variable to use',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project, and a token typed on the command line
      const { dir, cleanup } = await project()
      try {
        // WHEN: the fetch is given --token <value>
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--token', AIRTABLE_TOKEN], {
          cwd: dir,
          env: {},
        })

        // THEN: it is refused, naming the environment variable and --token-env
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('AIRTABLE_TOKEN')
        expect(result.stderr).toContain('--token-env')

        // AND: the refusal never echoes the token it was handed
        expect(result.stderr).not.toContain(AIRTABLE_TOKEN)
        expect(result.stdout).not.toContain(AIRTABLE_TOKEN)

        // AND (positive control): the verb exists and documents --token-env
        const help = await captureCliCommand('import', ['--help'], { cwd: dir })
        expect(help.exitCode).toBe(0)
        expect(help.stdout).toContain('--token-env')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-005: Without an out folder the snapshot lands under .sovrium-imports, which the fetch adds to .gitignore',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with a .gitignore of its own
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        await writeFile(join(dir, '.gitignore'), 'node_modules/\n.sovrium/\n', 'utf-8')

        // WHEN: the base is fetched with no --out
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`], {
          cwd: dir,
          env: { ...vendor.env, AIRTABLE_TOKEN },
        })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: one snapshot folder exists under .sovrium-imports/, named for the tool
        const folders = await readdir(join(dir, '.sovrium-imports'))
        expect(folders).toHaveLength(1)
        expect(folders[0]).toMatch(/^airtable-\d{4}-\d{2}-\d{2}T\d{6}Z$/)
        expect(await exists(join(dir, '.sovrium-imports', folders[0] ?? '', 'snapshot.json'))).toBe(
          true
        )

        // AND: nothing was written inside the instance's data directory
        expect(await exists(join(dir, '.sovrium'))).toBe(false)

        // AND: .gitignore keeps its lines and gains .sovrium-imports/
        const gitignore = (await readFile(join(dir, '.gitignore'), 'utf-8')).split('\n')
        expect(gitignore).toEqual(
          expect.arrayContaining(['node_modules/', '.sovrium/', '.sovrium-imports/'])
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-006: An out folder inside the instance data directory is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an instance data directory, the default .sovrium/
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        await mkdir(join(dir, '.sovrium'), { recursive: true })

        // WHEN: the fetch is pointed inside it
        const result = await fetchSource(
          [`airtable:${AIRTABLE_BASE}`, '--out', join(dir, '.sovrium', 'imports', 'crm')],
          { cwd: dir, env: { ...vendor.env, AIRTABLE_TOKEN } }
        )

        // THEN: it is refused before any request, naming the data directory
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('.sovrium')
        expect(vendor.requests()).toEqual([])
        expect(await readdir(join(dir, '.sovrium'))).toEqual([])

        // AND (positive control): a sibling folder is accepted
        const sibling = await fetchSource(
          [`airtable:${AIRTABLE_BASE}`, '--out', join(dir, 'crm-snapshot')],
          { cwd: dir, env: { ...vendor.env, AIRTABLE_TOKEN } }
        )
        expect(sibling.exitCode, sibling.stderr).toBe(0)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-007: An interrupted fetch resumes from the cursors its manifest recorded',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a fake server that cuts the Airtable records route after its first page
      const { dir, cleanup } = await project()
      const flaky = await startFakeVendor({
        pageSize: 1,
        interruptAfterPages: { tool: 'airtable', pages: 1 },
      })
      const out = join(dir, 'snapshot')
      try {
        // WHEN: the first fetch is interrupted
        const first = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: { ...flaky.env, AIRTABLE_TOKEN },
        })

        // THEN: it fails, leaving a manifest that records where it stopped
        expect(first.exitCode).toBe(1)
        const interrupted = await readManifest(out)
        const open = interrupted.cursors.filter((cursor) => !cursor.complete)
        expect(open.length).toBeGreaterThan(0)
        expect(open[0]?.cursor).toBeDefined()
      } finally {
        await flaky.close()
      }

      const steady = await startFakeVendor({ pageSize: 1 })
      try {
        // WHEN: the same fetch runs again into the same folder
        const second = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: { ...steady.env, AIRTABLE_TOKEN },
        })
        expect(second.exitCode, second.stderr).toBe(0)

        // THEN: the interrupted table's first records page is not requested again — the
        // fetch resumed at its cursor. (Clients, which the first run never reached, starts
        // from its first page, with no offset, as it should.)
        const recordPages = steady
          .requests()
          .filter(
            (request) =>
              request.tool === 'airtable' && request.path.endsWith(`/${AIRTABLE_PROJECTS_TABLE}`)
          )
        expect(recordPages.length).toBeGreaterThan(0)
        expect(recordPages.every((request) => request.query.offset !== undefined)).toBe(true)

        // AND: the manifest is now complete
        expect((await readManifest(out)).cursors.every((cursor) => cursor.complete)).toBe(true)
      } finally {
        await steady.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-008: A rate-limited response is retried after its Retry-After delay',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Notion answering the first request of each route with a 429 and Retry-After: 1
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor({
        rateLimit: { tool: 'notion', firstN: 1, retryAfterSeconds: 1 },
      })
      try {
        // WHEN: a Notion database is fetched
        const started = Date.now()
        const result = await fetchSource(
          ['notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6', '--out', join(dir, 'snapshot')],
          { cwd: dir, env: { ...vendor.env, NOTION_TOKEN: 'ntn_EXAMPLE_not_a_real_token' } }
        )

        // THEN: the fetch succeeds after waiting at least the stated delay
        expect(result.exitCode, result.stderr).toBe(0)
        expect(Date.now() - started).toBeGreaterThanOrEqual(1000)

        // AND: each limited request was retried once, never hammered
        const notion = vendor.requests().filter((request) => request.tool === 'notion')
        const limited = notion.filter((request) => request.status === 429)
        expect(limited.length).toBeGreaterThan(0)
        for (const request of limited) {
          const retries = notion.filter(
            (other) => other.path === request.path && other.method === request.method
          )
          expect(retries.filter((other) => other.status === 200).length).toBeGreaterThanOrEqual(1)
        }
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-009: Skipping attachments fetches no file and records each attachment as skipped',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned Airtable base, whose records carry attachments
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const out = join(dir, 'snapshot')

        // WHEN: it is fetched with --skip-attachments
        const result = await fetchSource(
          [`airtable:${AIRTABLE_BASE}`, '--out', out, '--skip-attachments'],
          { cwd: dir, env: { ...vendor.env, AIRTABLE_TOKEN } }
        )
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: no attachment URL was requested and assets/ holds nothing
        expect(vendor.requests().some((request) => request.path.includes('/assets/'))).toBe(false)
        const manifest = await readManifest(out)
        expect(manifest.files.some((file) => file.path.startsWith('assets/'))).toBe(false)

        // AND: each attachment is counted as skipped
        expect(manifest.attachments.downloaded).toBe(0)
        expect(manifest.attachments.skipped).toBeGreaterThan(0)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-010: Fetching only tables reads the table schemas and no record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned Airtable base
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const out = join(dir, 'snapshot')

        // WHEN: it is fetched with --only tables
        const result = await fetchSource(
          [`airtable:${AIRTABLE_BASE}`, '--out', out, '--only', 'tables'],
          {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN },
          }
        )
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: only the Meta API was read
        const paths = vendor.requests().map((request) => request.path)
        expect(paths.length).toBeGreaterThan(0)
        expect(paths.every((path) => path.includes('/v0/meta/'))).toBe(true)

        // AND: the manifest says so
        const manifest = await readManifest(out)
        expect(manifest.domains).toEqual(['tables'])
        expect(manifest.attachments).toEqual({ downloaded: 0, skipped: 0 })
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-011: A source that is not a fetchable URI is refused, listing the accepted schemes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a CSV export, a vendor API URL and a tool with no read API
      const { dir, cleanup } = await project()
      try {
        await writeFile(
          join(dir, 'contacts.csv'),
          'Name,Email\nInès Moreau,ines@northwind.example\n',
          'utf-8'
        )

        for (const source of [
          'contacts.csv',
          `https://api.airtable.com/v0/${AIRTABLE_BASE}/Projects`,
          'zapier:101',
        ]) {
          // WHEN: it is given to fetch
          const result = await fetchSource([source], { cwd: dir, env: { AIRTABLE_TOKEN } })

          // THEN: it is refused, listing the schemes fetch accepts
          expect(result.exitCode, source).toBe(1)
          for (const scheme of ACCEPTED_SCHEMES) expect(result.stderr).toContain(scheme)
        }

        // AND: the CSV refusal points at the conversion, which reads a file directly
        const csv = await fetchSource(['contacts.csv'], { cwd: dir, env: {} })
        expect(csv.stderr).toContain('sovrium import contacts.csv')
        expect(await exists(join(dir, '.sovrium-imports'))).toBe(false)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-012: A Retool Database source reads its connection URL from the environment and records only the variable name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Postgres seeded with the pinned Retool Database rows.
      const retool = await startRetoolDatabaseFixture()
      const fixtureUrl = process.env.SOVRIUM_IMPORT_RETOOL_DB_URL ?? ''
      expect(fixtureUrl).toMatch(/^postgres(ql)?:\/\//)
      const { dir, cleanup } = await project()
      try {
        // WHEN: a connection URL is typed into the source URI
        const literal = await fetchSource([`retool-db:${fixtureUrl}`], { cwd: dir, env: {} })

        // THEN: it is refused, pointing at the environment, and the URL is not echoed
        expect(literal.exitCode).toBe(1)
        expect(literal.stderr).toContain('RETOOL_DB_URL')
        expect(literal.stderr).not.toContain(fixtureUrl)

        // WHEN: the URL is read from RETOOL_DB_URL
        const out = join(dir, 'snapshot')
        const result = await fetchSource(['retool-db:$env.RETOOL_DB_URL', '--out', out], {
          cwd: dir,
          env: { RETOOL_DB_URL: fixtureUrl },
        })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the manifest records the variable, never the URL
        const manifest = await readManifest(out)
        expect(manifest).toMatchObject({ tool: 'retool-database', exportKind: 'postgres' })
        expect(manifest.source.uri).toBe('retool-db:$env.RETOOL_DB_URL')
        expect(await allText(out)).not.toContain(fixtureUrl)
      } finally {
        await cleanup()
        await retool.close()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-013: Every request a fetch sends is a read, a GET or a read-only query, and never a write',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the fake vendor server, recording every request, and a token that could write
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor({ pageSize: 2 })
      try {
        const out = join(dir, 'crm-snapshot')

        // WHEN: an Airtable base is fetched in full, attachments included
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: { ...vendor.env, AIRTABLE_TOKEN },
        })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: requests were sent, and every one of them was a read
        const requests = vendor.requests()
        expect(requests.length).toBeGreaterThan(0)
        expect(requests.filter((request) => !isRead(request))).toEqual([])
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-014: Fetching a Zite database snapshots its tables and records with ZITE_TOKEN, reading only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the fake vendor server serving the pinned Zite database API, and a Zite key in ZITE_TOKEN
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor({ pageSize: 2 })
      try {
        const out = join(dir, 'zite-snapshot')
        const token = 'zite_spec_key_7d3f0b9a2c41e8'

        // WHEN: the database is fetched
        const result = await fetchSource(['zite:db_northwind_ops', '--out', out], {
          cwd: dir,
          env: { ...vendor.env, ZITE_TOKEN: token },
        })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the snapshot describes a Zite API fetch of tables and records
        const manifest = await readManifest(out)
        expect(manifest).toMatchObject({ tool: 'zite', exportKind: 'api' })
        expect(manifest.domains).toEqual(['tables', 'data'])
        expect(manifest.cursors.every((cursor) => cursor.complete)).toBe(true)

        // AND: every request went to the Zite API as a bearer read, and the key is in no file
        const requests = vendor.requests().filter((request) => request.tool === 'zite')
        expect(requests.length).toBeGreaterThan(0)
        for (const request of requests) {
          expect(request.headers.authorization).toBe(`Bearer ${token}`)
          expect(isRead(request)).toBe(true)
        }
        expect(await allText(out)).not.toContain(token)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FETCH-015: An attachment whose redirect hop names a host that resolves to a private address is skipped, and the hop receives no request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a base whose one attachment link redirects to
      // billing-sidecar.test, a name that resolves to 127.0.0.1
      const { dir, cleanup } = await project()
      const vendor = await startPrivateHopVendor()
      try {
        const out = join(dir, 'contracts-snapshot')

        // WHEN: the base is fetched with the guard on
        const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
          cwd: dir,
          env: vendor.env(),
        })

        // THEN: the private hop received no request — the counter is the
        // oracle, so a download that failed for another reason cannot pass
        expect(
          vendor.privateHopHits(),
          `the redirect hop to ${PRIVATE_HOP_HOST} was followed:\n${result.stdout}\n${result.stderr}`
        ).toBe(0)

        // AND: the fetch completes, with the attachment counted as skipped and
        // no file downloaded
        expect(result.exitCode, result.stderr).toBe(0)
        const manifest = await readManifest(out)
        expect(manifest.attachments.downloaded).toBe(0)
        expect(manifest.attachments.skipped).toBe(1)
        expect(manifest.files.some((file) => file.path.startsWith('assets/'))).toBe(false)

        // AND (control): relaxed, the very same link is followed and the file
        // downloaded — so the zero above is the guard, not a link that never worked
        const relaxedOut = join(dir, 'contracts-snapshot-relaxed')
        const relaxed = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', relaxedOut], {
          cwd: dir,
          env: vendor.env({ relaxed: true }),
        })
        expect(relaxed.exitCode, relaxed.stderr).toBe(0)
        expect(vendor.privateHopHits()).toBe(1)
        expect((await readManifest(relaxedOut)).attachments.downloaded).toBe(1)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file.
  // ==========================================================================
  test(
    'CLI-IMPORT-FETCH-REGRESSION: A developer snapshots an Airtable base with a token from the environment and resumes',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const { dir, cleanup } = await project()
      const vendor = await startFakeVendor({ pageSize: 2 })
      try {
        await test.step('CLI-IMPORT-FETCH-003: a missing token is refused', async () => {
          const result = await fetchSource([`airtable:${AIRTABLE_BASE}`], {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN: '' },
          })
          expect(result.exitCode).toBe(1)
        })

        await test.step('CLI-IMPORT-FETCH-005: the default snapshot lands under .sovrium-imports', async () => {
          const result = await fetchSource([`airtable:${AIRTABLE_BASE}`], {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN },
          })
          expect(result.exitCode, result.stderr).toBe(0)
          expect(await readFile(join(dir, '.gitignore'), 'utf-8')).toContain('.sovrium-imports/')
        })

        await test.step('CLI-IMPORT-FETCH-002: the token is in no snapshot file', async () => {
          expect(await allText(join(dir, '.sovrium-imports'))).not.toContain(AIRTABLE_TOKEN)
        })

        await test.step('CLI-IMPORT-FETCH-001: the snapshot holds its manifest, raw pages and attachments', async () => {
          const out = join(dir, 'crm-snapshot')
          const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN },
          })
          expect(result.exitCode, result.stderr).toBe(0)
          const manifest = await readManifest(out)
          expect(manifest).toMatchObject({ tool: 'airtable', exportKind: 'api', apiVersion: 'v0' })
          expect(manifest.attachments.downloaded).toBeGreaterThan(0)
          expect(manifest.cursors.every((cursor) => cursor.complete)).toBe(true)
        })

        await test.step('CLI-IMPORT-FETCH-009: --skip-attachments downloads none', async () => {
          const out = join(dir, 'no-files')
          await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out, '--skip-attachments'], {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN },
          })
          const manifest = await readManifest(out)
          expect(manifest.attachments.downloaded).toBe(0)
          expect(manifest.attachments.skipped).toBeGreaterThan(0)
        })

        await test.step('CLI-IMPORT-FETCH-010: --only tables reads the schema and no record', async () => {
          const out = join(dir, 'schema-only')
          await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out, '--only', 'tables'], {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN },
          })
          expect((await readManifest(out)).domains).toEqual(['tables'])
        })

        await test.step('CLI-IMPORT-FETCH-006: an out folder inside .sovrium is refused', async () => {
          await mkdir(join(dir, '.sovrium'), { recursive: true })
          const result = await fetchSource(
            [`airtable:${AIRTABLE_BASE}`, '--out', join(dir, '.sovrium', 'crm')],
            { cwd: dir, env: { ...vendor.env, AIRTABLE_TOKEN } }
          )
          expect(result.exitCode).toBe(1)
          expect(await readdir(join(dir, '.sovrium'))).toEqual([])
        })

        await test.step('CLI-IMPORT-FETCH-004: a token flag is refused without being echoed', async () => {
          const result = await fetchSource(
            [`airtable:${AIRTABLE_BASE}`, '--token', AIRTABLE_TOKEN],
            {
              cwd: dir,
              env: {},
            }
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('--token-env')
          expect(result.stderr).not.toContain(AIRTABLE_TOKEN)
        })

        await test.step('CLI-IMPORT-FETCH-011: a non-fetchable source lists the schemes', async () => {
          const result = await fetchSource(['zapier:101'], { cwd: dir, env: {} })
          expect(result.exitCode).toBe(1)
          for (const scheme of ACCEPTED_SCHEMES) expect(result.stderr).toContain(scheme)
        })

        await test.step('CLI-IMPORT-FETCH-008: a rate-limited Notion fetch waits out Retry-After', async () => {
          const limited = await startFakeVendor({
            rateLimit: { tool: 'notion', firstN: 1, retryAfterSeconds: 1 },
          })
          try {
            const started = Date.now()
            const result = await fetchSource(
              ['notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6', '--out', join(dir, 'notion')],
              { cwd: dir, env: { ...limited.env, NOTION_TOKEN: 'ntn_EXAMPLE_not_a_real_token' } }
            )
            expect(result.exitCode, result.stderr).toBe(0)
            expect(Date.now() - started).toBeGreaterThanOrEqual(1000)
            const notion = limited.requests().filter((request) => request.tool === 'notion')
            expect(notion.some((request) => request.status === 429)).toBe(true)
            expect(notion.filter((request) => !isRead(request))).toEqual([])
          } finally {
            await limited.close()
          }
        })

        await test.step('CLI-IMPORT-FETCH-014: a Zite database is fetched with ZITE_TOKEN', async () => {
          const out = join(dir, 'zite-snapshot')
          const token = 'zite_spec_key_7d3f0b9a2c41e8'
          const result = await fetchSource(['zite:db_northwind_ops', '--out', out], {
            cwd: dir,
            env: { ...vendor.env, ZITE_TOKEN: token },
          })
          expect(result.exitCode, result.stderr).toBe(0)
          expect(await readManifest(out)).toMatchObject({ tool: 'zite', exportKind: 'api' })
          const zite = vendor.requests().filter((request) => request.tool === 'zite')
          expect(zite.length).toBeGreaterThan(0)
          expect(zite.every((request) => request.headers.authorization === `Bearer ${token}`)).toBe(
            true
          )
          expect(await allText(out)).not.toContain(token)
        })

        await test.step('CLI-IMPORT-FETCH-013: every request the fetches sent was a read', async () => {
          const requests = vendor.requests()
          expect(requests.length).toBeGreaterThan(0)
          expect(requests.filter((request) => !isRead(request))).toEqual([])
        })

        await test.step('CLI-IMPORT-FETCH-007: an interrupted fetch resumes from its saved cursors', async () => {
          const out = join(dir, 'resumed')
          const flaky = await startFakeVendor({
            pageSize: 1,
            interruptAfterPages: { tool: 'airtable', pages: 1 },
          })
          try {
            const first = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
              cwd: dir,
              env: { ...flaky.env, AIRTABLE_TOKEN },
            })
            expect(first.exitCode).toBe(1)
          } finally {
            await flaky.close()
          }
          const steady = await startFakeVendor({ pageSize: 1 })
          try {
            const second = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
              cwd: dir,
              env: { ...steady.env, AIRTABLE_TOKEN },
            })
            expect(second.exitCode, second.stderr).toBe(0)
            const projectPages = steady
              .requests()
              .filter((request) => request.path.endsWith(`/${AIRTABLE_PROJECTS_TABLE}`))
            expect(projectPages.length).toBeGreaterThan(0)
            expect(projectPages.every((request) => request.query.offset !== undefined)).toBe(true)
            expect((await readManifest(out)).cursors.every((cursor) => cursor.complete)).toBe(true)
          } finally {
            await steady.close()
          }
        })

        await test.step('CLI-IMPORT-FETCH-012: a Retool Database URL is read from the environment and never recorded', async () => {
          const retool = await startRetoolDatabaseFixture()
          try {
            const literal = await fetchSource([`retool-db:${retool.url}`], { cwd: dir, env: {} })
            expect(literal.exitCode).toBe(1)
            expect(literal.stderr).not.toContain(retool.url)
            const out = join(dir, 'retool-snapshot')
            const result = await fetchSource(['retool-db:$env.RETOOL_DB_URL', '--out', out], {
              cwd: dir,
              env: { RETOOL_DB_URL: retool.url },
            })
            expect(result.exitCode, result.stderr).toBe(0)
            expect((await readManifest(out)).source.uri).toBe('retool-db:$env.RETOOL_DB_URL')
            expect(await allText(out)).not.toContain(retool.url)
          } finally {
            await retool.close()
          }
        })

        await test.step('CLI-IMPORT-FETCH-015: an attachment whose redirect hop resolves to a private address is skipped', async () => {
          const privateHop = await startPrivateHopVendor()
          try {
            const out = join(dir, 'private-hop-snapshot')
            const result = await fetchSource([`airtable:${AIRTABLE_BASE}`, '--out', out], {
              cwd: dir,
              env: privateHop.env(),
            })
            expect(privateHop.privateHopHits()).toBe(0)
            expect(result.exitCode, result.stderr).toBe(0)
            const manifest = await readManifest(out)
            expect(manifest.attachments.downloaded).toBe(0)
            expect(manifest.attachments.skipped).toBe(1)
          } finally {
            await privateHop.close()
          }
        })
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )
})
