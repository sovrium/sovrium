/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two answers of the `Public Content` gate that no baseline can soften.
 *
 *   - {@link HELD_AT_ZERO}: the rules that reached zero. Any finding of one
 *     fails, any baseline row for one fails, and the baseline is never written
 *     with one, so a rule that was cleaned once cannot come back through a row.
 *   - {@link publishableReport}: `bun run public:check`, "may this tree be
 *     pushed in public?". Every rule at zero, or the list of what is left, by
 *     the owner who fixes it.
 */

import { RULE_IDS, type RuleId } from './public-content-rules'
import type { Canary } from './canaries'

/** Rule → file → the lines it was found on (0 for the path, or the file as a whole). */
export type FindingsByRule = ReadonlyMap<RuleId, ReadonlyMap<string, readonly number[]>>
type RuleRows = Readonly<Record<string, Readonly<Record<string, number>>>>

/** The rules with no finding left. The gate asks for a rule's row the day it reaches zero. */
export const HELD_AT_ZERO: ReadonlySet<RuleId> = new Set<RuleId>([
  'private-host',
  'private-repository',
  'ip-address',
  'incident-id',
  'home-path',
  'mailbox-provider',
  'phone-number',
  'uk-postcode',
  'agent-memory',
  'archive-folder',
  'dated-document',
  'file-type',
  'advisory-id',
  'media-metadata',
  'company-number',
  'private-link',
  'departed-folder',
  'email-domain',
  'programme-label',
  'memory-citation',
  'mirror-wording',
  'private-record',
])

/**
 * Every way the zero rules are not at zero, one line each: a finding, a
 * baseline row, or a rule that reached zero and is not on the list yet. Pure.
 */
export const zeroRuleProblems = (
  findings: FindingsByRule,
  baseline: RuleRows,
  held: ReadonlySet<RuleId> = HELD_AT_ZERO
): readonly string[] =>
  RULE_IDS.flatMap((rule): readonly string[] => {
    const files = [...(findings.get(rule) ?? [])]
    const rows = Object.keys(baseline[rule] ?? {})
    if (!held.has(rule)) {
      return files.length === 0 && rows.length === 0
        ? [`  ${rule} reached zero: add it to HELD_AT_ZERO, so it stays there.`]
        : []
    }
    return [
      ...files.map(([path, lines]) => `  ${rule}: ${path}${placeOf(lines)}`),
      ...(rows.length > 0 ? [`  ${rule}: the baseline tolerates ${rows.length} file(s)`] : []),
    ]
  })

const placeOf = (lines: readonly number[]): string => {
  const inText = [...new Set(lines.filter((line) => line > 0))]
  return inText.length === 0 ? '' : ` (line ${inText.join(', ')})`
}

/** Who fixes a finding of a path: first match wins, the last row takes the rest. */
const OWNERS: readonly (readonly [RegExp, string])[] = [
  [/^(?:LICENSE|TRADEMARK)\.md$/, 'the maintainer (licence text)'],
  [
    /^(?:CHANGELOG|SPEC-PROGRESS)\.md$|embedded-changelog/,
    'generated: fix the source, then regenerate',
  ],
  [/^(?:README|SECURITY)\.md$|^\.claude\/skills\/recovering-a-release\//, 'release-manager'],
  [/^\.claude\/agents\//, 'agent-maintainer'],
  [/^(?:src\/(?:admin|templates)|scripts\/build\/template-sources)\//, 'product-surface-pilot'],
  [/^specs\/(?:fixtures[./]|global-)/, 'repo-toolchain-architect'],
  [
    /^(?:specs|docs\/user-stories|src\/docs)\/|\.docs\.md$|^PRODUCT\.md$|^\.claude\/skills\/writing-(?:e2e-specs|sovrium-docs)\//,
    'product-specs-architect',
  ],
  [/^(?:src|desktop\/src)\//, 'spec-implementer or codebase-refactor-auditor'],
  [/^/, 'repo-toolchain-architect'],
]

export const ownerOf = (path: string): string =>
  OWNERS.find(([pattern]) => pattern.test(path))?.[1] ?? ''

const MAX_FILES = 20

/** What stops the tree from being pushed, by owner; empty when nothing does. Pure. */
export const publishableReport = (
  findings: FindingsByRule,
  baseline: RuleRows
): readonly string[] => {
  const rows = [...findings].flatMap(([rule, byFile]) =>
    [...byFile].map(([path, lines]) => ({ rule, path, lines, owner: ownerOf(path) }))
  )
  const tolerated = Object.values(baseline).filter((byFile) => Object.keys(byFile).length > 0)
  if (rows.length === 0 && tolerated.length === 0) return []
  const owners = [...Map.groupBy(rows, (row) => row.owner)].toSorted(
    ([, a], [, b]) => a.length - b.length
  )
  return [
    `NOT publishable: ${rows.reduce((sum, row) => sum + row.lines.length, 0)} finding(s) in ` +
      `${new Set(rows.map((row) => row.path)).size} file(s).`,
    ...owners.flatMap(([owner, group]) => [
      '',
      `  ${owner}`,
      ...group
        .slice(0, MAX_FILES)
        .map((row) => `    ${row.path}${placeOf(row.lines)}  [${row.rule}]`),
      ...(group.length > MAX_FILES
        ? [`    … and ${group.length - MAX_FILES} more of these: --explain <rule> lists them all`]
        : []),
    ]),
    ...(rows.length === 0
      ? ['', '  The baseline still holds rows for findings that are gone: --update-baseline.']
      : []),
  ]
}

// ---------------------------------------------------------------------------
// Canaries: each mode must refuse, and must be able to accept
// ---------------------------------------------------------------------------

export interface ModeProbe {
  readonly mode: 'held' | 'publishable'
  readonly found: readonly RuleId[]
  readonly baseline: readonly RuleId[]
}

const PROBE_FILE = 'docs/a.md'

/** Whether one of the two modes refuses a tree with these findings and these baseline rows. */
export const classifyMode = ({ mode, found, baseline }: ModeProbe): boolean => {
  const findings: FindingsByRule = new Map(
    found.map((rule) => [rule, new Map([[PROBE_FILE, [1]]])] as const)
  )
  const rows = Object.fromEntries(baseline.map((rule) => [rule, { [PROBE_FILE]: 1 }]))
  return mode === 'publishable'
    ? publishableReport(findings, rows).length > 0
    : zeroRuleProblems(findings, rows, new Set<RuleId>(['home-path'])).some((line) =>
        line.includes('home-path')
      )
}

const probe = (
  name: string,
  expect: 'flag' | 'silent',
  input: ModeProbe,
  why: string
): Canary<ModeProbe> => ({ name, expect, input, why })

export const MODE_CANARIES: readonly Canary<ModeProbe>[] = [
  probe(
    'a finding of a zero rule that the baseline tolerates',
    'flag',
    { mode: 'held', found: ['home-path'], baseline: ['home-path'] },
    'a rule that reached zero can come back through a baseline row.'
  ),
  probe(
    'a baseline row for a zero rule, with nothing found',
    'flag',
    { mode: 'held', found: [], baseline: ['home-path'] },
    'a row written ahead of the content would let the content in.'
  ),
  probe(
    'a zero rule at zero, beside another rule that is not',
    'silent',
    { mode: 'held', found: ['private-link'], baseline: ['private-link'] },
    'the zero list fails on rules that are not on it, so no lane could pass while the rest drains.'
  ),
  probe(
    'a finding the baseline tolerates, asked whether the tree is publishable',
    'flag',
    { mode: 'publishable', found: ['private-link'], baseline: ['private-link'] },
    'the push condition reads the baseline as permission.'
  ),
  probe(
    'a clean tree with a stale baseline',
    'flag',
    { mode: 'publishable', found: [], baseline: ['private-link'] },
    'the push condition answers yes while the baseline still tolerates something.'
  ),
  probe(
    'a clean tree with an empty baseline',
    'silent',
    { mode: 'publishable', found: [], baseline: [] },
    'the push condition can never be met.'
  ),
]
