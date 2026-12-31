#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Library Entry Validity — every entry `sovrium library` ships keeps the
 * promise it makes: install this and it works on this binary.
 *
 * An entry is a promise made BY SOVRIUM, not by the operator, so a broken one
 * is worse than a missing one — nobody suspects a piece the platform itself
 * handed them. Each assertion below closes a failure that is silent everywhere
 * else:
 *
 *   1. **decodes** — the fragment, built with its defaults, decodes inside a
 *      minimal synthetic app through the same `decodeAppConfigObject` that
 *      `sovrium library add` and `sovrium validate` run. A schema change that
 *      leaves an entry un-installable fails here, not at a user's `add`.
 *      `defineLibraryEntry` types `build` against `AppEncoded`, but a type
 *      says nothing about cross-references (a form trigger naming a form) or
 *      about the refinements the decoder applies.
 *   2. **requires** — every id in `requires` names a catalogued entry.
 *   3. **env** — every `$env.X` the fragment reads is listed in `env`, and every
 *      name in `env` is read. The first omission leaves `.env.example` short and
 *      the connection fails at first use with a provider-side 401; the second
 *      asks the operator for a secret nothing uses.
 *   4. **article** — the manual's `library` section, rendered by the same
 *      `buildLibraryManual` `sovrium docs` calls, carries a non-empty article
 *      at the address `library show` prints.
 *   5. **public prose** — no internal reference in anything the entry ships
 *      (its prose AND its fragment), judged by `INTERNAL_REFERENCE`, the pattern
 *      the manual is held to.
 *   6. **names only** — an entry with a provider carries no logo, icon or image
 *      reference, and the library tree holds nothing but TypeScript: a brand
 *      asset shipped without a licence is the failure.
 *   7. **provenance** — every connection and recipe names its provider's
 *      documentation over https and a real `verifiedOn` date.
 *
 * And one REPORT-ONLY line: entries whose `verifiedOn` is older than
 * {@link STALENESS_DAYS} days. Provider APIs drift; an old date is a reason to
 * re-check, never a build failure, because nothing about the entry changed.
 *
 * WHY IT IMPORTS THE CATALOGUE RATHER THAN PARSING IT
 * ---------------------------------------------------
 * The same rule as Kit Stamp Drift: parse when the literal is COMPLETE, import
 * when it is AGGREGATED. An entry's fragment is not a literal — it is the
 * return value of `build`, with parameters spliced in — so only calling `build`
 * says what `add` would write. And the catalogue's literal-`import()` list is
 * exactly what the compiled binary bundles, so walking `loadCatalogue()` walks
 * what users get.
 *
 * THE CENSUS IS LOAD-BEARING
 * --------------------------
 * The standalone run prints `walked N entries`, and
 * `CLI-LIBRARY-CATALOGUE-004` compares N with the count
 * `sovrium library list --format json` prints. A gate that walked nothing
 * passes; that comparison is what makes a green here mean something.
 */

import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { buildLibraryManual } from '@/cli/commands/library/docs'
import { printJournal, printStderr } from '@/infrastructure/logging/cli-output'
import { expectedTables } from '@/library/manifest/define'
import { runCanaries } from '../lib/drift/canaries'
import { assertFloor } from '../lib/drift/floors'
import { entriesNoun, formatReport } from '../lib/drift/library-entries-report'
import { ENV_READ, probeApp, probeParams, stringsOf } from '../lib/drift/library-probe'
import { INTERNAL_REFERENCE } from '../lib/public-prose-references'
import { scopeNote } from '../lib/tool-output'
import type { Canary } from '../lib/drift/canaries'
import type { CatalogueHelpers } from '../lib/drift/library-probe'
import type { DriftOutcome } from '../lib/drift-types'
import type { LibraryEntry } from '@/library/manifest/define'

// The probe moved to its own module; its two exports stay reachable here.
export { probeApp, probeParams }

const CHECK = 'check-library-entries'
const TAG = 'library-entries'

/** A `verifiedOn` older than this is REPORTED as stale, never failed. */
export const STALENESS_DAYS = 365

// =============================================================================
// Floors
// =============================================================================

/**
 * ANTI-VACUITY, each on a population that only grows as the catalogue grows.
 *
 * Entries walked: 4 today (one block, two connections, one recipe). The floor
 * is 3 rather than 4 so that retiring one entry deliberately does not need a
 * floor edit, while a loader list that stopped resolving — the catalogue
 * returning `[]` — cannot pass.
 */
const MIN_WALKED_ENTRIES = 3

/**
 * `$env.` reads across the whole catalogue: 3 today (Brevo's key, Qonto's login
 * and secret). Assertion 3 reconciles reads with declarations, so a scanner
 * blind to `$env.` would find every `env` list "unused" — loud — but a scanner
 * blind to BOTH sides would pass. This floor catches the second.
 */
const MIN_ENV_READS = 2

/** Prose strings scanned for internal references: 98 today (entry prose plus every fragment string). */
const MIN_PROSE_STRINGS = 60

// =============================================================================
// Detector
// =============================================================================

export type FindingRule =
  | 'decodes'
  | 'requires'
  | 'env-unlisted'
  | 'env-unread'
  | 'article'
  | 'public-prose'
  | 'names-only'
  | 'provenance'

export interface Finding {
  /** `connection/qonto`, or a repo-relative path for a stray file. */
  readonly entry: string
  readonly rule: FindingRule
  readonly detail: string
}

export interface StaleEntry {
  readonly entry: string
  readonly verifiedOn: string
  readonly days: number
}

export interface LibraryAuditResult {
  readonly findings: readonly Finding[]
  readonly stale: readonly StaleEntry[]
  readonly walked: number
  readonly envReads: number
  readonly proseStrings: number
}
/** An image or brand-asset reference inside a string. */
const IMAGE_REFERENCE = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?)(?:[?#]|$)|^data:image\//i

/** A config key whose only purpose is to carry artwork. */
const ARTWORK_KEY = /^(?:logo|icon|image|avatar|favicon|brandmark)$/i

/** {@link INTERNAL_REFERENCE}, reading every occurrence of a string. */
const EVERY_REFERENCE = new RegExp(INTERNAL_REFERENCE.source, 'g')

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
/** Every object key in a value. */
const keysOf = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  if (value !== null && typeof value === 'object')
    return Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)])
  return []
}

/** The prose an entry publishes into the manual and `library show`. */
const proseOf = (entry: LibraryEntry): readonly string[] => [
  entry.title,
  entry.category,
  entry.description,
  ...entry.tags,
  ...entry.notes,
  ...entry.params.flatMap((param) => [param.name, param.description]),
  ...(entry.provider === undefined ? [] : [entry.provider.name, entry.provider.docsUrl]),
]

const daysBetween = (from: string, now: Date): number =>
  Math.floor((now.getTime() - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

const isRealDate = (value: string): boolean =>
  ISO_DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

const auditOne = (
  catalogue: CatalogueHelpers,
  entry: LibraryEntry,
  entries: readonly LibraryEntry[],
  articles: ReadonlyMap<string, string>,
  now: Date
): {
  readonly findings: readonly Finding[]
  readonly stale: readonly StaleEntry[]
  readonly envReads: number
  readonly proseStrings: number
} => {
  const id = catalogue.libraryEntryId(entry)
  const finding = (rule: FindingRule, detail: string): Finding => ({ entry: id, rule, detail })
  const ids = new Set(entries.map((candidate) => catalogue.libraryEntryId(candidate)))

  const built = (() => {
    try {
      return { fragment: entry.build({ name: entry.slug, params: probeParams(entry) }) as unknown }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  })()
  if ('error' in built)
    return {
      findings: [finding('decodes', `build() threw with its defaults: ${built.error}`)],
      stale: [],
      envReads: 0,
      proseStrings: 0,
    }
  const { fragment } = built

  // 1. decodes
  const decoded = decodeAppConfigObject(probeApp(catalogue, entry, entries))
  const decodeFindings = decoded.valid
    ? []
    : [
        finding(
          'decodes',
          `its fragment, built with its defaults, does not decode inside a minimal app: ${decoded.errors.join('; ')}`
        ),
      ]

  // 2. requires
  const requireFindings = entry.requires
    .filter((required) => !ids.has(required))
    .map((required) => finding('requires', `requires \`${required}\`, which is not catalogued`))

  // 3. env
  const fragmentStrings = stringsOf(fragment)
  const reads = new Set(
    fragmentStrings.flatMap(({ value }) => [...value.matchAll(ENV_READ)].map((m) => m[1] ?? ''))
  )
  const declared = new Set(entry.env)
  const envFindings = [
    ...[...reads]
      .filter((name) => !declared.has(name))
      .map((name) =>
        finding('env-unlisted', `its fragment reads \`$env.${name}\`, which \`env\` does not list`)
      ),
    ...[...declared]
      .filter((name) => !reads.has(name))
      .map((name) =>
        finding('env-unread', `\`env\` lists \`${name}\`, which its fragment never reads`)
      ),
  ]

  // 4. article
  const article = articles.get(`${entry.kind}-${entry.slug}`)
  const articleFindings =
    article === undefined || article.trim() === ''
      ? [finding('article', `no article at \`library/${entry.kind}-${entry.slug}\` in the manual`)]
      : []

  // 5. public prose — the entry's own prose and everything its fragment ships
  const prose = [...proseOf(entry), ...fragmentStrings.map(({ value }) => value)]
  const proseFindings = [
    ...[...new Set(prose.flatMap((text) => text.match(EVERY_REFERENCE) ?? []))].map((reference) =>
      finding('public-prose', `ships the internal reference \`${reference}\``)
    ),
    // Provider names are ALLOWED here: an entry
    // names the service it integrates.
  ]

  // 6. names only
  const artworkFindings =
    entry.provider === undefined
      ? []
      : [
          ...[...prose, ...stringsOf(entry).map(({ value }) => value)]
            .filter((text) => IMAGE_REFERENCE.test(text))
            .map((text) => finding('names-only', `references artwork \`${text}\``)),
          ...keysOf(fragment)
            .filter((key) => ARTWORK_KEY.test(key))
            .map((key) => finding('names-only', `its fragment carries an artwork key \`${key}\``)),
        ]

  // 7. provenance
  const external = entry.kind === 'connection' || entry.kind === 'recipe'
  const verifiedOn = entry.provider?.verifiedOn ?? ''
  const provenanceFindings = !external
    ? []
    : [
        ...(entry.provider === undefined
          ? [finding('provenance', 'names no provider — a connection or recipe must')]
          : []),
        ...(entry.provider !== undefined && !entry.provider.docsUrl.startsWith('https://')
          ? [finding('provenance', `provider docsUrl \`${entry.provider.docsUrl}\` is not https`)]
          : []),
        ...(entry.provider !== undefined && !isRealDate(verifiedOn)
          ? [finding('provenance', `verifiedOn \`${verifiedOn}\` is not a YYYY-MM-DD date`)]
          : []),
      ]

  const age = isRealDate(verifiedOn) ? daysBetween(verifiedOn, now) : 0
  return {
    findings: [
      ...decodeFindings,
      ...requireFindings,
      ...envFindings,
      ...articleFindings,
      ...proseFindings,
      ...[...new Map(artworkFindings.map((f) => [f.detail, f])).values()],
      ...provenanceFindings,
    ],
    stale: age > STALENESS_DAYS ? [{ entry: id, verifiedOn, days: age }] : [],
    envReads: reads.size,
    proseStrings: prose.length,
  }
}

/**
 * The assertions, over a whole catalogue. `now` is a parameter so the
 * staleness line is testable and the canaries do not age.
 */
export function auditLibraryEntries(input: {
  readonly catalogue: CatalogueHelpers
  readonly entries: readonly LibraryEntry[]
  readonly now: Date
}): LibraryAuditResult {
  const manual = buildLibraryManual(input.catalogue, input.entries)
  const articles = new Map(
    manual.section.articles.map((article) => [article.slug, manual.bodies.get(article.body) ?? ''])
  )
  const duplicateIds = input.entries
    .map((entry) => input.catalogue.libraryEntryId(entry))
    .filter((id, index, all) => all.indexOf(id) !== index)
    .map((id): Finding => ({ entry: id, rule: 'requires', detail: 'is catalogued twice' }))

  const audits = input.entries.map((entry) =>
    auditOne(input.catalogue, entry, input.entries, articles, input.now)
  )
  return {
    findings: [...duplicateIds, ...audits.flatMap((audit) => audit.findings)],
    stale: audits.flatMap((audit) => audit.stale),
    walked: input.entries.length,
    envReads: audits.reduce((sum, audit) => sum + audit.envReads, 0),
    proseStrings: audits.reduce((sum, audit) => sum + audit.proseStrings, 0),
  }
}

/**
 * A generated operation set, `generated/<provider>.json.gz`. The one non-code
 * shape the tree holds: it is data the generator wrote from a pinned vendor
 * specification, and `Library Operations` owns it — reconciling it against its
 * source and its loader line, and refusing anything else in `generated/`.
 */
const isGeneratedOperationSet = (path: string): boolean =>
  /[/\\]generated[/\\][a-z][a-z0-9-]*\.json\.gz$/.test(path)

/**
 * Every file under the library tree that is not TypeScript source, a doc
 * fragment or a generated operation set.
 */
export function strayFiles(root: string, repoRoot: string): readonly Finding[] {
  const walk = (dir: string): readonly string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? walk(path) : [path]
    })
  return walk(root)
    .filter(
      (path) =>
        !path.endsWith('.ts') && !path.endsWith('.docs.md') && !isGeneratedOperationSet(path)
    )
    .map((path) => ({
      entry: relative(repoRoot, path),
      rule: 'names-only' as const,
      detail:
        'is not TypeScript — the library tree ships entries as code, and a provider is named in words, never by an asset',
    }))
}

// =============================================================================
// Canaries — the detector proves it still measures, on entries it ships
// =============================================================================

const CANARY_CATALOGUE: CatalogueHelpers = {
  LIBRARY_KINDS: ['block', 'connection', 'recipe'],
  LIBRARY_TARGET_KEY: { block: 'components', connection: 'connections', recipe: 'automations' },
  libraryEntryId: (entry) => `${entry.kind}/${entry.slug}`,
  // The real resolver, not a copy: a canary must exercise the naming the
  // catalogue ships, or a drift between the two would pass here.
  expectedTables,
}

const CANARY_NOW = new Date('2026-09-23T00:00:00Z')

const healthyConnection: LibraryEntry = {
  kind: 'connection',
  slug: 'canary-api',
  title: 'Canary API',
  category: 'testing',
  tags: ['canary'],
  description: 'Authenticated calls to a canary API with an API key.',
  notes: ['Call the API at `https://api.example.com/v1/...` from an `http` action.'],
  params: [],
  env: ['CANARY_API_KEY'],
  requires: [],
  provider: {
    name: 'Canary',
    docsUrl: 'https://docs.example.com/api',
    verifiedOn: '2026-09-01',
  },
  build: ({ name }) => ({
    name,
    type: 'apiKey',
    label: 'Canary',
    props: { key: '$env.CANARY_API_KEY', header: 'X-Api-Key' },
  }),
}

const healthyBlock: LibraryEntry = {
  kind: 'block',
  slug: 'canary-block',
  title: 'Canary block',
  category: 'testing',
  tags: ['canary'],
  description: 'A container with one heading.',
  notes: ['Place it with `component: <name>`.'],
  params: [{ name: 'headline', description: 'The heading.', type: 'string', default: 'Hello' }],
  env: [],
  requires: [],
  build: ({ name, params }) => ({
    name,
    type: 'container',
    children: [{ type: 'text', element: 'h1', content: String(params['headline'] ?? '') }],
  }),
}

/**
 * A block bound to the operator's own table: a list over the table its `table`
 * parameter names. It DECLARES that table, so the probe defines it;
 * {@link undeclaredDataBlock} is the same entry without the declaration, and
 * the decoder refuses its list over a table that does not exist.
 *
 * A block rather than a record-triggered recipe: the decoder does NOT check
 * that a `record` trigger's table exists, so a recipe canary would pass with
 * or without the declaration and prove nothing.
 */
const declaredDataBlock: LibraryEntry = {
  kind: 'block',
  slug: 'canary-list',
  title: 'Canary list',
  category: 'testing',
  tags: ['canary'],
  description: 'A list of the records of one table.',
  notes: ['Lists the records of the table you name.'],
  params: [{ name: 'table', description: 'The table to list.', type: 'string', default: 'posts' }],
  env: [],
  requires: [],
  tables: [{ param: 'table', fields: [{ name: 'title', type: 'single-line-text' }] }],
  build: ({ name, params }) => ({
    name,
    type: 'list',
    dataSource: { table: String(params['table'] ?? '') },
  }),
}

const { tables: _declared, ...undeclaredDataBlock } = declaredDataBlock

/**
 * The same block declaring fields whose types REQUIRE keys beyond a name and a
 * type — a currency code, a set of options, a related table. The declaration
 * names only the type, so the probe must complete each field from its schema,
 * or every data-bound block reading money, a status or a relation fails here.
 */
const typedDataBlock: LibraryEntry = {
  ...declaredDataBlock,
  slug: 'canary-typed-list',
  tables: [
    {
      param: 'table',
      fields: [
        { name: 'amount', type: 'currency' },
        { name: 'stage', type: 'status' },
        { name: 'kind', type: 'single-select' },
        { name: 'labels', type: 'multi-select' },
        { name: 'parent', type: 'relationship' },
      ],
    },
  ],
}

/** A variant of the healthy connection, typed loosely so a canary may break it. */
const connectionWith = (patch: Readonly<Record<string, unknown>>): LibraryEntry =>
  ({ ...healthyConnection, ...patch }) as unknown as LibraryEntry

const CANARIES: readonly Canary<readonly LibraryEntry[]>[] = [
  // ── Must flag ─────────────────────────────────────────────────────────────
  {
    name: 'a fragment the schema refuses',
    input: [
      connectionWith({
        build: ({ name }: { readonly name: string }) => ({ name, type: 'not-a-connection-type' }),
      }),
    ],
    expect: 'flag',
    why: 'The probe no longer decodes the fragment, so a schema change could leave an entry un-installable with this gate green.',
  },
  {
    name: 'a requirement that is not catalogued',
    input: [connectionWith({ requires: ['connection/absent'] })],
    expect: 'flag',
    why: 'Dangling requirements pass, so a recipe could install an automation whose connection the binary does not ship.',
  },
  {
    name: 'a `$env` read the entry does not declare',
    input: [connectionWith({ env: [] })],
    expect: 'flag',
    why: 'An undeclared secret passes, so `.env.example` would omit a variable the connection needs.',
  },
  {
    name: 'a declared variable nothing reads',
    input: [connectionWith({ env: ['CANARY_API_KEY', 'CANARY_UNUSED'] })],
    expect: 'flag',
    why: 'The reconciliation only runs in one direction.',
  },
  {
    name: 'a decision id in the notes',
    input: [connectionWith({ notes: ['Shipped under DEC-157.'] })],
    expect: 'flag',
    why: 'The internal-id detector is no longer consulted, so an id nobody can open reaches the manual.',
  },
  {
    name: 'a growth decision id in the description',
    input: [connectionWith({ description: ['Priced per GD', '080.'].join('-') })],
    expect: 'flag',
    why: 'The detector no longer knows the growth-decision family.',
  },
  {
    name: 'a self-hosted forge in a parameter description',
    input: [
      {
        ...healthyBlock,
        params: [
          {
            name: 'headline',
            // Assembled, so that this file does not spell the shape it refuses.
            description: ['See git', 'zz-canary', 'com for examples.'].join('.'),
            type: 'string',
            default: 'Hello',
          },
        ],
      },
    ],
    expect: 'flag',
    why: 'Parameter prose is no longer scanned.',
  },
  {
    name: 'a provider entry carrying a logo',
    input: [
      connectionWith({
        build: ({ name }: { readonly name: string }) => ({
          name,
          type: 'apiKey',
          label: 'Canary',
          props: { key: '$env.CANARY_API_KEY', header: 'X-Api-Key' },
          logo: 'https://cdn.example.com/canary.svg',
        }),
      }),
    ],
    expect: 'flag',
    why: 'Brand artwork could ship inside an entry without a licence.',
  },
  {
    name: 'a connection with no verification date',
    input: [
      connectionWith({
        provider: { name: 'Canary', docsUrl: 'https://docs.example.com/api', verifiedOn: '' },
      }),
    ],
    expect: 'flag',
    why: 'The staleness census would have nothing to count.',
  },
  {
    name: 'a connection whose documentation link is not https',
    input: [
      connectionWith({
        provider: {
          name: 'Canary',
          docsUrl: 'http://docs.example.com/api',
          verifiedOn: '2026-09-01',
        },
      }),
    ],
    expect: 'flag',
    why: 'The https rule is no longer read.',
  },
  {
    name: 'a data-bound block that reads a table it does not declare',
    input: [undeclaredDataBlock as LibraryEntry],
    expect: 'flag',
    why: 'The probe stands in for tables nobody declared, so an entry could read an operator table `library add` never checks for.',
  },
  // ── Must NOT flag ─────────────────────────────────────────────────────────
  {
    name: 'a data-bound block that declares the table it reads',
    input: [declaredDataBlock],
    expect: 'silent',
    why: 'Declared tables are no longer synthesised into the probe app, so every data-bound block would fail to decode.',
  },
  {
    name: 'a data-bound block declaring fields whose types require more than a name',
    input: [typedDataBlock],
    expect: 'silent',
    why: 'The table stand-in emits a bare name and type, so a declared currency, status, select or relationship field fails the decode for a key the entry never had to write.',
  },
  {
    name: 'a healthy connection and a healthy block',
    input: [healthyConnection, healthyBlock],
    expect: 'silent',
    why: 'The gate flags a catalogue satisfying every rule, so every finding it reports is noise.',
  },
  {
    name: 'a verification date two years old — stale is REPORTED, never failed',
    input: [
      connectionWith({
        provider: {
          name: 'Canary',
          docsUrl: 'https://docs.example.com/api',
          verifiedOn: '2024-09-01',
        },
      }),
    ],
    expect: 'silent',
    why: 'Staleness became a failure, so a provider nobody re-checked would break the build without anything having changed.',
  },
  {
    name: 'a provider named as an integration — allowed',
    input: [
      connectionWith({
        title: 'Business banking with Qonto (API key)',
        notes: ['Qonto reads one `Authorization` header holding the login and the secret key.'],
      }),
    ],
    expect: 'silent',
    why: 'Provider names are refused again, contrary to the rule that library entries name the service they integrate.',
  },
  {
    name: 'a block with no provider and no provenance',
    input: [healthyBlock],
    expect: 'silent',
    why: 'Provenance is demanded of blocks, which call no third party.',
  },
]

// =============================================================================
// Entry point
// =============================================================================

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The verdict and the census, for the shim that prints both. */
export async function evaluateLibraryEntries(
  now: Date = new Date()
): Promise<{ readonly outcome: DriftOutcome; readonly walked: number }> {
  runCanaries(
    CHECK,
    CANARIES,
    (entries) =>
      auditLibraryEntries({ catalogue: CANARY_CATALOGUE, entries, now: CANARY_NOW }).findings
        .length > 0
  )

  const api = await (async () => {
    try {
      return await import('@/library/manifest/catalogue')
    } catch (error) {
      throw new Error(
        `${CHECK}: the library catalogue could not be loaded — ${error instanceof Error ? error.message : String(error)}. ` +
          'Every entry is unverified while this holds; this is a broken instrument, not a clean catalogue.',
        { cause: error }
      )
    }
  })()
  const entries = await api.loadCatalogue()
  const result = auditLibraryEntries({ catalogue: api, entries, now })
  const stray = strayFiles(join(REPO_ROOT, 'src', 'library'), REPO_ROOT)
  const findings = [...result.findings, ...stray]

  assertFloor({
    check: CHECK,
    name: 'library entr(ies) walked',
    actual: result.walked,
    min: MIN_WALKED_ENTRIES,
    why: 'A catalogue whose loaders stopped resolving walks nothing, and a walk over nothing passes every assertion.',
  })
  for (const kind of api.LIBRARY_KINDS) {
    assertFloor({
      check: CHECK,
      name: `\`${kind}\` entr(ies)`,
      actual: entries.filter((entry) => entry.kind === kind).length,
      min: 1,
      why: 'Each kind installs under its own config key and is decoded against a different branch of AppSchema; a kind with no entry is a branch nobody probes.',
    })
  }
  assertFloor({
    check: CHECK,
    name: '`$env.` read(s) across the catalogue',
    actual: result.envReads,
    min: MIN_ENV_READS,
    why: 'A scanner blind to `$env.` on BOTH sides of the reconciliation reports no finding at all.',
  })
  assertFloor({
    check: CHECK,
    name: 'prose string(s) scanned for internal references',
    actual: result.proseStrings,
    min: MIN_PROSE_STRINGS,
    why: 'The public-prose assertion reports over the strings it READ, so a collector that stopped collecting passes.',
  })

  const staleIds = result.stale.map((stale) => `${stale.entry} (${stale.verifiedOn})`)
  scopeNote(
    TAG,
    `  Library Entry Validity scope — walked ${entriesNoun(result.walked)} ` +
      `(${api.LIBRARY_KINDS.map((kind) => `${entries.filter((e) => e.kind === kind).length} ${kind}`).join(', ')}), ` +
      `${result.envReads} \`$env.\` read(s), ${result.proseStrings} prose string(s). Seven assertions: ` +
      'the fragment decodes inside a minimal app, every `requires` resolves, `$env` reads and `env` ' +
      'agree both ways, the manual carries an article, the prose names nothing internal, provider ' +
      'entries carry no artwork, connections and recipes carry an https docs link and a verification ' +
      `date. ${findings.length} finding(s), which must be 0. REPORT-ONLY: ${result.stale.length} ` +
      `entr(ies) verified more than ${STALENESS_DAYS} days ago. Emptiness guarantee: floors ` +
      `(${MIN_WALKED_ENTRIES} entries / one per kind / ${MIN_ENV_READS} \`$env\` reads / ` +
      `${MIN_PROSE_STRINGS} prose strings) and ${CANARIES.length} synthetic entries, ` +
      `${CANARIES.filter((canary) => canary.expect === 'silent').length} of which must NOT flag. ` +
      'Declared tables are stood in with the keys each field type requires, read off the field ' +
      'schemas. Not covered: whether the provider API still behaves as the entry assumes ' +
      '(the staleness line is the prompt to re-check), and whether an installed fragment WORKS at ' +
      'runtime (its E2E specs own that).'
  )
  if (result.stale.length > 0)
    printJournal(
      TAG,
      `⚠ ${result.stale.length} library entr(ies) last verified more than ${STALENESS_DAYS} days ago — re-check against the provider documentation and bump verifiedOn: ${staleIds.join(', ')}`
    )

  return {
    outcome: {
      ok: findings.length === 0,
      report: findings.length === 0 ? '' : formatReport(findings),
    },
    walked: result.walked,
  }
}

export async function runLibraryEntryValidity(): Promise<DriftOutcome> {
  return (await evaluateLibraryEntries()).outcome
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const { outcome, walked } = await evaluateLibraryEntries()
    if (!outcome.ok) {
      printStderr(outcome.report)
      printStderr(`Library Entry Validity walked ${entriesNoun(walked)}.`)
      process.exit(1)
    }
    console.log(
      `✓ Library Entry Validity — walked ${entriesNoun(walked)}; every entry decodes, resolves, declares its secrets and is documented`
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`${CHECK} failed: ${message}`)
    process.exit(2)
  }
}
