#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Design Adapter Contract Drift — the design-system bundle's provider adapters
 * (ADR-022 A11, and A12 for import) are tested against pinned samples of each
 * provider's format, under `scripts/baselines/design-system-adapters/`. This
 * gate holds that tree to its own manifests, on the Shadcn Registry Drift model:
 *
 *   (1) PROVIDERS — every provider in `REQUIRED_PROVIDERS` has at least one
 *                   `<provider>/<version>/` folder, so deleting a folder is a
 *                   finding rather than a quieter gate.
 *   (2) MANIFEST  — every version folder has a `manifest.json` that names a
 *                   provider, a version, a `YYYY-MM-DD` retrieval date, what it
 *                   pins, at least one source URL, and a row per file.
 *   (3) BYTES     — every listed file exists and its bytes and sha256 equal its
 *                   row. A hand edit of a pinned sample fails here.
 *   (4) LISTED    — every file in a version folder is listed. An unlisted file
 *                   is a contract nobody recorded the source of.
 *   (5) PLACED    — nothing sits directly under the root but `README.md`, and
 *                   nothing sits directly under a provider folder.
 *   (6) LICENCE   — a copied file (`upstream-verbatim`, `transcribed`, `derived`)
 *                   states the licence that lets us redistribute it and where its
 *                   terms are. A provider's documentation has none: our own facts
 *                   and samples stand in for it.
 *
 * No ignore list and no `--update` flag: a re-pull rewrites the folder's
 * manifest in the same commit, as the tree's README says. A gate that can
 * rewrite what it compares against can be talked out of a finding.
 *
 * Fails CLOSED when the root is missing: an absent tree is a deletion, not a
 * not-yet.
 *
 * Skip flag: `--skip-design-adapter-contract-drift`.
 * Exit code: 0 when the tree agrees with its manifests, 1 otherwise.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

/** Repo-relative root of the pinned contracts. */
export const CONTRACTS_DIR = 'scripts/baselines/design-system-adapters'

/**
 * The providers the adapters target. One folder each, at least. The first five are the token
 * adapters (ADR-022 A11); then the page adapters' contracts, pinned before any adapter code
 * (`<provider>/<version>/facts.md` holds each fact's verdict): three round-trip design tools and
 * four import-only migration sources. `airtable-interfaces` holds the reasons that import is
 * DEFERRED, so the decision stays documented.
 */
export const REQUIRED_PROVIDERS: readonly string[] = [
  'claude-design',
  'figma-dtcg',
  'tokens-studio',
  'style-dictionary',
  'dtcg',
  'claude-design-canvas',
  'penpot',
  'figma-plugin',
  'webflow',
  'retool',
  'notion',
  'airtable-interfaces',
]

/** How a pinned file came to be (the tree's README defines each). */
export const ORIGINS: readonly string[] = [
  'upstream-verbatim',
  'transcribed',
  'derived',
  'authored',
]

/** Origins whose bytes are somebody else's text: copied only under a licence that allows it. */
const COPIED_ORIGINS: ReadonlySet<string> = new Set(['upstream-verbatim', 'transcribed', 'derived'])

/** A file that IS a licence or a notice carries its own terms. */
const LICENCE_FILE = /(?:^|\/)(?:LICEN[CS]E|NOTICE)[^/]*$/

export interface LicensedRow {
  readonly path: string
  readonly origin: string
  /** SPDX expression of the licence that allows the copy. */
  readonly licence?: string
  /** The pinned file, or the place, that carries that licence's terms. */
  readonly licenceNotice?: string
}

/**
 * Why a copied file may not stay as its row describes it, or `undefined`. A
 * notice named as a `.txt` file must be pinned beside the copy, because every
 * licence met here asks for its terms to travel with it. Pure.
 */
export const licenceProblem = (
  row: LicensedRow,
  listed: ReadonlySet<string>
): string | undefined => {
  if (!COPIED_ORIGINS.has(row.origin)) return undefined
  if ((row.licence ?? '').trim() === '') {
    return `is ${row.origin} and states no \`licence\` that lets us redistribute it: write our own sample or fact instead`
  }
  if (LICENCE_FILE.test(row.path)) return undefined
  const notice = (row.licenceNotice ?? '').trim()
  if (notice === '') return `states ${row.licence} and no \`licenceNotice\` carrying its terms`
  return /^\S+\.txt$/.test(notice) && !listed.has(notice)
    ? `names ${notice} as its licence notice, which is not pinned`
    : undefined
}

export interface ContractFileRow extends LicensedRow {
  readonly bytes: number
  readonly sha256: string
}

export interface ContractFolder {
  /** `<provider>/<version>`. */
  readonly id: string
  /** The parsed manifest rows, or the reason it could not be read. */
  readonly rows: readonly ContractFileRow[] | undefined
  readonly manifestError?: string
  /** path → { bytes, sha256 } of every file on disk except `manifest.json`. */
  readonly onDisk: ReadonlyMap<string, { readonly bytes: number; readonly sha256: string }>
}

export interface ContractsInput {
  readonly rootPresent: boolean
  readonly folders: readonly ContractFolder[]
  /** Files that sit where no file may (root other than README.md, or a provider folder). */
  readonly misplaced: readonly string[]
}

export const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex')

const nonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

/** Parse and validate one manifest. Throws with the first reason it is unusable. Pure. */
export const parseContractManifest = (raw: unknown): readonly ContractFileRow[] => {
  if (raw === null || typeof raw !== 'object') throw new Error('manifest is not an object')
  const record = raw as Record<string, unknown>
  for (const key of ['provider', 'version', 'pins'] as const) {
    if (!nonEmptyString(record[key])) throw new Error(`manifest has no non-empty \`${key}\``)
  }
  if (typeof record['retrieved'] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record['retrieved'])) {
    throw new Error('manifest `retrieved` is not a YYYY-MM-DD date')
  }
  const { sources, files } = record
  if (
    !Array.isArray(sources) ||
    sources.length === 0 ||
    !sources.every((s: unknown) => nonEmptyString((s as Record<string, unknown> | null)?.['url']))
  ) {
    throw new Error('manifest needs a non-empty `sources` array, each with a `url`')
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('manifest has no non-empty `files` array')
  }
  return files.map((entry: unknown, index): ContractFileRow => {
    const e = (entry ?? {}) as Record<string, unknown>
    const { path, origin, bytes, sha256: hash, licence, licenceNotice } = e
    if (
      !nonEmptyString(path) ||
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
}

export const evaluateDesignAdapterContractDrift = (input: ContractsInput): DriftOutcome => {
  if (!input.rootPresent) {
    return {
      ok: false,
      report: [
        `Design adapter contract drift: ${CONTRACTS_DIR}/ is missing.`,
        '',
        '  The pinned provider contracts landed with this gate; an absent tree is a deletion.',
      ].join('\n'),
    }
  }

  const findings: string[] = []
  const present = new Set(input.folders.map((folder) => folder.id.split('/')[0]))
  for (const provider of REQUIRED_PROVIDERS) {
    if (!present.has(provider)) {
      findings.push(`  (1) PROVIDERS: no ${CONTRACTS_DIR}/${provider}/<version>/ folder.`)
    }
  }
  for (const file of input.misplaced) {
    findings.push(
      `  (5) PLACED: ${CONTRACTS_DIR}/${file} sits outside a <provider>/<version>/ folder.`
    )
  }

  for (const folder of input.folders) {
    const at = `${CONTRACTS_DIR}/${folder.id}`
    if (folder.rows === undefined) {
      findings.push(`  (2) MANIFEST: ${at}/manifest.json — ${folder.manifestError ?? 'missing'}.`)
      continue
    }
    const listed = new Set(folder.rows.map((row) => row.path))
    for (const row of folder.rows) {
      const actual = folder.onDisk.get(row.path)
      if (actual === undefined) {
        findings.push(`  (3) BYTES: ${at}/${row.path} is listed but MISSING.`)
      } else if (actual.sha256 !== row.sha256 || actual.bytes !== row.bytes) {
        findings.push(
          `  (3) BYTES: ${at}/${row.path} is ${actual.bytes} B, sha256 ${actual.sha256.slice(0, 12)}… ≠ ` +
            `manifest ${row.bytes} B, ${row.sha256.slice(0, 12)}… — a pinned sample was edited.`
        )
      }
      const unlicensed = licenceProblem(row, listed)
      if (unlicensed !== undefined) {
        findings.push(`  (6) LICENCE: ${at}/${row.path} ${unlicensed}.`)
      }
    }
    for (const path of folder.onDisk.keys()) {
      if (!listed.has(path)) {
        findings.push(`  (4) LISTED: ${at}/${path} is on disk but has no manifest row.`)
      }
    }
  }

  if (findings.length === 0) {
    const files = input.folders.reduce((sum, folder) => sum + (folder.rows?.length ?? 0), 0)
    return {
      ok: true,
      report:
        `Design adapter contracts agree: ${input.folders.length} folder(s) across ` +
        `${present.size} provider(s), ${files} file(s) hashed.`,
    }
  }
  return {
    ok: false,
    report: [
      `Design adapter contract drift: ${findings.length} finding(s).`,
      '',
      ...findings,
      '',
      '  These are pinned provider samples. A provider changing its format is a NEW',
      `  <provider>/<version>/ folder with its own manifest (${CONTRACTS_DIR}/README.md).`,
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

const readFolder = (versionDir: string, id: string): ContractFolder => {
  const onDisk = new Map(
    walkFiles(versionDir)
      .map((full) => [relative(versionDir, full).split('\\').join('/'), full] as const)
      .filter(([path]) => path !== 'manifest.json')
      .map(([path, full]) => {
        const bytes = readFileSync(full)
        return [path, { bytes: bytes.length, sha256: sha256(bytes) }] as const
      })
  )
  const manifestPath = join(versionDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { id, rows: undefined, manifestError: 'missing', onDisk }
  try {
    return {
      id,
      rows: parseContractManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))),
      onDisk,
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { id, rows: undefined, manifestError: reason, onDisk }
  }
}

/** Read every input under `root` (the repository root, or a fixture root in the test). */
export const collectContractsInput = (root: string): ContractsInput => {
  const base = join(root, CONTRACTS_DIR)
  if (!isDir(base)) return { rootPresent: false, folders: [], misplaced: [] }
  const top = readdirSync(base, { withFileTypes: true })
  const misplaced = top.filter((e) => !e.isDirectory() && e.name !== 'README.md').map((e) => e.name)
  const folders = top
    .filter((e) => e.isDirectory())
    .flatMap((provider) => {
      const providerDir = join(base, provider.name)
      const children = readdirSync(providerDir, { withFileTypes: true })
      misplaced.push(
        ...children.filter((c) => !c.isDirectory()).map((c) => `${provider.name}/${c.name}`)
      )
      return children
        .filter((c) => c.isDirectory())
        .map((version) =>
          readFolder(join(providerDir, version.name), `${provider.name}/${version.name}`)
        )
    })
  return { rootPresent: true, folders, misplaced }
}

export const runDesignAdapterContractDrift = (
  root: string = resolve(import.meta.dir, '..', '..')
): DriftOutcome => evaluateDesignAdapterContractDrift(collectContractsInput(root))

if (import.meta.main) {
  const outcome = runDesignAdapterContractDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
