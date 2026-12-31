#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Primitive Payload Ledger (ADR-045). One row per adopted library: the eager and lazy bytes its
 * marker-bearing chunks weigh in the REAL island build, against the ceilings in
 * `scripts/lib/drift/primitive-payload-ceilings.ts`.
 *
 * Three assertions per row:
 *   (a) LIVE  — some built chunk carries one of its markers (a row whose markers
 *       match nothing measures nothing and reads as protection);
 *   (b) EAGER — eager bytes ≤ `eagerBytes`;
 *   (c) LAZY  — lazy bytes ≤ `lazyBytes`.
 *
 * Eager = chunks in the static closure of `island-entry.js`, the walk Island
 * Payload Budget uses (`collectEagerClosure`, imported, never re-implemented).
 * A chunk shared by two libraries counts for each: this is a per-library
 * footprint, not a partition.
 *
 * LOUD SKIP while the table is EMPTY: no build is run and the abstention says so
 * on every run.
 *
 * Skip flag: `--skip-primitive-payload-ledger`.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { readJsChunks, type Chunk } from '../lib/drift/js-chunks'
import {
  PRIMITIVE_PAYLOAD_CEILINGS,
  type PrimitivePayloadCeiling,
} from '../lib/drift/primitive-payload-ceilings'
import { buildRuntimeAssets } from '../lib/runtime-assets'
import { printAbstention } from '../lib/tool-output'
import { collectEagerClosure } from './check-island-payload-budget'
import type { DriftOutcome } from '../lib/drift-types'

const SRC_DIR = resolve(import.meta.dir, '..', '..', 'src')

export interface LibraryMeasure {
  readonly library: string
  readonly chunks: number
  readonly eagerBytes: number
  readonly lazyBytes: number
}

/** Measure one library over built chunks; `eager` names the eager closure. Pure. */
export const measureLibrary = (
  row: PrimitivePayloadCeiling,
  chunks: readonly Chunk[],
  eager: ReadonlySet<string>
): LibraryMeasure => {
  const hits = chunks.filter((chunk) => row.markers.some((marker) => chunk.source.includes(marker)))
  const sum = (inEager: boolean): number =>
    hits.filter((c) => eager.has(c.name) === inEager).reduce((total, c) => total + c.size, 0)
  return { library: row.library, chunks: hits.length, eagerBytes: sum(true), lazyBytes: sum(false) }
}

export const evaluateLedger = (
  rows: readonly PrimitivePayloadCeiling[],
  measures: readonly LibraryMeasure[]
): DriftOutcome => {
  const findings: string[] = []
  const table: string[] = []
  rows.forEach((row, index) => {
    const m = measures[index]
    if (m === undefined) return
    table.push(
      `  ${row.library.padEnd(26)} eager ${m.eagerBytes} / ${row.eagerBytes}  lazy ${m.lazyBytes} / ${row.lazyBytes}`
    )
    if (m.chunks === 0)
      findings.push(`  (a) LIVE: no built chunk carries a marker of ${row.library}.`)
    if (m.eagerBytes > row.eagerBytes) {
      findings.push(
        `  (b) EAGER: ${row.library} weighs ${m.eagerBytes} eager bytes, ceiling ${row.eagerBytes}.`
      )
    }
    if (m.lazyBytes > row.lazyBytes) {
      findings.push(
        `  (c) LAZY: ${row.library} weighs ${m.lazyBytes} lazy bytes, ceiling ${row.lazyBytes}.`
      )
    }
  })
  const head = 'Primitive payload ledger (bytes measured / ceiling):'
  if (findings.length === 0) return { ok: true, report: [head, ...table].join('\n') }
  return {
    ok: false,
    report: [head, ...table, '', `${findings.length} finding(s):`, ...findings].join('\n'),
  }
}

export const runPrimitivePayloadLedger = async (
  rows: readonly PrimitivePayloadCeiling[] = PRIMITIVE_PAYLOAD_CEILINGS
): Promise<DriftOutcome> => {
  if (rows.length === 0) {
    printAbstention(
      'primitive-payload-ledger',
      'Primitive Payload Ledger NOT EVALUATED — the ceilings table is empty (no library ' +
        'has a row), so no build was run. A row goes in ' +
        'scripts/lib/drift/primitive-payload-ceilings.ts.'
    )
    return { ok: true, report: 'Primitive payload ledger SKIPPED: the ceilings table is empty.' }
  }
  const outDir = mkdtempSync(join(tmpdir(), 'sovrium-primitive-ledger-'))
  try {
    await buildRuntimeAssets(outDir, SRC_DIR)
    const chunkDir = join(outDir, 'island-chunks')
    const eager = new Set(
      [...collectEagerClosure(join(chunkDir, 'island-entry.js'))].map((path) =>
        path.slice(chunkDir.length + 1)
      )
    )
    const chunks = readJsChunks(chunkDir)
    return evaluateLedger(
      rows,
      rows.map((row) => measureLibrary(row, chunks, eager))
    )
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const outcome = await runPrimitivePayloadLedger()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
