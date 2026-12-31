#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Import Source Contract Drift — `sovrium import` (the migration import) reads
 * vendor APIs and export files. Every source's API and data contract is pinned
 * under `scripts/baselines/import-sources/<tool>/<version>/`, and the fake vendor
 * server the E2E specs run against (`specs/fixtures/import-vendor-server.ts`)
 * answers from those same pinned samples. This gate holds that tree to its own
 * manifests, on the Design Adapter Contract Drift model:
 *
 *   (1) TOOLS     — every tool in `REQUIRED_TOOLS` has a `<tool>/<version>/`
 *                   folder, and no folder names a tool the list does not.
 *   (2) MANIFEST  — every folder has a well-formed `manifest.json` whose `tool`
 *                   is the folder's name.
 *   (3) BYTES     — every listed file exists and matches its bytes and sha256.
 *   (4) LISTED    — every file on disk has a manifest row.
 *   (5) PLACED    — nothing sits outside a version folder but the root README.
 *   (6) REQUIRED  — every folder lists `README.md`, `facts.md` and a sample.
 *   (7) SYNTHETIC — a row's origin is `synthetic` exactly when its file name
 *                   carries `.synthetic.`, so a payload built here can never
 *                   pass for one a vendor produced; and its origin is
 *                   `captured` exactly when the name carries `.real.`, so a
 *                   sandbox capture is named as one and nothing else is.
 *   (8) FACTS     — every fact row of `facts.md` has one verdict (VERIFIED,
 *                   UNVERIFIED or DISPROVED) and a source: a URL or a pinned
 *                   file of the folder, which must exist.
 *   (9) PAGES     — a folder whose vendor also has a design adapter contract names
 *                   that folder in `pageContract`; it must exist under
 *                   `design-system-adapters/`, and the README must link it.
 *  (10) FAKE      — every fake-server route (and every appended page and
 *                   error body) answers from a listed JSON sample, a paginated
 *                   route's `itemsKey` reaches an array in each, and no route
 *                   repeats.
 *  (11) LICENCE   — a copied file (`upstream-verbatim`, `transcribed`,
 *                   `derived`) states the licence that lets us redistribute it
 *                   and where its terms are; one without it is not ours to
 *                   publish.
 *
 * No ignore list and no `--update` flag: a re-pull rewrites the folder's
 * manifest rows in the same commit. Fails CLOSED when the tree is missing.
 *
 * Skip flag: `--skip-import-source-contract-drift`.
 * Exit code: 0 when the tree agrees with its manifests, 1 otherwise.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { licenceProblem, sha256, type LicensedRow } from './check-design-adapter-contract-drift'
import type { DriftOutcome } from '../lib/drift-types'

/** Repo-relative root of the pinned import-source contracts. */
export const IMPORT_SOURCES_DIR = 'scripts/baselines/import-sources'

/** Repo-relative root of the design adapter contracts (`pageContract` resolves here). */
export const PAGE_CONTRACTS_DIR = 'scripts/baselines/design-system-adapters'

/** Every source the migration import reads. */
export const REQUIRED_TOOLS: readonly string[] = [
  // tables
  'airtable',
  'notion',
  'google-sheets',
  'csv-xlsx',
  'baserow',
  'retool-database',
  'webflow-cms',
  'zapier-tables',
  // Zite databases: a table source.
  'zite',
  // automations
  'n8n',
  'make',
  'zapier',
  'retool-workflows',
  'webflow',
  'notion-automations',
  // forms
  'typeform',
  'jotform',
  'google-forms',
  'tally',
  'fillout',
  'microsoft-forms',
]

export const KINDS: readonly string[] = ['tables', 'automations', 'forms']

export const ORIGINS: readonly string[] = [
  'upstream-verbatim',
  'transcribed',
  'derived',
  'authored',
  'synthetic',
  'captured',
]

export const VERDICTS: readonly string[] = ['VERIFIED', 'UNVERIFIED', 'DISPROVED']

export const PAGINATION_STYLES: readonly string[] = ['token', 'offset', 'page']

/** The closed `paginate` vocabulary the fake vendor server implements. */
export interface Paginate {
  readonly style: 'token' | 'offset' | 'page'
  readonly in: 'query' | 'body'
  readonly itemsKey: string
  readonly cursorParam: string
  readonly sizeParam?: string
  readonly nextKey?: string
  readonly doneValue?: 'omit' | 'null'
  readonly hasMoreKey?: string
  readonly totalKey?: string
  readonly offsetKey?: string
  readonly limitKey?: string
  readonly pageCountKey?: string
  /** token style: the cursor is this key of the last item served (Typeform `before`). */
  readonly itemCursorKey?: string
}

export interface FakeRoute {
  readonly method: 'GET' | 'POST'
  readonly path: string
  /** The answer; for a paginated route, the envelope and the first items. */
  readonly sample: string
  /**
   * Further pinned samples whose `paginate.itemsKey` lists are appended to the
   * first one's, so captures taken page by page are served as ONE paginated list
   * (Airtable's real page 1 and page 2). Requires `paginate`.
   */
  readonly appendSamples?: readonly string[]
  readonly paginate?: Paginate
  /** A vendor behaviour the server reproduces on this route (`BEHAVIOUR_KINDS`). */
  readonly behaviour?: RouteBehaviour
}

/**
 * The closed set of request-dependent behaviours the fake vendor server
 * implements (`specs/fixtures/import-vendor-behaviours.ts`):
 * `google-sheets-grid` honours `ranges` and `fields` on `spreadsheets.get`;
 * `notion-created-time-window` validates a data-source query body and caps it
 * at `limit` rows the way Notion caps one at 10,000 (it needs `paginate`).
 */
export const BEHAVIOUR_KINDS: readonly string[] = [
  'google-sheets-grid',
  'notion-created-time-window',
]

export type RouteBehaviour =
  | { readonly kind: 'google-sheets-grid' }
  | { readonly kind: 'notion-created-time-window'; readonly limit: number }

/** Every sample a route answers from, in order. */
export const routeSamples = (route: FakeRoute): readonly string[] => [
  route.sample,
  ...(route.appendSamples ?? []),
]

export interface FakeBlock {
  readonly realBaseUrl: string
  readonly auth: { readonly header: string; readonly prefix: string } | { readonly query: string }
  readonly requiredHeaders?: Readonly<Record<string, string>>
  readonly attachmentUrlPattern?: string
  readonly rateLimit?: {
    readonly status: number
    readonly retryAfterHeader: boolean
    /** A string is sent verbatim as text, under `contentType`; anything else as JSON. */
    readonly body: unknown
    readonly contentType?: string
  }
  /**
   * The vendor's documented error bodies, by HTTP status (`"401"`, `"404"`): a
   * listed JSON sample each. Without one the server answers a generic body.
   */
  readonly errorSamples?: Readonly<Record<string, string>>
  readonly routes: readonly FakeRoute[]
}

export interface ImportSourceFileRow extends LicensedRow {
  readonly bytes: number
  readonly sha256: string
}

export interface ImportSourceManifest {
  readonly tool: string
  readonly kinds: readonly string[]
  readonly version: string
  readonly pageContract: string | null
  readonly files: readonly ImportSourceFileRow[]
  readonly fake?: FakeBlock
}

const PAGINATE_KEYS = new Set([
  'style',
  'in',
  'itemsKey',
  'cursorParam',
  'sizeParam',
  'nextKey',
  'doneValue',
  'hasMoreKey',
  'totalKey',
  'offsetKey',
  'limitKey',
  'pageCountKey',
  'itemCursorKey',
])

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

const asRecord = (value: unknown, what: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${what} is not an object`)
  }
  return value as Record<string, unknown>
}

const parsePaginate = (raw: unknown, at: string): Paginate => {
  const p = asRecord(raw, `${at}.paginate`)
  const unknownKeys = Object.keys(p).filter((key) => !PAGINATE_KEYS.has(key))
  if (unknownKeys.length > 0) throw new Error(`${at}.paginate has unknown key(s) ${unknownKeys}`)
  if (typeof p['style'] !== 'string' || !PAGINATION_STYLES.includes(p['style'])) {
    throw new Error(`${at}.paginate.style is not one of ${PAGINATION_STYLES.join('|')}`)
  }
  if (p['in'] !== 'query' && p['in'] !== 'body')
    throw new Error(`${at}.paginate.in is not query|body`)
  if (!nonEmpty(p['itemsKey']) || !nonEmpty(p['cursorParam'])) {
    throw new Error(`${at}.paginate needs \`itemsKey\` and \`cursorParam\``)
  }
  if (p['doneValue'] !== undefined && p['doneValue'] !== 'omit' && p['doneValue'] !== 'null') {
    throw new Error(`${at}.paginate.doneValue is not omit|null`)
  }
  return p as unknown as Paginate
}

const parseFake = (raw: unknown): FakeBlock => {
  const fake = asRecord(raw, 'fake')
  if (!nonEmpty(fake['realBaseUrl']) || !fake['realBaseUrl'].startsWith('https://')) {
    throw new Error('fake.realBaseUrl is not an https:// URL')
  }
  const auth = asRecord(fake['auth'], 'fake.auth')
  if (
    !nonEmpty(auth['query']) &&
    !(nonEmpty(auth['header']) && typeof auth['prefix'] === 'string')
  ) {
    throw new Error('fake.auth needs `{ header, prefix }` or `{ query }`')
  }
  if (fake['attachmentUrlPattern'] !== undefined) {
    if (!nonEmpty(fake['attachmentUrlPattern']))
      throw new Error('fake.attachmentUrlPattern is empty')
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- the pattern is a committed, reviewed manifest field; compiled here only to prove it parses
    new RegExp(fake['attachmentUrlPattern'])
  }
  if (fake['rateLimit'] !== undefined) {
    const rate = asRecord(fake['rateLimit'], 'fake.rateLimit')
    if (typeof rate['status'] !== 'number' || typeof rate['retryAfterHeader'] !== 'boolean') {
      throw new TypeError(
        'fake.rateLimit needs a numeric `status` and a boolean `retryAfterHeader`'
      )
    }
    if (rate['contentType'] !== undefined && typeof rate['body'] !== 'string') {
      throw new TypeError('fake.rateLimit.contentType applies only to a string `body`')
    }
  }
  if (fake['errorSamples'] !== undefined) {
    const errors = asRecord(fake['errorSamples'], 'fake.errorSamples')
    for (const [status, sample] of Object.entries(errors)) {
      if (!/^[45]\d\d$/.test(status) || !nonEmpty(sample)) {
        throw new Error('fake.errorSamples maps a 4xx or 5xx status to a sample path')
      }
    }
  }
  const { routes } = fake
  if (!Array.isArray(routes) || routes.length === 0) throw new Error('fake.routes is empty')
  routes.forEach((entry: unknown, index) => {
    const at = `fake.routes[${index}]`
    const route = asRecord(entry, at)
    if (route['method'] !== 'GET' && route['method'] !== 'POST') {
      throw new Error(`${at}.method is not GET|POST`)
    }
    if (!nonEmpty(route['path']) || !route['path'].startsWith('/')) {
      throw new Error(`${at}.path does not start with /`)
    }
    if (!nonEmpty(route['sample'])) throw new Error(`${at}.sample is empty`)
    if (route['paginate'] !== undefined) parsePaginate(route['paginate'], at)
    if (route['behaviour'] !== undefined) {
      const behaviour = asRecord(route['behaviour'], `${at}.behaviour`)
      const { kind } = behaviour
      if (typeof kind !== 'string' || !BEHAVIOUR_KINDS.includes(kind)) {
        throw new Error(`${at}.behaviour.kind is not one of ${BEHAVIOUR_KINDS.join('|')}`)
      }
      if (
        kind === 'notion-created-time-window' &&
        (route['paginate'] === undefined ||
          typeof behaviour['limit'] !== 'number' ||
          !Number.isInteger(behaviour['limit']) ||
          behaviour['limit'] < 1)
      ) {
        throw new Error(
          `${at}.behaviour notion-created-time-window needs \`paginate\` and an integer \`limit\``
        )
      }
    }
    const append = route['appendSamples']
    if (append !== undefined) {
      if (!Array.isArray(append) || append.length === 0 || !append.every(nonEmpty)) {
        throw new Error(`${at}.appendSamples must be a non-empty array of sample paths`)
      }
      if (route['paginate'] === undefined) {
        throw new Error(`${at}.appendSamples needs \`paginate\`: it extends the paginated list`)
      }
    }
  })
  return fake as unknown as FakeBlock
}

/** Parse and validate one manifest. Throws with the first reason it is unusable. Pure. */
export const parseImportSourceManifest = (raw: unknown): ImportSourceManifest => {
  const record = asRecord(raw, 'manifest')
  for (const key of ['tool', 'version', 'pins', 'account', 'repull'] as const) {
    if (!nonEmpty(record[key])) throw new Error(`manifest has no non-empty \`${key}\``)
  }
  if (typeof record['retrieved'] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record['retrieved'])) {
    throw new Error('manifest `retrieved` is not a YYYY-MM-DD date')
  }
  const { kinds, sources, files, pageContract } = record
  if (
    !Array.isArray(kinds) ||
    kinds.length === 0 ||
    !kinds.every((k: unknown) => typeof k === 'string' && KINDS.includes(k))
  ) {
    throw new Error(`manifest \`kinds\` must be a non-empty subset of ${KINDS.join('|')}`)
  }
  if (pageContract !== null && !nonEmpty(pageContract)) {
    throw new Error('manifest `pageContract` must be null or a `<provider>/<version>` string')
  }
  if (
    !Array.isArray(sources) ||
    sources.length === 0 ||
    !sources.every((s: unknown) => nonEmpty((s as Record<string, unknown> | null)?.['url']))
  ) {
    throw new Error('manifest needs a non-empty `sources` array, each with a `url`')
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('manifest has no non-empty `files` array')
  }
  const rows = files.map((entry: unknown, index): ImportSourceFileRow => {
    const e = (entry ?? {}) as Record<string, unknown>
    const { path, origin, bytes, sha256: hash, licence, licenceNotice } = e
    if (
      !nonEmpty(path) ||
      typeof origin !== 'string' ||
      !ORIGINS.includes(origin) ||
      typeof bytes !== 'number' ||
      typeof hash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(hash)
    ) {
      throw new Error(
        `manifest files[${index}] needs a \`path\`, an \`origin\` of ${ORIGINS.join('|')}, ` +
          'numeric `bytes` and a hex `sha256`'
      )
    }
    return {
      path,
      origin,
      bytes,
      sha256: hash,
      ...(typeof licence === 'string' ? { licence } : {}),
      ...(typeof licenceNotice === 'string' ? { licenceNotice } : {}),
    }
  })
  return {
    tool: record['tool'] as string,
    kinds: kinds as string[],
    version: record['version'] as string,
    pageContract: pageContract as string | null,
    files: rows,
    ...(record['fake'] === undefined ? {} : { fake: parseFake(record['fake']) }),
  }
}

// =============================================================================
// facts.md
// =============================================================================

export interface FactRow {
  readonly id: string
  readonly verdict: string
  readonly source: string
  readonly line: number
}

const FACT_ID = /^[a-z]+\d+[a-z]?$/

/** Every fact row of a facts.md, or the malformed lines. Pure. */
export const parseFacts = (
  text: string
): { readonly rows: readonly FactRow[]; readonly malformed: readonly string[] } => {
  const rows: FactRow[] = []
  const malformed: string[] = []
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (!line.startsWith('|')) return
    const cells = line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim())
    const id = cells[0] ?? ''
    if (!FACT_ID.test(id)) return
    if (cells.length !== 4) {
      malformed.push(`line ${index + 1} (${id}) has ${cells.length} cells, not 4`)
      return
    }
    rows.push({ id, verdict: cells[2] ?? '', source: cells[3] ?? '', line: index + 1 })
  })
  return { rows, malformed }
}

/** The pinned paths a source cell names (`samples/…`, `reference/…`). */
export const pinnedPathsIn = (source: string): readonly string[] =>
  [...source.matchAll(/(?<![\w/.-])((?:samples|reference)\/[\w./-]*\w)/g)].map((m) => m[1] ?? '')

// =============================================================================
// Evaluation
// =============================================================================

export interface ImportSourceFolder {
  /** `<tool>/<version>`. */
  readonly id: string
  readonly manifest: ImportSourceManifest | undefined
  readonly manifestError?: string
  readonly onDisk: ReadonlyMap<string, { readonly bytes: number; readonly sha256: string }>
  /** Text of the folder's README.md and facts.md, when present. */
  readonly readme?: string
  readonly facts?: string
  /** Parsed JSON of each `.json` file, or the parse error. */
  readonly json: ReadonlyMap<string, { readonly value?: unknown; readonly error?: string }>
}

export interface ImportSourcesInput {
  readonly rootPresent: boolean
  readonly folders: readonly ImportSourceFolder[]
  readonly misplaced: readonly string[]
  /**
   * `<provider>/<version>` folders present under the design adapter contracts'
   * root.
   */
  readonly pageContracts: ReadonlySet<string>
}

/** Resolve a dot-path in a parsed JSON value. Pure. */
export const atPath = (value: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        node !== null && typeof node === 'object'
          ? (node as Record<string, unknown>)[key]
          : undefined,
      value
    )

const checkFolder = (folder: ImportSourceFolder, pageContracts: ReadonlySet<string>): string[] => {
  const at = `${IMPORT_SOURCES_DIR}/${folder.id}`
  const { manifest } = folder
  if (manifest === undefined) {
    return [`  (2) MANIFEST: ${at}/manifest.json — ${folder.manifestError ?? 'missing'}.`]
  }
  const findings: string[] = []
  const toolDir = folder.id.split('/')[0]
  if (manifest.tool !== toolDir) {
    findings.push(
      `  (2) MANIFEST: ${at}/manifest.json names tool "${manifest.tool}", not "${toolDir}".`
    )
  }
  const listed = new Set(manifest.files.map((row) => row.path))
  for (const row of manifest.files) {
    const actual = folder.onDisk.get(row.path)
    if (actual === undefined) {
      findings.push(`  (3) BYTES: ${at}/${row.path} is listed but MISSING.`)
    } else if (actual.sha256 !== row.sha256 || actual.bytes !== row.bytes) {
      findings.push(
        `  (3) BYTES: ${at}/${row.path} is ${actual.bytes} B, sha256 ${actual.sha256.slice(0, 12)}… ≠ ` +
          `manifest ${row.bytes} B, ${row.sha256.slice(0, 12)}… — a pinned file was edited.`
      )
    }
    const unlicensed = licenceProblem(row, listed)
    if (unlicensed !== undefined) {
      findings.push(`  (11) LICENCE: ${at}/${row.path} ${unlicensed}.`)
    }
    const named = /\.synthetic\./.test(row.path.split('/').pop() ?? '')
    if (named !== (row.origin === 'synthetic')) {
      findings.push(
        `  (7) SYNTHETIC: ${at}/${row.path} has origin "${row.origin}" but its name ` +
          `${named ? 'carries' : 'lacks'} ".synthetic.".`
      )
    }
    const real = /\.real\./.test(row.path.split('/').pop() ?? '')
    if (real !== (row.origin === 'captured')) {
      findings.push(
        `  (7) SYNTHETIC: ${at}/${row.path} has origin "${row.origin}" but its name ` +
          `${real ? 'carries' : 'lacks'} ".real.".`
      )
    }
  }
  for (const path of folder.onDisk.keys()) {
    if (!listed.has(path))
      findings.push(`  (4) LISTED: ${at}/${path} is on disk but has no manifest row.`)
  }
  for (const required of ['README.md', 'facts.md']) {
    if (!listed.has(required)) findings.push(`  (6) REQUIRED: ${at}/${required} is not listed.`)
  }
  if (![...listed].some((path) => path.startsWith('samples/'))) {
    findings.push(`  (6) REQUIRED: ${at}/ lists no samples/ file.`)
  }

  if (folder.facts !== undefined) {
    const { rows, malformed } = parseFacts(folder.facts)
    if (rows.length === 0) findings.push(`  (8) FACTS: ${at}/facts.md has no fact row.`)
    for (const line of malformed) findings.push(`  (8) FACTS: ${at}/facts.md ${line}.`)
    const seen = new Set<string>()
    for (const row of rows) {
      if (seen.has(row.id))
        findings.push(`  (8) FACTS: ${at}/facts.md row ${row.id} appears twice.`)
      seen.add(row.id)
      if (!VERDICTS.includes(row.verdict)) {
        findings.push(
          `  (8) FACTS: ${at}/facts.md row ${row.id} has verdict "${row.verdict}", not ${VERDICTS.join('|')}.`
        )
      }
      const paths = pinnedPathsIn(row.source)
      if (!/https?:\/\//.test(row.source) && paths.length === 0 && !/facts\.md/.test(row.source)) {
        findings.push(
          `  (8) FACTS: ${at}/facts.md row ${row.id} names no source URL or pinned file.`
        )
      }
      for (const path of paths) {
        if (!listed.has(path) && ![...listed].some((p) => p.startsWith(`${path}/`))) {
          findings.push(
            `  (8) FACTS: ${at}/facts.md row ${row.id} cites ${path}, which is not pinned.`
          )
        }
      }
    }
  }

  if (manifest.pageContract !== null) {
    if (!pageContracts.has(manifest.pageContract)) {
      findings.push(
        `  (9) PAGES: ${at} names pageContract ${manifest.pageContract}, absent from ${PAGE_CONTRACTS_DIR}/.`
      )
    }
    if (!(folder.readme ?? '').includes(`design-system-adapters/${manifest.pageContract}`)) {
      findings.push(
        `  (9) PAGES: ${at}/README.md does not link design-system-adapters/${manifest.pageContract}.`
      )
    }
  }

  const jsonSample = (path: string, label: string): { readonly value?: unknown } | undefined => {
    if (!listed.has(path) || !path.endsWith('.json')) {
      findings.push(`  (10) FAKE: ${label} answers from ${path}, not a listed JSON file.`)
      return undefined
    }
    const parsed = folder.json.get(path)
    if (parsed === undefined || parsed.error !== undefined) {
      findings.push(
        `  (10) FAKE: ${label} sample ${path} does not parse: ${parsed?.error ?? 'unread'}.`
      )
      return undefined
    }
    return parsed
  }
  const seenRoutes = new Set<string>()
  for (const [index, route] of (manifest.fake?.routes ?? []).entries()) {
    const label = `${at} fake.routes[${index}] (${route.method} ${route.path})`
    // Two rows for one method and template would make the second unreachable.
    const key = `${route.method} ${route.path}`
    if (seenRoutes.has(key)) findings.push(`  (10) FAKE: ${label} repeats an earlier route.`)
    seenRoutes.add(key)
    for (const path of routeSamples(route)) {
      const parsed = jsonSample(path, label)
      if (
        parsed !== undefined &&
        route.paginate !== undefined &&
        !Array.isArray(atPath(parsed.value, route.paginate.itemsKey))
      ) {
        findings.push(
          `  (10) FAKE: ${label} paginates "${route.paginate.itemsKey}", which is not an array in ${path}.`
        )
      }
    }
  }
  for (const [status, path] of Object.entries(manifest.fake?.errorSamples ?? {})) {
    jsonSample(path, `${at} fake.errorSamples[${status}]`)
  }
  return findings
}

export const evaluateImportSourceContractDrift = (input: ImportSourcesInput): DriftOutcome => {
  if (!input.rootPresent) {
    return {
      ok: false,
      report: [
        `Import source contract drift: ${IMPORT_SOURCES_DIR}/ is missing.`,
        '',
        '  The pinned import-source contracts landed with this gate; an absent tree is a deletion.',
      ].join('\n'),
    }
  }
  const findings: string[] = []
  const present = new Set(input.folders.map((folder) => folder.id.split('/')[0] ?? ''))
  for (const tool of REQUIRED_TOOLS) {
    if (!present.has(tool))
      findings.push(`  (1) TOOLS: no ${IMPORT_SOURCES_DIR}/${tool}/<version>/ folder.`)
  }
  for (const tool of present) {
    if (!REQUIRED_TOOLS.includes(tool)) {
      findings.push(`  (1) TOOLS: ${IMPORT_SOURCES_DIR}/${tool}/ is not in REQUIRED_TOOLS.`)
    }
  }
  for (const file of input.misplaced) {
    findings.push(
      `  (5) PLACED: ${IMPORT_SOURCES_DIR}/${file} sits outside a <tool>/<version>/ folder.`
    )
  }
  for (const folder of input.folders) findings.push(...checkFolder(folder, input.pageContracts))

  if (findings.length === 0) {
    const files = input.folders.reduce((sum, f) => sum + (f.manifest?.files.length ?? 0), 0)
    const routes = input.folders.reduce((sum, f) => sum + (f.manifest?.fake?.routes.length ?? 0), 0)
    return {
      ok: true,
      report:
        `Import source contracts agree: ${input.folders.length} folder(s) across ${present.size} ` +
        `tool(s), ${files} file(s) hashed, ${routes} fake-server route(s).`,
    }
  }
  return {
    ok: false,
    report: [
      `Import source contract drift: ${findings.length} finding(s).`,
      '',
      ...findings,
      '',
      '  These are pinned vendor contracts. A vendor changing its format is a NEW',
      `  <tool>/<version>/ folder with its own manifest (${IMPORT_SOURCES_DIR}/README.md).`,
    ].join('\n'),
  }
}

// =============================================================================
// Filesystem shell
// =============================================================================

const isDir = (path: string): boolean => existsSync(path) && statSync(path).isDirectory()

const walkFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walkFiles(join(dir, entry.name)) : [join(dir, entry.name)]
  )

const readText = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined

const parseJson = (text: string): { readonly value?: unknown; readonly error?: string } => {
  try {
    return { value: JSON.parse(text) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** Read one `<tool>/<version>/` folder. Exported for the fake vendor server. */
export const readImportSourceFolder = (versionDir: string, id: string): ImportSourceFolder => {
  const files = walkFiles(versionDir)
    .map((full) => [relative(versionDir, full).split('\\').join('/'), full] as const)
    .filter(([path]) => path !== 'manifest.json')
  const onDisk = new Map(
    files.map(([path, full]) => {
      const bytes = readFileSync(full)
      return [path, { bytes: bytes.length, sha256: sha256(bytes) }] as const
    })
  )
  const json = new Map(
    files
      .filter(([path]) => path.endsWith('.json'))
      .map(([path, full]) => [path, parseJson(readFileSync(full, 'utf8'))] as const)
  )
  const base = {
    id,
    onDisk,
    json,
    readme: readText(join(versionDir, 'README.md')),
    facts: readText(join(versionDir, 'facts.md')),
  }
  const manifestPath = join(versionDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { ...base, manifest: undefined, manifestError: 'missing' }
  try {
    return {
      ...base,
      manifest: parseImportSourceManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))),
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ...base, manifest: undefined, manifestError: reason }
  }
}

const versionFolders = (base: string): readonly string[] =>
  isDir(base)
    ? readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((provider) =>
          readdirSync(join(base, provider.name), { withFileTypes: true })
            .filter((c) => c.isDirectory())
            .map((c) => `${provider.name}/${c.name}`)
        )
    : []

/** Read every input under `root` (the repository root, or a fixture root in the test). */
export const collectImportSourcesInput = (root: string): ImportSourcesInput => {
  const base = join(root, IMPORT_SOURCES_DIR)
  const pageContracts = new Set(versionFolders(join(root, PAGE_CONTRACTS_DIR)))
  if (!isDir(base)) return { rootPresent: false, folders: [], misplaced: [], pageContracts }
  const top = readdirSync(base, { withFileTypes: true })
  const misplaced = top.filter((e) => !e.isDirectory() && e.name !== 'README.md').map((e) => e.name)
  for (const tool of top.filter((e) => e.isDirectory())) {
    misplaced.push(
      ...readdirSync(join(base, tool.name), { withFileTypes: true })
        .filter((c) => !c.isDirectory())
        .map((c) => `${tool.name}/${c.name}`)
    )
  }
  const folders = versionFolders(base).map((id) => readImportSourceFolder(join(base, id), id))
  return { rootPresent: true, folders, misplaced, pageContracts }
}

export const runImportSourceContractDrift = (
  root: string = resolve(import.meta.dir, '..', '..')
): DriftOutcome => evaluateImportSourceContractDrift(collectImportSourcesInput(root))

if (import.meta.main) {
  const outcome = runImportSourceContractDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
