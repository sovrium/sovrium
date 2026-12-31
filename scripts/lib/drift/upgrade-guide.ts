/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The upgrade guide's removed-key tables, read section by section.
 *
 * `src/docs/guides/upgrade-rollback.md` holds the upgrade procedure; the
 * release notes live in its siblings `src/docs/guides/upgrade-*.md`, one page
 * per release or per theme of a release, each with `## Upgrading from <x.y> to
 * <x.z>` sections ({@link upgradeGuideFiles} finds them all). Each
 * section may carry tables whose header starts `Removed`: one row per removed
 * config key, its left cell the key, its right cell the replacement.
 *
 * `Config Compatibility` probes the rows of every section from the oldest
 * frozen corpus release on (ADR-039 D3). Reading only the newest section made
 * the gate fail the day a release with few removals moved the previous
 * release's rows to second place.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export interface GuideRow {
  /** The left cell, verbatim — the key a probe is filed under. */
  readonly removed: string
  /** The right cell, verbatim. */
  readonly replaceWith: string
}

/** The cells of one markdown table row, trimmed. */
const tableCells = (line: string): readonly string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())

/** The rows of every table whose header starts `Removed` in one block of markdown. */
const removedTableRows = (section: string): readonly GuideRow[] => {
  const lines = section.split('\n')
  return lines.flatMap((line, index) => {
    if (!line.trim().startsWith('|') || /^\|\s*-/.test(line.trim())) return []
    // Walk back to this table's header row.
    const header = lines
      .slice(0, index + 1)
      .reverse()
      .find((candidate, offset, reversed) => {
        const above = reversed[offset + 1]
        return candidate.trim().startsWith('|') && !(above ?? '').trim().startsWith('|')
      })
    if (header === undefined || header === line) return []
    if (!(tableCells(header)[0] ?? '').startsWith('Removed')) return []
    const [removed = '', replaceWith = ''] = tableCells(line)
    return [{ removed, replaceWith }]
  })
}

/** One `## Upgrading from <from> to <to>` section of an upgrade guide. */
export interface GuideSection {
  /** The heading, verbatim, without `## `. */
  readonly heading: string
  /** The release upgraded FROM; `undefined` when the heading names no readable version. */
  readonly from: string | undefined
  readonly rows: readonly GuideRow[]
}

/**
 * Every `## Upgrading from` section of a guide, in document order. A heading
 * whose versions do not parse keeps its rows with `from: undefined`, which
 * {@link inWindow} always admits — an unreadable heading widens the probed set,
 * it never hides a row.
 */
export const parseGuideSections = (markdown: string): readonly GuideSection[] =>
  markdown
    .split(/\n(?=## )/)
    .filter((chunk) => chunk.startsWith('## Upgrading from '))
    .map((chunk) => {
      const heading = (chunk.split('\n')[0] ?? '').slice(3).trim()
      const from = /^Upgrading from v?(\d+(?:\.\d+)*)\b/.exec(heading)?.[1]
      return { heading, from, rows: removedTableRows(chunk) }
    })

/** `0.30` → `[0, 30]`; compares release numbers part by part, a missing part reading as 0. */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  const length = Math.max(pa.length, pb.length)
  const diff = Array.from({ length }, (_, i) => (pa[i] ?? 0) - (pb[i] ?? 0)).find((d) => d !== 0)
  return diff ?? 0
}

/**
 * Is a section inside the probed window? The window opens at the OLDEST frozen
 * release: a config frozen at that version meets every removal of every upgrade
 * FROM it onward, so each of those removals must keep refusing it with its
 * replacement named. A section before the window concerns configs no corpus
 * holds. With no frozen release at all, every section is in the window.
 */
export const inWindow = (section: GuideSection, oldestFrozen: string | undefined): boolean =>
  oldestFrozen === undefined ||
  section.from === undefined ||
  compareVersions(section.from, oldestFrozen) >= 0

/**
 * The removed-key rows the gate probes: every `Removed…` table of every
 * `## Upgrading from` section in the window, across the guide AND its sibling
 * of earlier notes — so moving an older section out of the main guide to keep
 * it under its ceiling neither orphans a probe nor drops a row.
 */
export const parseGuideRows = (
  markdowns: readonly string[],
  oldestFrozen: string | undefined
): readonly GuideRow[] =>
  markdowns
    .flatMap(parseGuideSections)
    .filter((section) => inWindow(section, oldestFrozen))
    .flatMap((section) => section.rows)

/** The main guide's file name: the upgrade procedure, always read first. */
export const MAIN_UPGRADE_GUIDE = 'upgrade-rollback.md'

/**
 * The upgrade guide's pages under `guidesDir`, the main guide first, then every
 * other `upgrade-*.md` in name order. The notes are split into one page per
 * release (or per theme of one release) to keep each page small for an AI
 * reader, so a hard-coded list goes stale the day a page is split again; the
 * glob does not. Throws when the main guide is missing: every caller needs it,
 * and a glob that silently found no main guide would read as a clean tree.
 */
export const upgradeGuideFiles = (guidesDir: string): readonly string[] => {
  const names = existsSync(guidesDir)
    ? readdirSync(guidesDir).filter((name) => /^upgrade-.+\.md$/.test(name))
    : []
  if (!names.includes(MAIN_UPGRADE_GUIDE)) {
    throw new Error(
      `upgrade guide: ${join(guidesDir, MAIN_UPGRADE_GUIDE)} is missing (${names.length} other ` +
        'upgrade-*.md page(s) found). The guide was renamed or its directory moved: point ' +
        'MAIN_UPGRADE_GUIDE at the page that now holds the upgrade procedure.'
    )
  }
  return [MAIN_UPGRADE_GUIDE, ...names.filter((name) => name !== MAIN_UPGRADE_GUIDE).sort()].map(
    (name) => join(guidesDir, name)
  )
}

/** The newest `## Upgrading from` section across every page: the highest `from`. */
export const newestSection = (sections: readonly GuideSection[]): GuideSection | undefined =>
  sections.reduce<GuideSection | undefined>(
    (best, section) =>
      section.from !== undefined &&
      (best?.from === undefined || compareVersions(section.from, best.from) > 0)
        ? section
        : best,
    undefined
  )

/** Left cells that appear in more than one row — a probe key must name exactly one row. */
export const duplicateRows = (rows: readonly GuideRow[]): readonly string[] =>
  [...new Set(rows.map((row) => row.removed))].filter(
    (key) => rows.filter((row) => row.removed === key).length > 1
  )
