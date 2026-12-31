/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pinned-source half of the library operations generator: where a
 * provider's vendor specification is pinned, what its overrides may say, and
 * how one provider becomes one generated operation set.
 *
 * Imported by the generator (`scripts/build/generate-library-operations.ts`),
 * the refresh command (`scripts/dev/library-refresh.ts`) and the drift gate
 * (`scripts/drift/check-library-operations.ts`), so the three agree on every
 * path and every byte by construction.
 *
 * ─── THE LAYOUT ────────────────────────────────────────────────────────────
 *
 *   scripts/library/sources/<provider>/
 *     overrides.yaml   what the generator cannot read off the spec — written by hand
 *     manifest.json    what was fetched, when, its sha256 and its stated licence — written by refresh
 *     <file>           the vendor's specification, byte for byte as fetched (`committed` retrieval only)
 *     <licenceNotice>  the licence text or notice the vendor's licence requires, when it requires one
 *
 *   .cache/library-sources/<provider>/<file>     a specification that is not committed (gitignored)
 *   src/library/generated/<provider>.json.gz     the operation set the binary ships
 *   scripts/baselines/library-operation-sets.json the sha256 of each set's text, written by the generator
 *
 * The sources are NOT shipped: nothing under `scripts/library/` is imported by
 * `src/`, and Prettier is told to leave
 * the vendor files alone (reformatting one would break its sha256). Only the
 * generated set reaches the binary.
 *
 * ─── THREE RETRIEVALS ──────────────────────────────────────────────────────
 *
 * `fetched-at-build`: no copy is committed, because the address names one commit
 * of the vendor's repository and always serves the pinned bytes, or because no
 * licence was found. `bun run library:fetch-sources` (and the generator, for
 * what it needs) downloads the file from its manifest URL into the gitignored
 * cache, checks the pinned sha256 and refuses on a mismatch; nothing is ever
 * regenerated from a document that moved.
 * `no-pinned-address`: no copy is committed, and the vendor's address serves
 * whatever is current, so no public address answers with the pinned bytes. The
 * manifest still states their sha256 and size. Nothing is downloaded for such a
 * provider, except by a refresh, which pins today's document; a copy put in the
 * cache by hand is read like any other, if it has the pinned sha256.
 * `committed` (the default): the copy is committed beside its manifest, which
 * takes a licence that allows it.
 *
 * The drift gate needs no network: when a file is not cached it holds the
 * committed set to its pins (source sha256, decoded-overrides digest,
 * generator version, the digest of the set itself) instead of regenerating it.
 *
 * ─── WHY THE OVERRIDES ARE YAML, NOT TYPESCRIPT ────────────────────────────
 *
 * One `overrides.ts` per provider directory would be a one-file directory of
 * code, which the layout law refuses as a singleton, and a module nothing
 * imports by a literal specifier, which Knip reports as unused. YAML keeps the
 * comments an override needs (WHY an endpoint is excluded is the part worth
 * keeping) and is decoded here through an Effect Schema, so a misspelt key
 * fails the generator rather than being ignored.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import { REPO_ROOT } from './drift/walk'
import { normaliseSpec, type GeneratedOperation, type SkippedOperation } from './library-openapi'

// =============================================================================
// Paths
// =============================================================================

export const SOURCES_DIR = join(REPO_ROOT, 'scripts', 'library', 'sources')
export const GENERATED_DIR = join(REPO_ROOT, 'src', 'library', 'generated')

/** The gitignored cache a specification that is not committed is read from. */
export const CACHE_DIR = join(REPO_ROOT, '.cache', 'library-sources')

export const OVERRIDES_FILE = 'overrides.yaml'
export const MANIFEST_FILE = 'manifest.json'
export const GENERATED_EXTENSION = '.json.gz'

/** The digest of every generated set, relative to the repository. */
export const SET_DIGESTS_PATH = 'scripts/baselines/library-operation-sets.json'

/** The format of a generated operation set; bumped on any breaking change of its shape. */
export const OPERATION_SET_FORMAT = 1

/**
 * The generator's version, recorded in every set. Bump it in the change that
 * alters what the generator writes for an unchanged source: the gate then
 * knows a set it cannot regenerate, its source being absent, is stale.
 */
export const LIBRARY_GENERATOR_VERSION = 1

export const sourceDir = (provider: string, root = SOURCES_DIR): string => join(root, provider)
export const generatedPath = (provider: string, root = GENERATED_DIR): string =>
  join(root, `${provider}${GENERATED_EXTENSION}`)

/** Every provider with a pinned source directory, sorted. */
export const pinnedProviders = (root = SOURCES_DIR): readonly string[] =>
  existsSync(root)
    ? readdirSync(root)
        .filter((name) => statSync(join(root, name)).isDirectory())
        .sort()
    : []

// =============================================================================
// Overrides
// =============================================================================

const Slug = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/)))
const Https = Schema.String.pipe(Schema.check(Schema.isPattern(/^https:\/\/\S+$/)))

const PaginationOverride = Schema.Union([
  Schema.Struct({
    style: Schema.Literal('page'),
    pageParam: Schema.String,
    startPage: Schema.optional(Schema.Literals([0, 1])),
    itemsPath: Schema.String,
    nextPath: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    style: Schema.Literal('offset'),
    offsetParam: Schema.String,
    limitParam: Schema.String,
    limit: Schema.Finite,
    itemsPath: Schema.String,
  }),
  Schema.Struct({
    style: Schema.Literal('cursor'),
    cursorParam: Schema.String,
    cursorPath: Schema.String,
    itemsPath: Schema.String,
  }),
  Schema.Struct({ style: Schema.Literal('link'), itemsPath: Schema.optional(Schema.String) }),
  Schema.Struct({
    style: Schema.Literal('lastItem'),
    afterParam: Schema.String,
    idField: Schema.optional(Schema.String),
    hasMorePath: Schema.optional(Schema.String),
    itemsPath: Schema.String,
  }),
])

export const OverridesSchema = Schema.Struct({
  /** Must equal the directory name. */
  provider: Slug,
  /** The provider's name, as the manual prints it. Names only — never a logo. */
  title: Schema.String,
  /** The vendor's own API reference, linked from every operation instead of its prose. */
  docsUrl: Https,
  /** Every file to pin; a curated provider may pin several (one per API). */
  sources: Schema.Array(
    Schema.Struct({
      url: Https,
      file: Schema.String.pipe(Schema.check(Schema.isPattern(/^[\w.-]+\.(json|ya?ml)$/))),
    })
  ),
  /**
   * The licence the VENDOR states for the specification, where the spec itself
   * states none in `info.license` — e.g. the licence of the repository that
   * publishes it. Omitted when the vendor states nothing anywhere: the
   * generator then records "none stated" and the gate reports it.
   */
  licence: Schema.optional(Schema.Struct({ name: Schema.String, url: Https })),
  /** Replaces the spec's first server URL. */
  baseUrl: Schema.optional(Schema.String),
  /** How the connection authenticates — carried to the connection entry, not interpreted. */
  auth: Schema.optional(
    Schema.Struct({
      type: Schema.Literals(['oauth2', 'apiKey', 'basic', 'bearer', 'tokenExchange']),
      header: Schema.optional(Schema.String),
    })
  ),
  /** The vendor's published rate limit, carried as a fact for the runtime backoff. */
  rateLimit: Schema.optional(
    Schema.Struct({
      requestsPerSecond: Schema.optional(Schema.Finite),
      requestsPerMinute: Schema.optional(Schema.Finite),
    })
  ),
  groupByPath: Schema.optional(Schema.Boolean),
  includePaths: Schema.optional(Schema.Array(Schema.String)),
  includeTags: Schema.optional(Schema.Array(Schema.String)),
  exclude: Schema.optional(Schema.Array(Schema.String)),
  rename: Schema.optional(Schema.Record(Schema.String, Slug)),
  dropHeaders: Schema.optional(Schema.Array(Schema.String)),
  pagination: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(PaginationOverride))),
  operationIdStrip: Schema.optional(Schema.String),
  stripPathPrefix: Schema.optional(Schema.String),
  ignoreOperationIds: Schema.optional(Schema.Boolean),
  /** Group each operation by the pinned file it came from (one file per API). */
  groupBySourceFile: Schema.optional(Schema.Boolean),
})

export type ProviderOverrides = Schema.Schema.Type<typeof OverridesSchema>

export const readOverrides = (provider: string, root = SOURCES_DIR): ProviderOverrides => {
  const path = join(sourceDir(provider, root), OVERRIDES_FILE)
  const raw = Bun.YAML.parse(readFileSync(path, 'utf8'))
  const decoded = Schema.decodeUnknownResult(OverridesSchema)(raw)
  if (decoded._tag === 'Failure') {
    throw new Error(`${provider}/${OVERRIDES_FILE}: ${String(decoded.failure)}`)
  }
  if (decoded.success.provider !== provider) {
    throw new Error(
      `${provider}/${OVERRIDES_FILE}: provider \`${decoded.success.provider}\` does not match its directory`
    )
  }
  return decoded.success
}

// =============================================================================
// Manifest
// =============================================================================

export interface StatedLicence {
  /** Where the vendor states it: `spec3.json info.license`, or `overrides.yaml`. */
  readonly where: string
  readonly name: string
  readonly url?: string
}

export interface SourceManifest {
  readonly provider: string
  readonly fetchedOn: string
  readonly files: readonly {
    readonly file: string
    readonly url: string
    readonly sha256: string
    readonly bytes: number
  }[]
  /** Empty when the vendor states no licence anywhere; shipping such a set is the maintainer's decision. */
  readonly licence: readonly StatedLicence[]
  /** How the files reach the generator; `committed` when absent. */
  readonly retrieval?: Retrieval
  /** The file beside the manifest carrying the licence text or notice the licence requires. */
  readonly licenceNotice?: string
  /** What is known about the licence beyond its name: a conflict, an open question. */
  readonly licenceNote?: string
}

const RETRIEVALS = ['committed', 'fetched-at-build', 'no-pinned-address'] as const

export type Retrieval = (typeof RETRIEVALS)[number]

/** The fields of a manifest written by hand, which a refresh carries over. */
export const HAND_WRITTEN_MANIFEST_KEYS = ['retrieval', 'licenceNotice', 'licenceNote'] as const

export const retrievalOf = (manifest: SourceManifest): Retrieval =>
  manifest.retrieval ?? 'committed'

/** Where the generator reads one pinned file: beside the manifest, or in the cache. */
export const pinnedFilePath = (
  provider: string,
  file: string,
  manifest: SourceManifest,
  root = SOURCES_DIR,
  cache = CACHE_DIR
): string =>
  retrievalOf(manifest) === 'committed'
    ? join(sourceDir(provider, root), file)
    : join(cache, provider, file)

/** Whether every pinned file of a provider is on disk where the generator reads it. */
export const sourcesAvailable = (
  provider: string,
  manifest: SourceManifest,
  root = SOURCES_DIR,
  cache = CACHE_DIR
): boolean =>
  manifest.files.every(({ file }) =>
    existsSync(pinnedFilePath(provider, file, manifest, root, cache))
  )

/** What the cache holds for a provider: nothing complete, the pinned bytes, or others. */
export const cachedState = (
  provider: string,
  root = SOURCES_DIR,
  cache = CACHE_DIR
): 'absent' | 'pinned' | 'other' => {
  const manifest = readManifest(provider, root)
  if (!sourcesAvailable(provider, manifest, root, cache)) return 'absent'
  return manifest.files.every(
    ({ file, sha256: pinned }) =>
      sha256(readFileSync(pinnedFilePath(provider, file, manifest, root, cache))) === pinned
  )
    ? 'pinned'
    : 'other'
}

/** The providers of `among` whose pinned bytes no public address serves. */
export const withoutAddress = (among: readonly string[], root = SOURCES_DIR): readonly string[] =>
  among.filter((provider) => retrievalOf(readManifest(provider, root)) === 'no-pinned-address')

/** What to print when bytes no public address serves are asked for and absent. */
export const noAddressFailure = (
  providers: readonly string[],
  consequence: string,
  root = SOURCES_DIR
): { readonly headline: string; readonly guidance: string } => ({
  headline: `No public address serves the pinned specification of ${providers.join(', ')}; ${consequence}.`,
  guidance: [
    ...providers.flatMap((provider) => {
      const { fetchedOn, files } = readManifest(provider, root)
      return files.map(
        ({ file, url, sha256: pinned, bytes }) =>
          `${provider}: ${url} serves whatever is current. The set comes from the ${bytes} bytes of ${fetchedOn}, sha256 ${pinned.slice(0, 16)}…; a copy is read from .cache/library-sources/${provider}/${file}.`
      )
    }),
    "To move to today's document, run `bun run library:refresh <provider>`, regenerate, and review the operation diff before committing both.",
  ].join('\n'),
})

/** Download one URL, byte for byte, within a minute. */
export const fetchBytes = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** What to print when a published document is no longer the pinned one. */
export const mismatchFailure = (
  mismatches: readonly (FetchMismatch & { readonly provider: string })[],
  consequence: string
): { readonly headline: string; readonly guidance: string } => ({
  headline: `The published ${mismatches.map(({ provider, file }) => `${provider}/${file}`).join(', ')} ${mismatches.length === 1 ? 'no longer matches' : 'no longer match'} the sha256 pinned in its manifest; ${consequence}.`,
  guidance: [
    ...mismatches.map(
      ({ provider, url, pinned, fetched }) =>
        `${provider}: ${url} is sha256 ${fetched.slice(0, 16)}…, pinned ${pinned.slice(0, 16)}…`
    ),
    'The vendor changed its document. Re-pin it with `bun run library:refresh <provider>`, regenerate, and review the operation diff before committing both.',
  ].join('\n'),
})

/** A fetched-at-build file whose download did not have its pinned sha256. */
export interface FetchMismatch {
  readonly file: string
  readonly url: string
  readonly pinned: string
  readonly fetched: string
}

/**
 * Put every file of a fetched-at-build provider in the cache, downloading the
 * ones absent or no longer matching their pin. A download whose sha256 differs
 * from the pin is NOT cached and is returned: the caller refuses to generate.
 * A no-op for every other provider: nothing is downloaded for one with no pinned
 * address, because what its URL serves is not what was pinned.
 */
export const ensureFetchedSources = async (
  provider: string,
  root = SOURCES_DIR,
  cache = CACHE_DIR,
  download: (url: string) => Promise<Uint8Array> = fetchBytes
): Promise<readonly FetchMismatch[]> => {
  const manifest = readManifest(provider, root)
  if (retrievalOf(manifest) !== 'fetched-at-build') return []
  mkdirSync(join(cache, provider), { recursive: true })
  const results = await Promise.all(
    manifest.files.map(async ({ file, url, sha256: pinned }) => {
      const path = pinnedFilePath(provider, file, manifest, root, cache)
      if (existsSync(path) && sha256(readFileSync(path)) === pinned) return []
      const bytes = await download(url)
      const fetched = sha256(bytes)
      if (fetched !== pinned) return [{ file, url, pinned, fetched }]
      writeFileSync(path, bytes)
      return []
    })
  )
  return results.flat()
}

/** The digest of the DECODED overrides, so a comment-only edit does not stale a set. */
export const overridesDigest = (overrides: ProviderOverrides): string =>
  sha256(JSON.stringify(overrides))

export const readManifest = (provider: string, root = SOURCES_DIR): SourceManifest =>
  JSON.parse(readFileSync(join(sourceDir(provider, root), MANIFEST_FILE), 'utf8')) as SourceManifest

export const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256')
    .update(typeof bytes === 'string' ? bytes : Buffer.from(bytes))
    .digest('hex')

/** Parse a pinned spec file by its extension. */
export const parseSpec = (file: string, text: string): Readonly<Record<string, unknown>> =>
  (file.endsWith('.json') ? JSON.parse(text) : Bun.YAML.parse(text)) as Readonly<
    Record<string, unknown>
  >

const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * What keeps a manifest from pinning its provider's files, given the overrides
 * beside it. Read before anything trusts the manifest: on a clone that fetched
 * nothing the pins are all there is, so a missing, malformed or contradicted
 * one is a finding and never a default. Pure.
 */
export const pinProblems = (
  provider: string,
  manifest: unknown,
  sources: ProviderOverrides['sources']
): readonly string[] => {
  const {
    provider: named,
    files,
    retrieval,
  } = (typeof manifest === 'object' && manifest !== null ? manifest : {}) as Readonly<
    Record<string, unknown>
  >
  const rows = (Array.isArray(files) ? files : []) as readonly Readonly<Record<string, unknown>>[]
  return [
    ...(named === provider
      ? []
      : [`${MANIFEST_FILE} names provider \`${String(named)}\`, not its directory`]),
    ...(retrieval === undefined || RETRIEVALS.some((known) => known === retrieval)
      ? []
      : [`${MANIFEST_FILE} states the unknown retrieval \`${String(retrieval)}\``]),
    ...sources
      .filter(({ file, url }) => !rows.some((row) => row['file'] === file && row['url'] === url))
      .map(
        ({ file }) => `${MANIFEST_FILE} does not pin \`${file}\` at the URL ${OVERRIDES_FILE} names`
      ),
    ...rows
      .filter((row) => !sources.some(({ file }) => row['file'] === file))
      .map(
        (row) =>
          `${MANIFEST_FILE} pins \`${String(row['file'])}\`, which ${OVERRIDES_FILE} does not name`
      ),
    ...rows
      .filter(({ sha256: digest }) => typeof digest !== 'string' || !SHA256_HEX.test(digest))
      .map((row) => `${MANIFEST_FILE} pins \`${String(row['file'])}\` without a sha256`),
  ]
}

/**
 * {@link pinProblems} of a provider on disk. A manifest or overrides file that
 * does not read is a problem too, and so is a `committed` file that is absent.
 */
export const readPinProblems = (provider: string, root = SOURCES_DIR): readonly string[] => {
  try {
    const manifest = readManifest(provider, root)
    const problems = pinProblems(provider, manifest, readOverrides(provider, root).sources)
    if (problems.length > 0 || retrievalOf(manifest) !== 'committed') return problems
    return manifest.files
      .filter(({ file }) => !existsSync(join(sourceDir(provider, root), file)))
      .map(({ file }) => `${MANIFEST_FILE} pins \`${file}\` as committed, and it is not there`)
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** The licences a spec states in `info.license`, plus the one the overrides record. */
export const statedLicences = (
  specs: readonly { readonly file: string; readonly doc: Readonly<Record<string, unknown>> }[],
  overrides: ProviderOverrides
): readonly StatedLicence[] => {
  const fromSpecs = specs.flatMap(({ file, doc }) => {
    const info = doc['info'] as { readonly license?: { name?: unknown; url?: unknown } } | undefined
    const name = info?.license?.name
    if (typeof name !== 'string' || name.trim() === '') return []
    const url = info?.license?.url
    return [{ where: `${file} info.license`, name, ...(typeof url === 'string' ? { url } : {}) }]
  })
  const declared =
    overrides.licence === undefined
      ? []
      : [{ where: OVERRIDES_FILE, name: overrides.licence.name, url: overrides.licence.url }]
  const unique = new Map(
    [...fromSpecs, ...declared].map((licence) => [`${licence.where}|${licence.name}`, licence])
  )
  return [...unique.values()]
}

// =============================================================================
// The operation set
// =============================================================================

/**
 * One provider's generated operations — the file the binary ships. Every
 * operation is a `ConnectionOperation` exactly as an operator would write it;
 * everything else is provenance and grouping, read by the manual and by
 * `library add`, never installed.
 */
export interface OperationSet {
  readonly format: number
  readonly provider: string
  readonly title: string
  readonly docsUrl: string
  readonly baseUrl?: string
  readonly auth?: ProviderOverrides['auth']
  readonly rateLimit?: ProviderOverrides['rateLimit']
  readonly source: {
    readonly fetchedOn: string
    readonly licence: readonly StatedLicence[]
    readonly files: readonly { readonly url: string; readonly sha256: string }[]
    /** {@link LIBRARY_GENERATOR_VERSION} when the set was written. */
    readonly generator: number
    /** {@link overridesDigest} of the overrides the set was generated with. */
    readonly overrides: string
  }
  /** Group → operation names, both sorted. */
  readonly groups: Readonly<Record<string, readonly string[]>>
  /** Sorted by name. */
  readonly operations: readonly GeneratedOperation[]
}

export interface GeneratedProvider {
  readonly set: OperationSet
  readonly skipped: readonly SkippedOperation[]
  /** The pinned files whose bytes no longer match the manifest. */
  readonly shaMismatches: readonly string[]
}

/**
 * Generate one provider from its pinned source. Pure apart from reading the
 * pinned files, so the generator and the drift gate produce the same object.
 */
export const generateProvider = (
  provider: string,
  root = SOURCES_DIR,
  cache = CACHE_DIR
): GeneratedProvider => {
  const overrides = readOverrides(provider, root)
  const manifest = readManifest(provider, root)
  const specs = overrides.sources.map(({ file }) => {
    const bytes = readFileSync(pinnedFilePath(provider, file, manifest, root, cache))
    return { file, bytes, doc: parseSpec(file, bytes.toString('utf8')) }
  })
  const shaMismatches = specs
    .filter(
      ({ file, bytes }) => manifest.files.find((f) => f.file === file)?.sha256 !== sha256(bytes)
    )
    .map(({ file }) => file)
  const options = {
    ...(overrides.rename === undefined ? {} : { rename: overrides.rename }),
    ...(overrides.exclude === undefined ? {} : { exclude: overrides.exclude }),
    ...(overrides.includePaths === undefined ? {} : { includePaths: overrides.includePaths }),
    ...(overrides.includeTags === undefined ? {} : { includeTags: overrides.includeTags }),
    ...(overrides.dropHeaders === undefined ? {} : { dropHeaders: overrides.dropHeaders }),
    ...(overrides.groupByPath === undefined ? {} : { groupByPath: overrides.groupByPath }),
    ...(overrides.pagination === undefined ? {} : { pagination: overrides.pagination }),
    ...(overrides.operationIdStrip === undefined
      ? {}
      : { operationIdStrip: overrides.operationIdStrip }),
    ...(overrides.stripPathPrefix === undefined
      ? {}
      : { stripPathPrefix: overrides.stripPathPrefix }),
    ...(overrides.ignoreOperationIds === undefined
      ? {}
      : { ignoreOperationIds: overrides.ignoreOperationIds }),
  }
  const results = specs.map(({ file, doc }) => {
    try {
      return normaliseSpec(doc, options)
    } catch (error) {
      throw new Error(
        `${provider}/${file}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  })
  const normalised = results.flatMap((result, index) =>
    overrides.groupBySourceFile === true
      ? result.operations.map((item) => ({
          ...item,
          groups: [(specs[index]?.file ?? '').replace(/\.(json|ya?ml)$/, '')],
        }))
      : result.operations
  )
  const names = normalised.map(({ operation }) => operation.name)
  const duplicate = names.find((name, index) => names.indexOf(name) !== index)
  if (duplicate !== undefined) {
    throw new Error(
      `${provider}: operation \`${duplicate}\` is generated by two pinned files — add a rename override`
    )
  }
  const groups = normalised
    .flatMap(({ operation, groups: of }) => of.map((group) => [group, operation.name] as const))
    .reduce<Readonly<Record<string, readonly string[]>>>(
      (acc, [group, name]) => ({ ...acc, [group]: [...(acc[group] ?? []), name] }),
      {}
    )
  const sortedGroups = Object.fromEntries(
    Object.keys(groups)
      .sort()
      .map((group) => [group, [...(groups[group] ?? [])].sort()])
  )
  const baseUrl = overrides.baseUrl ?? results.find((result) => result.serverUrl)?.serverUrl
  const set: OperationSet = {
    format: OPERATION_SET_FORMAT,
    provider,
    title: overrides.title,
    docsUrl: overrides.docsUrl,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(overrides.auth === undefined ? {} : { auth: overrides.auth }),
    ...(overrides.rateLimit === undefined ? {} : { rateLimit: overrides.rateLimit }),
    source: {
      fetchedOn: manifest.fetchedOn,
      licence: manifest.licence,
      files: manifest.files.map(({ url, sha256: digest }) => ({ url, sha256: digest })),
      generator: LIBRARY_GENERATOR_VERSION,
      overrides: overridesDigest(overrides),
    },
    groups: sortedGroups,
    operations: [...normalised.map(({ operation }) => operation)].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    ),
  }
  return { set, skipped: results.flatMap((result) => result.skipped), shaMismatches }
}

// =============================================================================
// Serialisation
// =============================================================================

/** The canonical JSON text of a set — what the drift gate compares byte for byte. */
export const serialiseSet = (set: OperationSet): string => `${JSON.stringify(set)}\n`

/**
 * Gzip with a fixed header. The OS byte of a gzip header records the platform
 * that wrote it, so it is pinned to 255 ("unknown") here; the gate nonetheless
 * compares the DECOMPRESSED text, because two zlib builds may legitimately emit
 * different deflate streams for the same input.
 */
export const compressSet = (text: string): Uint8Array => {
  const bytes = Bun.gzipSync(new TextEncoder().encode(text), { level: 9 })
  const pinned = new Uint8Array(bytes)
  pinned.set([255], 9)
  return pinned
}

export const decompressSet = (bytes: Uint8Array): string =>
  new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(bytes)))

/** Provider → the sha256 of its set's decompressed text, as the generator last wrote it. */
export type SetDigests = Readonly<Record<string, string>>

export const readSetDigests = (path = join(REPO_ROOT, SET_DIGESTS_PATH)): SetDigests =>
  existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as { readonly sets: SetDigests }).sets
    : {}

/** Record the digests of the sets just written, keeping the others that are still pinned. */
export const writeSetDigests = (
  written: SetDigests,
  pinned: readonly string[] = pinnedProviders(),
  path = join(REPO_ROOT, SET_DIGESTS_PATH)
): void => {
  const merged = { ...readSetDigests(path), ...written }
  const sets = Object.fromEntries(
    pinned.flatMap((provider) =>
      merged[provider] === undefined ? [] : [[provider, merged[provider]]]
    )
  )
  const $comment = [
    'The sha256 of the decompressed text of each set in `src/library/generated/`.',
    'Written by `bun run build:library-operations`, never by hand.',
    'Held by scripts/drift/check-library-operations.ts.',
  ]
  writeFileSync(path, `${JSON.stringify({ $comment, sets }, undefined, 2)}\n`)
}

// =============================================================================
// Size budget — read by `Library Operations` and `Performance Budget Drift`
// =============================================================================

/**
 * Ceilings on what the operation sets add to the binary, compressed. Every set
 * is embedded in full into every compiled binary whether or not an operator
 * ever installs one of its operations, so the total is binary weight every
 * self-hoster pays. One provider past its ceiling is almost always a curated
 * subset that stopped being curated.
 */
export const OPERATION_SET_BUDGET_BYTES = 300_000
export const OPERATION_SETS_TOTAL_BUDGET_BYTES = 1_500_000

/** The committed operation sets and their compressed sizes, sorted by provider. */
export const operationSetSizes = (
  root = GENERATED_DIR
): readonly { readonly provider: string; readonly bytes: number }[] =>
  existsSync(root)
    ? readdirSync(root)
        .filter((name) => name.endsWith(GENERATED_EXTENSION))
        .sort()
        .map((name) => ({
          provider: name.slice(0, -GENERATED_EXTENSION.length),
          bytes: statSync(join(root, name)).size,
        }))
    : []

/** Human-readable findings for any set, or the total, over its ceiling. */
export const operationSetBudgetFindings = (
  sizes: readonly { readonly provider: string; readonly bytes: number }[]
): readonly string[] => {
  const total = sizes.reduce((sum, { bytes }) => sum + bytes, 0)
  return [
    ...sizes
      .filter(({ bytes }) => bytes > OPERATION_SET_BUDGET_BYTES)
      .map(
        ({ provider, bytes }) =>
          `${provider}: ${bytes} bytes compressed, over the ${OPERATION_SET_BUDGET_BYTES}-byte per-provider ceiling`
      ),
    ...(total > OPERATION_SETS_TOTAL_BUDGET_BYTES
      ? [
          `all sets: ${total} bytes compressed, over the ${OPERATION_SETS_TOTAL_BUDGET_BYTES}-byte total ceiling`,
        ]
      : []),
  ]
}
