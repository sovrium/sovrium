/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps the two consumers from drifting apart again.
 *
 * Every shape below is a measured case rather than an invented one: each is
 * either a record the sweep actually damaged, or a live document a careless
 * widening would silently stop checking. The pairing matters as much as the
 * membership — a predicate that returns `true` for everything is as broken as
 * one that returns `false` for everything, and only the negative cases catch it.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  CHANGELOG_FILENAME,
  DATED_FILENAME,
  DATED_RECORD_PREFIXES,
  DATED_RECORD_SEGMENTS,
  isDatedRecord,
  VENDORED_PROSE_PREFIXES,
} from './dated-records'
import { REPO_ROOT } from './walk'

describe('the four shapes, each pinned by the case that established it', () => {
  // Every path in this file is synthetic unless a test says it reads the disk.
  test('an `audits` segment at ANY depth', () => {
    expect(isDatedRecord('docs/audits/example.md')).toBe(true)
    expect(isDatedRecord('docs/example/deep/audits/example.md')).toBe(true)
  })

  test('a `reviews` segment at any depth', () => {
    expect(isDatedRecord('docs/example/reviews/round-1/review.md')).toBe(true)
  })

  test('a trailing filename date, in any tree', () => {
    expect(isDatedRecord('docs/example/decision-plan-2026-05-25.md')).toBe(true)
    expect(isDatedRecord('docs/example-2026-09-10.md')).toBe(true)
  })

  test('a LEADING filename date — the position a trailing-only rule missed', () => {
    expect(isDatedRecord('docs/example/2026-09-10-design-review.md')).toBe(true)
  })

  test('the decisions LEDGER, which is a file and not a tree', () => {
    expect(isDatedRecord('docs/user-stories/decisions.md')).toBe(true)
    // The rest of `docs/user-stories/` is live specification prose and must keep
    // being swept and checked. A prefix on the tree would have frozen 3,797
    // mentions.
    expect(isDatedRecord('docs/user-stories/as-developer/pages/layout/markdown-pages.md')).toBe(
      false
    )
  })

  test('a CHANGELOG at any depth', () => {
    expect(isDatedRecord('CHANGELOG.md')).toBe(true)
    expect(isDatedRecord('figma-plugin/CHANGELOG.md')).toBe(true)
  })
})

describe('the negative cases — a predicate that swallows live prose is the worse failure', () => {
  test('live runbooks and patterns are not dated records', () => {
    expect(isDatedRecord('docs/infrastructure/dependency-bump-checklist.md')).toBe(false)
    expect(isDatedRecord('docs/example/runbooks/operations.md')).toBe(false)
    expect(isDatedRecord('docs/architecture/patterns/effect-conventions.md')).toBe(false)
    expect(isDatedRecord('CLAUDE.md')).toBe(false)
    expect(isDatedRecord('.claude/rules/layout.md')).toBe(false)
    expect(isDatedRecord('.claude/agents/repo-toolchain-architect.md')).toBe(false)
  })

  test('digits in a filename are not a date', () => {
    // `docs/architecture/decisions/` is in DATED_RECORD_PREFIXES, so an ADR is
    // a dated record for a REASON — it records the tree its decision was taken
    // against — rather than because of the leading ordinal. The probe for the
    // ordinal rule therefore has to live outside that tree, or it stops testing
    // what it names.
    expect(isDatedRecord('docs/example/034-layout.md')).toBe(false)
    expect(
      isDatedRecord('docs/architecture/testing-strategy/08-playwright-best-practices.md')
    ).toBe(false)
  })

  test('an ADR is a dated record — it names the tree its decision was taken against', () => {
    expect(isDatedRecord('docs/architecture/decisions/005-authorization-strategy.md')).toBe(true)
    expect(isDatedRecord('docs/architecture/decisions/034-layout.md')).toBe(true)
  })

  test('a date that is not a whole segment does not qualify', () => {
    expect(DATED_FILENAME.test('docs/x/note2026-05-25.md')).toBe(false)
    expect(DATED_FILENAME.test('docs/x/2026-05-25note.md')).toBe(false)
  })

  test('a directory NAMED like a record but not one of the segments', () => {
    expect(isDatedRecord('docs/architecture/review-process.md')).toBe(false)
    expect(isDatedRecord('docs/architecture/auditing.md')).toBe(false)
  })
})

describe('the lists themselves', () => {
  test('every prefix classifies, so a prefix cannot be added without taking effect', () => {
    // `isDatedRecord` replaced two hand-written `.some(startsWith)` calls. If a
    // prefix is ever added to the list but the predicate stops consulting it,
    // this fails rather than the sweep quietly rewriting that tree.
    for (const prefix of DATED_RECORD_PREFIXES) {
      expect(isDatedRecord(`${prefix}${prefix.endsWith('/') ? 'anything.md' : ''}`)).toBe(true)
    }
  })

  test('every segment classifies at depth', () => {
    for (const segment of DATED_RECORD_SEGMENTS) {
      expect(isDatedRecord(`docs/a/b/${segment}/c.md`)).toBe(true)
    }
  })

  test('CHANGELOG matching is case-insensitive and anchored on the basename', () => {
    expect(CHANGELOG_FILENAME.test('docs/changelog.md')).toBe(true)
    expect(CHANGELOG_FILENAME.test('docs/my-changelog-notes.md')).toBe(false)
  })

  test('vendored third-party prose is excluded, and only the vendored directory', () => {
    expect(isDatedRecord('.claude/skills/impeccable/reference/document.md')).toBe(true)
    expect(isDatedRecord('.claude/skills/shadcn-design/SKILL.md')).toBe(false)
    expect(isDatedRecord('.claude/skills/impeccable-fork/SKILL.md')).toBe(false)
  })

  test('every vendored prefix names a directory that exists', () => {
    // An enumerated exemption fails OPEN when an entry outlives its directory.
    expect(
      VENDORED_PROSE_PREFIXES.filter((prefix) => !existsSync(join(REPO_ROOT, prefix)))
    ).toEqual([])
  })
})
