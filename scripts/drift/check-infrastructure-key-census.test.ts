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
  type AllowRow,
  judge,
  PENDING_REMOVAL_ALLOWED,
  PLACEHOLDER_REASON,
  isInfrastructureKey,
  prunedRows,
  readAllowlist,
  rowKeyOf,
  takeKeyCensus,
  verdictPasses,
} from './check-infrastructure-key-census'

const row = (key: string, cls: AllowRow['class'] = 'business'): AllowRow => ({
  key,
  class: cls,
  reason: 'a reason long enough to be a sentence',
})
const match = (key: string) => ({ key, paths: [key] })

describe('isInfrastructureKey', () => {
  test.each([
    'debounceMs',
    'statementTimeoutMs',
    'idleTimeoutSeconds',
    'expirationMinutes',
    'provider',
    'model',
    'temperature',
    'hydrate',
    'indexed',
    'cacheTtl',
    'respectDoNotTrack',
    'persistSelection',
    'refreshMode',
    'refreshOnMigration',
    'reload',
    'refetch',
    'prefetchRows',
    'staleTime',
    'revalidateOnFocus',
    'lazyLoad',
    'clientSideNavigation',
    'trackNavigation',
    'pageNavigationMode',
    'maxAge',
    'initialDelay',
    'searchEngine',
  ])('flags %s', (name) => {
    expect(isInfrastructureKey(name)).toBe(true)
  })

  test.each(['price', 'items', 'forms', 'llms', 'cachet', 'pollster', 'Ms', 'models', 'lazy_'])(
    'does not flag %s',
    (name) => {
      expect(isInfrastructureKey(name)).toBe(false)
    }
  )
})

describe('takeKeyCensus', () => {
  test('keys a property by its labelled owner and the path below it', () => {
    const Inner = Schema.Struct({ debounceMs: Schema.optional(Schema.Finite) }).annotate({
      identifier: 'Inner',
    })
    const Dialog = Schema.Struct({ type: Schema.Literal('dialog'), hydrate: Schema.Boolean })
    const root = Schema.Struct({
      source: Schema.optional(Schema.Struct({ nested: Inner })),
      components: Schema.Array(Dialog),
      cacheTtl: Schema.optional(Schema.Finite),
      price: Schema.Finite,
    })
    expect(takeKeyCensus(astOf(root)).matches).toEqual([
      { key: 'Inner.debounceMs', paths: ['source.nested.debounceMs'] },
      { key: 'cacheTtl', paths: ['cacheTtl'] },
      { key: 'dialog.hydrate', paths: ['components[].hydrate'] },
    ])
  })

  test('enters an open record value', () => {
    const root = Schema.Struct({
      byName: Schema.Record(Schema.String, Schema.Struct({ fooMs: Schema.Finite })),
    })
    expect(takeKeyCensus(astOf(root)).matches.map((m) => m.key)).toEqual(['byName.*.fooMs'])
  })

  test('rowKeyOf falls back to the dotted path at the root', () => {
    expect(rowKeyOf({ path: 'a.b', owner: undefined, ownedPath: 'a.b' })).toBe('a.b')
    expect(rowKeyOf({ path: 'a.b', owner: 'A', ownedPath: 'b' })).toBe('A.b')
  })
})

describe('judge', () => {
  test('a listed match passes, an unlisted one fails', () => {
    const verdict = judge({ matches: [match('A.fooMs'), match('B.model')] }, [row('A.fooMs')])
    expect(verdict.unlisted.map((m) => m.key)).toEqual(['B.model'])
    expect(verdictPasses(verdict)).toBe(false)
    expect(verdictPasses(judge({ matches: [match('A.fooMs')] }, [row('A.fooMs')]))).toBe(true)
  })

  test('an empty or short reason fails', () => {
    const verdict = judge({ matches: [match('A.fooMs')] }, [{ ...row('A.fooMs'), reason: 'x' }])
    expect(verdict.thinReasons).toHaveLength(1)
    expect(verdictPasses(verdict)).toBe(false)
  })

  test('a placeholder reason fails, however long', () => {
    const placeholder = 'unreviewed, see report: matched on 2026-11-24 and not classified'
    const verdict = judge({ matches: [match('A.fooMs')] }, [
      { ...row('A.fooMs'), reason: placeholder },
    ])
    expect(verdict.placeholderReasons.map((r) => r.key)).toEqual(['A.fooMs'])
    expect(verdictPasses(verdict)).toBe(false)
    const seeReport = judge({ matches: [match('A.fooMs')] }, [
      { ...row('A.fooMs'), reason: 'classified by toolchain, see report' },
    ])
    expect(verdictPasses(seeReport)).toBe(false)
  })

  test('a duplicated key fails', () => {
    const verdict = judge({ matches: [match('A.fooMs')] }, [row('A.fooMs'), row('A.fooMs')])
    expect(verdict.duplicates).toEqual(['A.fooMs'])
    expect(verdictPasses(verdict)).toBe(false)
  })

  test('a row whose key is gone is slack, never a failure', () => {
    const rows = [row('A.fooMs'), row('Gone.model', 'pending-removal')]
    const verdict = judge({ matches: [match('A.fooMs')] }, rows)
    expect(verdict.slack.map((r) => r.key)).toEqual(['Gone.model'])
    expect(verdictPasses(verdict)).toBe(true)
    expect(prunedRows(rows, verdict).map((r) => r.key)).toEqual(['A.fooMs'])
  })

  test('a pending-removal row still matching fails once the class is closed', () => {
    const rows = [row('A.fooMs', 'pending-removal')]
    expect(verdictPasses(judge({ matches: [match('A.fooMs')] }, rows, true))).toBe(true)
    expect(verdictPasses(judge({ matches: [match('A.fooMs')] }, rows, false))).toBe(false)
  })
})

describe('the committed allow-list', () => {
  test('decodes, and every reason names its class honestly', () => {
    const rows = readAllowlist()
    expect(rows.length).toBeGreaterThan(0)
    for (const entry of rows.filter((r) => r.class === 'pending-removal')) {
      expect(entry.reason).toContain('ADR-039 D2r')
    }
    expect(rows.filter((r) => PLACEHOLDER_REASON.test(r.reason)).map((r) => r.key)).toEqual([])
  })

  test('the D2r removals are closed: the switch is off and only business rows remain', () => {
    expect(PENDING_REMOVAL_ALLOWED).toBe(false)
    expect(
      readAllowlist()
        .filter((r) => r.class !== 'business')
        .map((r) => r.key)
    ).toEqual([])
  })
})
