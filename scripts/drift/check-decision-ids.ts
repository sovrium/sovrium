#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Decision Id Drift
 *
 * `docs/user-stories/decisions.md` is an append-only ledger of `## DEC-NNN:`
 * entries, and every other document cites a decision by that number. Lanes
 * working in parallel each allocate "the next number" off their own copy of
 * the ledger, so two of them can pick the SAME one. The merge raises no
 * conflict, because the two entries land at different lines, and from then on
 * every citation of that number is ambiguous: a reader following `DEC-264`
 * cannot know which ruling was meant.
 *
 * WHAT FAILS
 * ----------
 *   1. **A duplicate heading id.** Two headings opening with the same
 *      `DEC-<id>` fail, and the report names every line. The repair is to
 *      renumber the LATER entry (and its citations in the same change), never
 *      to delete either ruling.
 *   2. **The walk floor.** Fewer than {@link MIN_DECISION_HEADINGS} headings
 *      means the heading pattern stopped matching the ledger's shape, and
 *      "no duplicates among zero headings" would read as clean for ever. The
 *      ledger is append-only, so this population only grows.
 *   3. **The canaries**, both directions, through the same function the ledger
 *      goes through.
 *
 * Only the id a heading OPENS with counts: `## DEC-273: DEC-264 executed` is
 * one heading for DEC-273 that cites DEC-264. Headings inside a fenced code
 * block are quotations, not entries. The non-numeric legacy ids
 * (`DEC-CLI-INIT-016-001`) are ids too, and are held to the same rule.
 *
 * What it does NOT check: that numbers are contiguous or ascending (gaps are
 * harmless and the ledger is newest-first), or that a citation elsewhere
 * resolves to an entry.
 *
 * Wiring: registered in the Global Drift Check gate as "Decision Id Drift"
 * (`scripts/quality/check-drift.ts`). Skip flag: `--skip-decision-ids`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The ledger, repo-relative. */
export const DECISIONS_PATH = 'docs/user-stories/decisions.md'

/** The ledger is append-only, so this can only be crossed by a broken walk. */
export const MIN_DECISION_HEADINGS = 250

/** A heading that OPENS with a decision id; the id is group 1. */
const HEADING = /^#{1,6}\s+(DEC-[0-9A-Z][0-9A-Z-]*?)(?=[:\s]|$)/

/** A CommonMark fence opener/closer: three or more backticks or tildes. */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/

export interface DecisionHeadings {
  /** Every heading id, in file order. */
  readonly count: number
  /** Each id carried by more than one heading, with its 1-based line numbers. */
  readonly duplicates: readonly { readonly id: string; readonly lines: readonly number[] }[]
}

/** Read the heading ids of a ledger and group the ones that repeat. */
export const scanDecisionHeadings = (text: string): DecisionHeadings => {
  const linesById = new Map<string, number[]>()
  let fence: string | undefined
  let count = 0
  text.split('\n').forEach((line, index) => {
    const marker = FENCE.exec(line)?.[1]
    if (marker !== undefined) {
      if (fence === undefined) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined
      return
    }
    if (fence !== undefined) return
    const id = HEADING.exec(line)?.[1]
    if (id === undefined) return
    count += 1
    linesById.set(id, [...(linesById.get(id) ?? []), index + 1])
  })
  const duplicates = [...linesById.entries()]
    .filter(([, lines]) => lines.length > 1)
    .map(([id, lines]) => ({ id, lines }))
  return { count, duplicates }
}

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'two entries share a number',
    input:
      '## DEC-301: one ruling (2026-10-06)\n\ntext\n\n## DEC-301: another ruling (2026-10-06)\n',
    expect: 'flag',
    why: 'the exact collision this check exists for is no longer seen, so a merged duplicate passes',
  },
  {
    name: 'legacy non-numeric ids collide',
    input: '## DEC-CLI-INIT-016-001: a\n\n## DEC-CLI-INIT-016-001: b\n',
    expect: 'flag',
    why: 'the heading pattern stopped reading the legacy id shape, so those entries are unguarded',
  },
  {
    name: 'a heading citing another decision',
    input: '## DEC-273: DEC-264 executed\n\n## DEC-264: Two form surfaces\n',
    expect: 'silent',
    why: 'a cited id is being read as the heading id, so every follow-up ruling reads as a collision',
  },
  {
    name: 'a heading quoted inside a fence',
    input: '## DEC-300: real\n\n```md\n## DEC-300: quoted example\n```\n',
    expect: 'silent',
    why: 'fenced quotations are counted as entries, so an entry that shows its own heading fails',
  },
  {
    name: 'distinct numbers',
    input: '## DEC-302: a\n\n## DEC-303: b\n\n### DEC-3030: c\n',
    expect: 'silent',
    why: 'the scan flags distinct ids — a prefix match, or a classifier that flags everything',
  },
]

export const runDecisionIdDrift = (
  text: string = readFileSync(join(REPO_ROOT, DECISIONS_PATH), 'utf8')
): DriftOutcome => {
  runCanaries('check-decision-ids', CANARIES, (input) => {
    return scanDecisionHeadings(input).duplicates.length > 0
  })

  const { count, duplicates } = scanDecisionHeadings(text)
  assertFloor({
    check: 'check-decision-ids',
    name: `decision heading(s) in ${DECISIONS_PATH}`,
    actual: count,
    min: MIN_DECISION_HEADINGS,
    why: 'The ledger is append-only, so a smaller reading is a heading pattern that stopped matching.',
  })

  scopeNote(
    'decision-ids',
    `Decision Id Drift scope — ${count} decision heading(s) in ${DECISIONS_PATH}, ` +
      `${duplicates.length} id(s) carried by more than one; ${canaryCensus(CANARIES)}; ` +
      'not covered: contiguity or order of the numbers, and whether a citation resolves.'
  )

  if (duplicates.length === 0) {
    return {
      ok: true,
      report: `Decision Id Drift — ${count} decision heading(s), every id unique.`,
    }
  }

  return {
    ok: false,
    report: [
      `Decision Id Drift — ${duplicates.length} decision id(s) open more than one heading in ${DECISIONS_PATH}:`,
      '',
      ...duplicates.map(({ id, lines }) => `      ${id}  lines ${lines.join(', ')}`),
      '',
      '  Two lanes allocated the same number. Renumber the LATER entry to the next free id',
      '  and update its citations in the same change; never delete either ruling. Every',
      '  citation of a shared number is ambiguous until then.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = runDecisionIdDrift()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  } catch (error: unknown) {
    printStderr(
      `check-decision-ids failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
  }
}
