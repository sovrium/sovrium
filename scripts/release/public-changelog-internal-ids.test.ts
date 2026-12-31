/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasInternalId,
  scrubChangelogLine,
  scrubPublicChangelog,
} from './public-changelog-internal-ids'

describe('scrubChangelogLine — generic rules', () => {
  test.each([
    [
      'a trailing decision record',
      '- **migrations**: make schema re-init idempotent across upgrades (DEC-063)',
      '- **migrations**: make schema re-init idempotent across upgrades',
    ],
    [
      'a trailing spec range with its regression marker',
      '- **tables**: webhook authentication (APP-TABLES-WEBHOOKS-011..018 + REGRESSION)',
      '- **tables**: webhook authentication',
    ],
    [
      'a spec list with commas and a second prefix',
      '- **automations**: crypto actions (APP-AUTOMATION-ACTION-CRYPTO-HASH-001, HMAC-001 + REGRESSION)',
      '- **automations**: crypto actions',
    ],
    [
      'a leading id group before a dash',
      '- **runtime-views**: APP-RUNTIME-VIEWS-026 + regression — 404 for cross-table share',
      '- **runtime-views**: 404 for cross-table share',
    ],
    [
      'a batch label, a spec id and a slash list before a dash',
      '- **pages**: PG-03 APP-RUNTIME-VIEWS-009/011/SORT-REGRESSION — runtime multi-sort',
      '- **pages**: runtime multi-sort',
    ],
    [
      'a leading verb with its ids',
      '- implement APP-FORMS-094,095,098 — SSR honeypot rendering + spam isolation',
      '- SSR honeypot rendering + spam isolation',
    ],
    [
      'a bare batch label before prose',
      '- **pages**: PG-02 guest-comment storage + inline form runtime',
      '- **pages**: guest-comment storage + inline form runtime',
    ],
    [
      'a trailing id group after a dash',
      '- draft rebase endpoint (REST + MCP) — APP-DRAFT-STALENESS-008..014',
      '- draft rebase endpoint (REST + MCP)',
    ],
    [
      'a named regression with no number, before a dash',
      '- **pages**: APP-PAGES-TWITTER-APP-REGRESSION — add appUrl deep-link metadata to TwitterCardSchema',
      '- **pages**: add appUrl deep-link metadata to TwitterCardSchema',
    ],
    [
      'a pass count over a spec family with no number',
      '- **automations**: implement ai/agent automation action (6/9 APP-AUTOMATION-ACTION-AI-AGENT + REGRESSION)',
      '- **automations**: implement ai/agent automation action',
    ],
    [
      'a pass count, a spec family and the word specs',
      '- **ai-chat**: implement AI chat tool calling (12/13 APP-AI-CHAT-TOOL specs + REGRESSION)',
      '- **ai-chat**: implement AI chat tool calling',
    ],
    [
      'the drain counter, with a batch label',
      '- **pages**: PG-01 — comment thread + count hydration islands (drain 7)',
      '- **pages**: comment thread + count hydration islands',
    ],
  ])('removes %s', (_name, before, after) => {
    expect(scrubChangelogLine(before)).toBe(after)
    expect(hasInternalId(scrubChangelogLine(before))).toBe(false)
  })

  test('leaves a parenthetical that holds no real id', () => {
    const line = '- draft rebase endpoint (REST + MCP)'
    expect(scrubChangelogLine(line)).toBe(line)
  })

  test('leaves headings, notes and blank lines alone', () => {
    const heading =
      '## [0.28.0](https://github.com/sovrium/sovrium/compare/v0.27.1...v0.28.0) (2026-09-23)'
    expect(scrubChangelogLine(heading)).toBe(heading)
    expect(scrubChangelogLine('### Bug Fixes')).toBe('### Bug Fixes')
    expect(scrubChangelogLine('')).toBe('')
  })

  test('never empties an entry that was only ids — it stays for the pre-flight to report', () => {
    const line = '- **cli**: CLI-COMMANDS-HELP-001..005'
    expect(scrubChangelogLine(line)).toBe(line)
    expect(hasInternalId(line)).toBe(true)
  })

  test('an id in the middle of a sentence is left in, for the pre-flight to report', () => {
    const line = '- **eco**: reconcile the lever surface with the DEC-099 refusal'
    expect(scrubChangelogLine(line)).toBe(line)
  })
})

describe('hasInternalId — ids without a trailing number', () => {
  test.each([
    'implement tool calling (12/13 APP-AI-CHAT-TOOL specs)',
    'APP-PAGES-TWITTER-APP-REGRESSION — deep links',
    'API-1 — schema_prune retention resolver',
    'honour CLI-COMMANDS-HELP everywhere',
  ])('flags %s', (line) => {
    expect(hasInternalId(line)).toBe(true)
  })

  test.each([
    'X-Sovrium-Config header surfaces driftStatus',
    'make SIGUSR1 reload atomic with readFileSync',
    'route AI requests by provider precedence via ECO_AI_PROVIDER_PRECEDENCE',
    'require AI_MODEL for openai-compatible provider',
    'draft rebase endpoint (REST + MCP)',
    'pass 12/13 of the retries (specs pending)',
    'mint shadcn-convention alias utilities on the default theme',
  ])('leaves engine vocabulary alone: %s', (line) => {
    expect(hasInternalId(line)).toBe(false)
    expect(scrubChangelogLine(`- ${line}`)).toBe(`- ${line}`)
  })
})

describe('scrubPublicChangelog', () => {
  const document = [
    '## [1.0.0](https://github.com/sovrium/sovrium/compare/v0.9.0...v1.0.0) (2026-01-01)',
    '',
    '### Bug Fixes',
    '',
    '- **tables**: admit anonymous read of read:all tables (DEC-059)',
    '- **cli**: C-01 — reload versioning + drift detection (DEC-023)',
    '- **pages**: an engine fix with nothing to strip',
    '',
  ].join('\n')

  test('scrubs every line and keeps the line count', () => {
    const scrubbed = scrubPublicChangelog(document)
    expect(scrubbed.split('\n')).toHaveLength(document.split('\n').length)
    expect(scrubbed.split('\n').some(hasInternalId)).toBe(false)
    expect(scrubbed).toContain('- **pages**: an engine fix with nothing to strip\n')
  })

  test('is idempotent', () => {
    const once = scrubPublicChangelog(document)
    expect(scrubPublicChangelog(once)).toBe(once)
  })
})
