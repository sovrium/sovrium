/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { astOf } from '@/domain/models/app/design/type-introspection'
import {
  candidatesOf,
  deadVerdictPasses,
  isCandidateName,
  isReaderFile,
  judgeDead,
  memberReadsOf,
  PINNED_UNREAD,
  readerKindOf,
  readerNamesOf,
  tokensOf,
  unreadOf,
} from './check-dead-schema-options'

describe('isCandidateName', () => {
  test.each(['viewTransition', 'includeMetadata', 'allowForceDelete'])('%s is a candidate', (n) => {
    expect(isCandidateName(n)).toBe(true)
  })
  test.each(['enabled', 'maxRows', 'Uppercase', 'description'])('%s is not', (n) => {
    expect(isCandidateName(n)).toBe(false)
  })
})

describe('isReaderFile', () => {
  test('engine code reads; tests, generated files and data trees do not', () => {
    expect(isReaderFile('src/infrastructure/webhooks/send.ts')).toBe(true)
    expect(isReaderFile('src/presentation/islands/grid.tsx')).toBe(true)
    expect(isReaderFile('src/infrastructure/webhooks/send.test.ts')).toBe(false)
    expect(isReaderFile('src/infrastructure/assets/x.generated.ts')).toBe(false)
    expect(isReaderFile('src/admin/config/pages/home.ts')).toBe(false)
    expect(isReaderFile('src/templates/crm/app.ts')).toBe(false)
    expect(isReaderFile('src/library/blocks/hero.ts')).toBe(false)
    expect(isReaderFile('src/docs/sections/automation-triggers.ts')).toBe(false)
    expect(isReaderFile('src/skills/sovrium-app/index.ts')).toBe(false)
  })

  test('a schema declaration file counts its member reads only', () => {
    expect(readerKindOf('src/domain/models/app/tables/table.ts')).toBe('member-reads')
    expect(readerKindOf('src/domain/models/app/tables/webhooks/retry.ts')).toBe('member-reads')
    expect(readerKindOf('src/infrastructure/webhooks/send.ts')).toBe('tokens')
    expect(readerKindOf('src/domain/models/app/tables/table.test.ts')).toBe('none')
  })

  test('schema-tree service and validation modules are readers', () => {
    expect(isReaderFile('src/domain/models/app/tables/retention-service.ts')).toBe(true)
    expect(isReaderFile('src/domain/models/app/forms/form-validation.ts')).toBe(true)
  })
})

describe('unreadOf', () => {
  test('reports a candidate no token names, with its first path', () => {
    const root = Schema.Struct({
      nested: Schema.Struct({ viewTransition: Schema.optional(Schema.Boolean) }),
      includeMetadata: Schema.optional(Schema.Boolean),
      label: Schema.String,
    })
    const candidates = candidatesOf(astOf(root))
    expect(candidates.map((c) => c.name)).toEqual(['includeMetadata', 'viewTransition'])
    const tokens = new Set(tokensOf("if (payload['includeMetadata']) send()"))
    expect(unreadOf(candidates, tokens)).toEqual([
      { name: 'viewTransition', path: 'nested.viewTransition' },
    ])
  })
})

describe('memberReadsOf (schema declaration files)', () => {
  test('a declaration is not a read; a member access is', () => {
    const source = [
      '/** Default initial delay when `retry.initialDelay` is omitted. */',
      'export const RetrySchema = Schema.Struct({',
      "  initialDelay: Schema.optional(Schema.Number).annotate({ description: 'see retry.maxDelay' }),",
      '  maxDelay: Schema.optional(Schema.Number),',
      '})',
      '// retry.backoffJitter is a comment, not a read',
      'export const resolve = (retry) => ({ initialDelay: retry?.initialDelay ?? 1000 })',
    ].join('\n')
    const reads = new Set(memberReadsOf(source))
    expect(reads.has('initialDelay')).toBe(true)
    expect(reads.has('maxDelay')).toBe(false)
    expect(reads.has('backoffJitter')).toBe(false)
  })

  test('a read inside a schema refinement is not a read', () => {
    const source = [
      'export const FilterSchema = Schema.Struct({ repliesOnly: Schema.optional(Schema.Boolean) }).pipe(',
      '  Schema.check(',
      '    Schema.makeFilter((filter) => (filter.topLevelOnly && filter.repliesOnly ? "x" : undefined))',
      '  )',
      ')',
      'export const pick = (filter) => filter.mentionsOnly',
    ].join('\n')
    const reads = new Set(memberReadsOf(source))
    expect(reads.has('repliesOnly')).toBe(false)
    expect(reads.has('topLevelOnly')).toBe(false)
    expect(reads.has('mentionsOnly')).toBe(true)
  })

  // `resolveRetryPolicy`/`computeRetryDelay` (tables/webhooks/retry.ts) and
  // `customizeWebhookData` (tables/webhooks/payload.ts) read the three from
  // inside the schema tree, so they are not dead.
  test('initialDelay, maxDelay and includeMetadata read beside their schema count as read', () => {
    const root = Schema.Struct({
      retry: Schema.Struct({
        initialDelay: Schema.optional(Schema.Finite),
        maxDelay: Schema.optional(Schema.Finite),
      }),
      payload: Schema.Struct({ includeMetadata: Schema.optional(Schema.Boolean) }),
      viewTransition: Schema.optional(Schema.Boolean),
    })
    const retrySource = [
      'export const resolveRetryPolicy = (retry) => ({',
      '  initialDelay: retry?.initialDelay ?? DEFAULT_INITIAL_DELAY,',
      '  maxDelay: retry?.maxDelay ?? DEFAULT_MAX_DELAY,',
      '})',
    ].join('\n')
    const payloadSource = 'const withMetadata = payload?.includeMetadata'
    const tokens = new Set([
      ...readerNamesOf(readerKindOf('src/domain/models/app/tables/webhooks/retry.ts'), retrySource),
      ...readerNamesOf(
        readerKindOf('src/domain/models/app/tables/webhooks/payload.ts'),
        payloadSource
      ),
    ])
    expect(unreadOf(candidatesOf(astOf(root)), tokens).map((d) => d.name)).toEqual([
      'viewTransition',
    ])
  })
})

const dead = (name: string) => ({ name, path: `x.${name}` })
const pin = (name: string, reason = 'needs a reader, recorded follow-up') => ({ name, reason })

describe('judgeDead (the enforcing verdict)', () => {
  test('an unread option that is pinned passes; an unpinned one fails', () => {
    expect(deadVerdictPasses(judgeDead([dead('pinnedOption')], [pin('pinnedOption')]))).toBe(true)
    const verdict = judgeDead([dead('pinnedOption'), dead('newOption')], [pin('pinnedOption')])
    expect(verdict.unpinned.map((d) => d.name)).toEqual(['newOption'])
    expect(deadVerdictPasses(verdict)).toBe(false)
  })

  test('a pin whose option is now read is stale and fails', () => {
    const verdict = judgeDead([], [pin('nowReadOption')])
    expect(verdict.stalePins.map((p) => p.name)).toEqual(['nowReadOption'])
    expect(deadVerdictPasses(verdict)).toBe(false)
  })

  test('a reasonless pin or a duplicate pin fails', () => {
    expect(deadVerdictPasses(judgeDead([dead('someOption')], [pin('someOption', 'todo')]))).toBe(
      false
    )
    const twice = judgeDead([dead('someOption')], [pin('someOption'), pin('someOption')])
    expect(twice.duplicatePins).toEqual(['someOption'])
    expect(deadVerdictPasses(twice)).toBe(false)
  })

  test('every committed pin carries a reason that names its follow-up', () => {
    expect(PINNED_UNREAD.length).toBeGreaterThan(0)
    for (const entry of PINNED_UNREAD) expect(entry.reason).toContain('needs a reader')
  })
})
