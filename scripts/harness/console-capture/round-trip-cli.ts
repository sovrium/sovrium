/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The process half of `round-trip.ts`: the harness steps and the `sovrium` CLI
 * calls it spawns — the `--pages` export, G5 over the bundle it wrote, and each
 * tool's null import into its own fresh copy.
 */

import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { spawn } from '../../lib/effect/command-service'
import { copyFilter } from './behaviour/host-boot'
import { fail, RunError } from './behaviour/run-output'
import {
  changedFiles,
  checkIdOrder,
  hashTree,
  importChangesOf,
  stampedIdsOf,
  toolFileOf,
  writtenBytesOf,
  type IdOrderFinding,
  type Tool,
} from './round-trip-gates'
import type { PlannedCommand, ToolImport } from './round-trip-plan'

export const TAG = 'round-trip'

export const CLI = join(REPO_ROOT, 'src', 'cli', 'index.ts')

/** A capture walks every page twice; an import or an export reads files. */
export const STEP_TIMEOUT_MS = 30 * 60_000

export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

/** The `requests N / 429s M` line a capture prints last. */
export const trafficLine = (stdout: string): string | undefined =>
  stdout
    .split('\n')
    .reverse()
    .find((line) => /^requests \d+ \/ 429s \d+/.test(line.trim()))
    ?.trim()

/** Run a planned command; a capture that fails stops the config, a gate's exit is a verdict. */
export const runCommand = (command: PlannedCommand, traffic: Record<string, string>) =>
  Effect.gen(function* () {
    printJournal(TAG, `${command.step}: ${command.argv.slice(2).join(' ')}`)
    const result = yield* spawn(command.argv, {
      cwd: REPO_ROOT,
      throwOnError: false,
      timeout: STEP_TIMEOUT_MS,
    }).pipe(Effect.mapError(fail))
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
    const line = trafficLine(result.stdout)
    if (line !== undefined) traffic[command.step] = line
    if (result.exitCode !== 0 && !command.gate)
      return yield* new RunError({
        message: `${command.step} exited ${String(result.exitCode)}`,
      })
    return result.exitCode
  })

/** `sovrium <args>` on the CLI; the JSON report a `--json` call prints, if any. */
export const sovrium = (args: readonly string[]) =>
  spawn(['bun', 'run', CLI, ...args], {
    cwd: REPO_ROOT,
    throwOnError: false,
    timeout: STEP_TIMEOUT_MS,
  }).pipe(
    Effect.mapError(fail),
    Effect.map((result) => {
      const start = result.stdout.indexOf('{')
      const json = (() => {
        if (start < 0) return undefined
        try {
          return JSON.parse(result.stdout.slice(start)) as unknown
        } catch {
          // Not a report: the caller names the exit and the output instead.
          return undefined
        }
      })()
      return { ...result, json }
    })
  )

export const exportBundle = (config: string, out: string) =>
  Effect.gen(function* () {
    const result = yield* sovrium([
      'design-system',
      config,
      '--format',
      'bundle',
      '--pages',
      '--output',
      out,
      '--force',
    ])
    if (result.exitCode !== 0)
      return yield* new RunError({
        message: `the --pages export failed: ${`${result.stdout}\n${result.stderr}`.trim().slice(-1200)}`,
      })
  })

/** G5 on every page drawing of a bundle. */
export const g5Of = (bundle: string): Readonly<Record<string, readonly IdOrderFinding[]>> => {
  const pages = join(bundle, 'pages')
  return Object.fromEntries(
    readdirSync(pages)
      .filter((f) => f.endsWith('.tree.json'))
      .sort()
      .map((file) => {
        const name = file.slice(0, -'.tree.json'.length)
        const tree = readJson<{ nodes: readonly { id: string }[] }>(join(pages, file))
        const html = readFileSync(join(pages, `${name}.page.html`), 'utf8')
        return [name, checkIdOrder(tree.nodes, stampedIdsOf(html))]
      })
  )
}

export const importArgs = (
  file: string,
  tool: Tool,
  config: string,
  leg: '--dry-run' | '--write'
) => [
  ...['design-system', 'import', file, '--pages', '--from', tool, '--config', config],
  ...[leg, '--json'],
]

/** A tool's null import, and the copy B renders from (none when not written). */
export interface NullImportLeg {
  readonly row: ToolImport
  readonly copy: string | undefined
}

const legOf = (row: ToolImport, copy?: string): NullImportLeg => ({ row, copy })

/**
 * One tool's null import: `--dry-run`, then — when the config can be copied —
 * `--write` into a FRESH copy of the config tree, so one tool's write never
 * reaches the next tool's import. Returns the copy B is rendered from.
 */
export const nullImport = (input: {
  readonly tool: Tool
  readonly bundle: string
  readonly config: string
  /** The original config directory to copy for the write leg; undefined = dry run only. */
  readonly source: string | undefined
  readonly work: string
}) =>
  Effect.gen(function* () {
    const penpotDir = join(input.bundle, 'adapters', 'penpot')
    const file = toolFileOf(
      input.bundle,
      input.tool,
      existsSync(penpotDir) ? readdirSync(penpotDir) : []
    )
    const base = { tool: input.tool, file, writtenBytes: null, changedFiles: [], pages: [] }
    if (file === undefined || !existsSync(file))
      return legOf({ ...base, dryRunChanges: [], error: 'the bundle has no file for this tool' })
    const copy = input.source === undefined ? undefined : join(input.work, input.tool, 'config')
    if (copy !== undefined && input.source !== undefined)
      cpSync(input.source, copy, { recursive: true, filter: copyFilter })
    const config = copy === undefined ? input.config : join(copy, basename(input.config))
    const dry = yield* sovrium(importArgs(file, input.tool, config, '--dry-run'))
    if (dry.json === undefined)
      return legOf({
        ...base,
        dryRunChanges: [],
        error: `--dry-run exited ${String(dry.exitCode)}: ${dry.stderr.trim().slice(-400)}`,
      })
    const dryRunChanges = importChangesOf(dry.json)
    if (copy === undefined) return legOf({ ...base, dryRunChanges })
    const before = hashTree(copy)
    const write = yield* sovrium(importArgs(file, input.tool, config, '--write'))
    const changed = changedFiles(before, hashTree(copy))
    const writtenBytes = write.json === undefined ? null : (writtenBytesOf(write.json) ?? 0)
    const row: ToolImport = {
      ...base,
      dryRunChanges,
      writtenBytes,
      changedFiles: changed,
      ...(write.json === undefined
        ? { error: `--write exited ${String(write.exitCode)}: ${write.stderr.trim().slice(-400)}` }
        : {}),
    }
    return legOf(row, copy)
  })
