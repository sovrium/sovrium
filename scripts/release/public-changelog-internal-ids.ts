#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Public Changelog Internal-Id Scrub — strip ids written for a reader inside
 * the repository out of a new section of `CHANGELOG.md`.
 *
 * A section becomes the GitHub Release body and is embedded in the binary
 * (`sovrium changelog`). A commit description written for the team —
 * `(DEC-063)`, `(APP-FORMS-109)`, `PG-03 …`, `C-01 — …` — points someone who
 * only runs Sovrium at a decision record, a user story, a spec file or a batch
 * label.
 *
 * {@link scrubChangelogLine} holds the rules: a parenthetical made only of ids,
 * a leading id group before a dash, a trailing id group after one, and the
 * `(drain N)` batch counter. They are pure and idempotent.
 *
 * `generatePublicChangelog` (analyze-commits.ts) applies it to every new
 * section. An id the rules cannot place stays in the line and fails the prose
 * pre-flight of `analyze-commits.ts --dry-run`: reword the commit, or exclude it.
 */

import { INTERNAL_REFERENCE } from '../lib/public-prose-references'

/**
 * Batch labels used while draining specs in 2026 — `PG-01`…`PG-04` (pages),
 * `CA-01`, `C-01`. Two uppercase letters and two digits, so
 * {@link INTERNAL_REFERENCE} (built for three-digit ids) never saw them.
 * Changelog-only on purpose: the manual canary has no such history, and a
 * two-letter-two-digit shape is too generic to impose on free prose.
 */
const CHANGELOG_BATCH_LABEL = /\b(?:PG|CA|C)-\d{2}\b|\bAPI-\d\b/

/**
 * A spec id with NO trailing three-digit number — the family name
 * (`APP-AI-CHAT-TOOL`), or a named regression (`APP-PAGES-TWITTER-APP-REGRESSION`).
 * {@link INTERNAL_REFERENCE} requires the number, so these need a pattern of their
 * own. Anchored on the three spec-tree prefixes rather than on any hyphenated
 * capitals, because the engine's own vocabulary is full of those
 * (`X-Sovrium-Config`, `ECO_*`, `SIGUSR1`); Changelog-only, like the batch labels:
 * the manual canary is not widened.
 */
const CHANGELOG_SPEC_FAMILY = /\b(?:APP|API|CLI)-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*\b/

/** Whether a line carries an id this scrub exists to remove. */
export const hasInternalId = (line: string): boolean =>
  INTERNAL_REFERENCE.test(line) ||
  CHANGELOG_BATCH_LABEL.test(line) ||
  CHANGELOG_SPEC_FAMILY.test(line)

// ─── Generic rules ────────────────────────────────────────────────

/**
 * One id token. The alternatives, in order: a decision record; a user story;
 * a spec id (`APP-FORMS-109`, `HMAC-001`); a batch label; a regression marker
 * (`REGRESSION`, `SORT-REGRESSION`, `REGRESSIONs`, `regression`); a spec
 * family with no number (`APP-AI-CHAT-TOOL`); a pass count and the word
 * `specs` (`12/13 APP-AI-CHAT-TOOL specs`); a bare three-digit continuation
 * inside a list or range (`…-001..004,006`). The count and `specs` only ever
 * disappear as part of a group that also holds a real id.
 */
const ID_TOKEN = String.raw`(?:(?:DEC|GD)-\d{3}|US-[A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z]{2,}(?:-[A-Z0-9]+)*-\d{3}|(?:PG|CA|C)-\d{2}|(?:[A-Z]+-)*REGRESSIONs?|(?:APP|API|CLI)-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*|regression|specs|\d+/\d+|\d{3})`

/** What joins two tokens of one group: a range, a list, a `+`, a slash, a space. */
const ID_SEPARATOR = String.raw`(?:\.\.|\s*\+\s*|\s*,\s*|/|\s+)`

/** A run of id tokens. */
const ID_GROUP = `${ID_TOKEN}(?:${ID_SEPARATOR}${ID_TOKEN})*`

/** A dash separating an id group from prose: an em dash, or a spaced colon. */
const DASH = String.raw`(?:—|:)`

const PARENTHESISED_GROUP = new RegExp(String.raw`\s*\((${ID_GROUP})\)`, 'g')
const LEADING_GROUP_WITH_DASH = new RegExp(
  String.raw`^(?:(?:drain|implement)\s+)?(${ID_GROUP})\s*${DASH}\s+`
)
const LEADING_BATCH_LABELS = new RegExp(String.raw`^((?:(?:PG|CA|C)-\d{2}[/ ]?)+)\s+`)
const TRAILING_GROUP_AFTER_DASH = new RegExp(String.raw`\s+${DASH}\s+(${ID_GROUP})$`)
const DRAIN_COUNTER = /\s*\(drain \d+\)/g

/**
 * A group counts only when it holds a REAL id — a bare `(012)` or
 * `(regression)` is prose, not an internal reference.
 */
const isRealGroup = (group: string): boolean => hasInternalId(group)

const ENTRY_LINE = /^(- (?:\*\*[^*]+\*\*: )?)(.*)$/

/**
 * Apply the generic rules to one rendered line. A line that is not a changelog
 * entry (a heading, a blank, a note) comes back unchanged.
 */
export function scrubChangelogLine(line: string): string {
  const entry = ENTRY_LINE.exec(line)
  if (entry === null) return line
  const prefix = entry[1] ?? ''
  const original = entry[2] ?? ''

  const withoutParentheses = original.replace(PARENTHESISED_GROUP, (whole, group: string) =>
    isRealGroup(group) ? '' : whole
  )
  const withoutLeading = withoutParentheses
    .replace(LEADING_GROUP_WITH_DASH, (whole, group: string) => (isRealGroup(group) ? '' : whole))
    .replace(LEADING_BATCH_LABELS, '')
  const withoutTrailing = withoutLeading.replace(
    TRAILING_GROUP_AFTER_DASH,
    (whole, group: string) => (isRealGroup(group) ? '' : whole)
  )
  const description = withoutTrailing.replace(DRAIN_COUNTER, '').trim()

  // A description that was nothing but ids would render as a bare `- **x**: `.
  // Keep the original then, so the prose pre-flight reports it and the commit is
  // reworded — silently emptying an entry is worse.
  return description.length === 0 ? line : `${prefix}${description}`
}

/** Scrub every line of a changelog section (or of a whole document). */
export const scrubPublicChangelog = (document: string): string =>
  document.split('\n').map(scrubChangelogLine).join('\n')
