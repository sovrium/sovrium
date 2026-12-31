/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BusinessRuleViolationError,
  DatabaseError,
  DataProtectionBlockedError,
  FieldFormatViolationError,
  ForeignKeyViolationError,
  StaleWriteError,
  UncompilableFilterOperatorError,
  UniqueConstraintViolationError,
  ValidationError,
} from '@/domain/errors'
import { APPROVAL_LOCK_SQLSTATE } from '@/domain/errors/approval-lock-error'
import {
  asMoveRefusal,
  DATE_DEPENDENCY_LOCKED_REFUSAL,
  instantOf,
  MAX_DATE_DEPENDENCY_MOVES,
  planDateMoves,
  storedValueOf,
  type DateDependencyRule,
  type DependentRow,
} from './date-dependency-service'

const push: DateDependencyRule = { kind: 'date', mode: 'push', gap: 0 }
const day = (text: string) => instantOf(text, 'date') ?? Number.NaN
const at = (iso: string) => instantOf(iso, 'datetime') ?? Number.NaN
const row = (id: string, start: string, end: string, predecessors: readonly string[] = []) => ({
  id,
  start: day(start),
  end: day(end),
  predecessors,
})
const days = (moves: ReturnType<typeof planDateMoves>) =>
  moves.kind === 'moves'
    ? moves.moves.map(
        (m) => `${m.id}:${storedValueOf(m.start, 'date')}..${storedValueOf(m.end, 'date')}`
      )
    : 'too-many'

describe('reading and writing values', () => {
  test('a calendar day reads the same from text and from a driver Date at UTC midnight', () => {
    expect(instantOf('2026-12-05', 'date')).toBe(
      instantOf(new Date('2026-12-05T00:00:00Z'), 'date')
    )
    expect(storedValueOf(day('2026-12-05'), 'date')).toBe('2026-12-05')
  })

  test('an empty value reads as none', () => {
    expect(instantOf(null, 'date')).toBeUndefined()
    expect(instantOf('', 'datetime')).toBeUndefined()
  })
})

describe('planDateMoves', () => {
  const plan = [
    row('design', '2026-12-01', '2026-12-08'),
    row('build', '2026-12-06', '2026-12-10', ['design']),
    row('test', '2026-12-11', '2026-12-12', ['build']),
    row('launch', '2026-12-20', '2026-12-20', ['test']),
  ]
  const written = [{ id: 'design', endBefore: day('2026-12-05'), endAfter: day('2026-12-08') }]

  test('push moves a successor to the day after, keeping its length, and cascades', () => {
    expect(days(planDateMoves(plan, written, push))).toEqual([
      'build:2026-12-09..2026-12-13',
      'test:2026-12-14..2026-12-15',
    ])
  })

  test('push never moves a record earlier', () => {
    const earlier = [{ id: 'design', endBefore: day('2026-12-05'), endAfter: day('2026-12-03') }]
    const rows = [row('design', '2026-12-01', '2026-12-03'), ...plan.slice(1)]
    expect(days(planDateMoves(rows, earlier, push))).toEqual([])
  })

  test('keep-gap moves by exactly the shift of the bound, either way, and keeps the gap', () => {
    const rule: DateDependencyRule = { kind: 'date', mode: 'keep-gap', gap: 2 }
    const milestones = [
      row('kickoff', '2026-12-01', '2026-12-01'),
      row('review', '2026-12-05', '2026-12-06', ['kickoff']),
    ]
    const earlier = [{ id: 'kickoff', endBefore: day('2026-12-02'), endAfter: day('2026-12-01') }]
    expect(days(planDateMoves(milestones, earlier, rule))).toEqual([
      'review:2026-12-04..2026-12-05',
    ])
  })

  test('a loop moves each record once and never the written one', () => {
    const loop = [
      row('a', '2027-01-01', '2027-01-04', ['c']),
      row('b', '2027-01-03', '2027-01-04', ['a']),
      row('c', '2027-01-05', '2027-01-06', ['b']),
    ]
    const wrote = [{ id: 'a', endBefore: day('2027-01-02'), endAfter: day('2027-01-04') }]
    expect(days(planDateMoves(loop, wrote, push))).toEqual([
      'b:2027-01-05..2027-01-06',
      'c:2027-01-07..2027-01-08',
    ])
  })

  test('a record with several predecessors (many-to-many) follows the latest end', () => {
    const rows = [
      row('x', '2026-01-01', '2026-01-10'),
      row('y', '2026-01-01', '2026-01-03'),
      row('z', '2026-01-05', '2026-01-06', ['x', 'y']),
    ]
    const wrote = [{ id: 'x', endBefore: day('2026-01-02'), endAfter: day('2026-01-10') }]
    expect(days(planDateMoves(rows, wrote, push))).toEqual(['z:2026-01-11..2026-01-12'])
  })

  test('a record with no start or end is never moved', () => {
    const rows: readonly DependentRow[] = [
      row('p', '2026-01-01', '2026-01-10'),
      { id: 'q', start: undefined, end: day('2026-01-02'), predecessors: ['p'] },
    ]
    const wrote = [{ id: 'p', endBefore: day('2026-01-01'), endAfter: day('2026-01-10') }]
    expect(days(planDateMoves(rows, wrote, push))).toEqual([])
  })

  test(`more than ${MAX_DATE_DEPENDENCY_MOVES} moves is too many`, () => {
    const chain: readonly DependentRow[] = Array.from(
      { length: MAX_DATE_DEPENDENCY_MOVES + 2 },
      (_, i) => ({
        id: String(i),
        start: day('2026-01-01'),
        end: day('2026-01-01'),
        predecessors: i === 0 ? [] : [String(i - 1)],
      })
    )
    const wrote = [{ id: '0', endBefore: day('2026-01-01'), endAfter: day('2026-02-01') }]
    expect(planDateMoves(chain, wrote, push).kind).toBe('too-many')
  })

  test('datetime fields move by whole days of 24 hours across a daylight saving change', () => {
    const rule: DateDependencyRule = { kind: 'datetime', mode: 'push', gap: 1 }
    const rows: readonly DependentRow[] = [
      {
        id: 'p',
        start: at('2026-03-27T08:00:00Z'),
        end: at('2026-03-28T22:30:00Z'),
        predecessors: [],
      },
      {
        id: 's',
        start: at('2026-03-29T00:00:00Z'),
        end: at('2026-03-29T02:00:00Z'),
        predecessors: ['p'],
      },
    ]
    const wrote = [
      { id: 'p', endBefore: at('2026-03-27T10:00:00Z'), endAfter: at('2026-03-28T22:30:00Z') },
    ]
    const result = planDateMoves(rows, wrote, rule)
    expect(
      result.kind === 'moves' ? result.moves.map((m) => storedValueOf(m.start, 'datetime')) : []
    ).toEqual(['2026-03-29T22:30:00.000Z'])
  })
})

describe('planDateMoves in dependency order', () => {
  // Survey, then Drawings after it, then Permit after both: Permit is listed first.
  const phases = [
    row('permit', '2026-12-11', '2026-12-12', ['survey', 'drawings']),
    row('survey', '2026-12-01', '2026-12-12'),
    row('drawings', '2026-12-06', '2026-12-10', ['survey']),
  ]
  const wrote = [{ id: 'survey', endBefore: day('2026-12-05'), endAfter: day('2026-12-12') }]

  test('a record is judged after every predecessor the write moves, so it starts after the last of them', () => {
    expect(days(planDateMoves(phases, wrote, push))).toEqual([
      'drawings:2026-12-13..2026-12-17',
      'permit:2026-12-18..2026-12-19',
    ])
  })

  test('the plan is the same whatever order the records are stored in', () => {
    const chain = Array.from({ length: 40 }, (_, i) =>
      row(
        `r${String(i).padStart(2, '0')}`,
        '2026-01-01',
        '2026-01-01',
        i === 0 ? [] : [`r${String(i - 1).padStart(2, '0')}`, ...(i > 2 ? ['r00'] : [])]
      )
    )
    const first = [{ id: 'r00', endBefore: day('2026-01-01'), endAfter: day('2026-02-01') }]
    const expected = [...days(planDateMoves(chain, first, push))].sort()
    // A fixed permutation per round, so the test repeats itself exactly.
    const shuffled = (round: number) =>
      chain
        .map((record, index) => ({ record, key: (index * 7919 + round * 104_729) % 997 }))
        .sort((a, b) => a.key - b.key)
        .map(({ record }) => record)
    for (const round of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planDateMoves(shuffled(round), first, push)
      expect([...days(plan)].sort()).toEqual(expected)
      expect(days(plan)).toEqual(days(planDateMoves(shuffled(round + 9), first, push)))
    }
  })

  test('a loop the write reaches through a record outside it moves each member once', () => {
    const rows = [
      row('x', '2026-01-01', '2026-01-10'),
      row('p', '2026-01-02', '2026-01-03', ['x', 'q']),
      row('q', '2026-01-04', '2026-01-05', ['p']),
    ]
    const wrote = [{ id: 'x', endBefore: day('2026-01-01'), endAfter: day('2026-01-10') }]
    const plan = planDateMoves(rows, wrote, push)
    expect(plan.kind === 'moves' ? plan.moves.map((move) => move.id).sort() : []).toEqual([
      'p',
      'q',
    ])
  })

  test('a loop is entered where the cascade reaches it, not by the member whose id sorts first', () => {
    const gapOfOne: DateDependencyRule = { kind: 'date', mode: 'push', gap: 1 }
    // C follows A and B, B follows C, E follows B; B sorts before C.
    const rows = [
      row('a', '2027-01-01', '2027-01-10'),
      row('b', '2027-01-07', '2027-01-08', ['c']),
      row('c', '2027-01-05', '2027-01-06', ['a', 'b']),
      row('e', '2027-01-09', '2027-01-09', ['b']),
    ]
    const wrote = [{ id: 'a', endBefore: day('2027-01-04'), endAfter: day('2027-01-10') }]
    expect(days(planDateMoves(rows, wrote, gapOfOne))).toEqual([
      'c:2027-01-12..2027-01-13',
      'b:2027-01-15..2027-01-16',
      'e:2027-01-18..2027-01-18',
    ])
  })

  test('a loop whose entry member does not sort first still moves each member once, after its predecessor', () => {
    const rows = [
      row('x', '2026-01-01', '2026-01-10'),
      row('p', '2026-01-04', '2026-01-05', ['q']),
      row('q', '2026-01-02', '2026-01-03', ['x', 'p']),
    ]
    const wrote = [{ id: 'x', endBefore: day('2026-01-01'), endAfter: day('2026-01-10') }]
    expect(days(planDateMoves(rows, wrote, push))).toEqual([
      'q:2026-01-11..2026-01-12',
      'p:2026-01-13..2026-01-14',
    ])
  })

  test('a task naming itself as a predecessor keeps its start when its end moves, while a task waiting on it still moves', () => {
    const rows = [
      row('a', '2026-01-05', '2026-01-20', ['a']),
      row('b', '2026-01-11', '2026-01-12', ['a']),
    ]
    const wrote = [{ id: 'a', endBefore: day('2026-01-10'), endAfter: day('2026-01-20') }]
    expect(days(planDateMoves(rows, wrote, push))).toEqual(['b:2026-01-21..2026-01-22'])
    const keepGap: DateDependencyRule = { kind: 'date', mode: 'keep-gap', gap: 0 }
    expect(days(planDateMoves(rows, wrote, keepGap))).toEqual(['b:2026-01-21..2026-01-22'])
  })

  test('a moved record naming itself as a predecessor follows its other predecessors only, not its own end', () => {
    const rows = [
      row('a', '2026-01-01', '2026-01-20'),
      row('c', '2026-01-11', '2026-01-25', ['a', 'c']),
    ]
    const wrote = [{ id: 'a', endBefore: day('2026-01-10'), endAfter: day('2026-01-20') }]
    expect(days(planDateMoves(rows, wrote, push))).toEqual(['c:2026-01-21..2026-02-04'])
    const keepGap: DateDependencyRule = { kind: 'date', mode: 'keep-gap', gap: 0 }
    expect(days(planDateMoves(rows, wrote, keepGap))).toEqual(['c:2026-01-21..2026-02-04'])
  })

  test('a written record whose end did not change moves nothing', () => {
    const same = [{ id: 'survey', endBefore: day('2026-12-12'), endAfter: day('2026-12-12') }]
    expect(days(planDateMoves(phases, same, push))).toEqual([])
  })
})

/** A Bun.SQL PostgreSQL error carrying `sqlState`. */
const driverError = (sqlState: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error('driver failure'), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno: sqlState,
    ...extra,
  })

describe('asMoveRefusal', () => {
  test('a waiting approval holding the moved record answers the fixed sentence', () => {
    const raised = new DatabaseError(
      'Failed to update record',
      driverError(APPROVAL_LOCK_SQLSTATE, {
        message: 'record awaiting approval: it is locked until the request is decided',
      })
    )
    const answer = asMoveRefusal(raised)
    expect(answer).toBeInstanceOf(ValidationError)
    expect(answer.message).toBe(DATE_DEPENDENCY_LOCKED_REFUSAL)
  })

  test('a value the moved record unique field already holds answers the fixed sentence', () => {
    const raised = new DatabaseError(
      'Failed to update record',
      driverError('23505', { constraint: 'idx_tasks_code' })
    )
    expect(asMoveRefusal(raised).message).toBe(DATE_DEPENDENCY_LOCKED_REFUSAL)
  })

  test('a business rule refusal answers the fixed sentence', () => {
    expect(asMoveRefusal(new ValidationError('Field "ends_on" is locked')).message).toBe(
      DATE_DEPENDENCY_LOCKED_REFUSAL
    )
  })

  test('a failure of the database itself keeps its own answer', () => {
    const lost = new DatabaseError('Failed to update record', driverError('08006'))
    expect(asMoveRefusal(lost)).toBe(lost)
  })

  test('every refusal class of the moved record answers the fixed sentence', () => {
    const refusals = [
      new BusinessRuleViolationError('tasks', [{ rule: 'locked', message: 'Locked' }]),
      new FieldFormatViolationError([]),
      new DataProtectionBlockedError([]),
      new ForeignKeyViolationError('Linked record missing', 'project'),
      new StaleWriteError('Changed meanwhile', '7'),
      new UniqueConstraintViolationError('Value already used', undefined, 'code'),
    ]
    for (const refusal of refusals) {
      expect(asMoveRefusal(refusal)).toBeInstanceOf(ValidationError)
      expect(asMoveRefusal(refusal).message).toBe(DATE_DEPENDENCY_LOCKED_REFUSAL)
    }
  })

  test('a failure under another class keeps its own answer', () => {
    const conflict = new DatabaseError('Failed to update record', driverError('40001'))
    const uncompilable = new UncompilableFilterOperatorError('Cannot compile', 'near')
    const timeout = Object.assign(new Error('Timed out'), { _tag: 'TimeoutError' as const })
    const lostTransaction = Object.assign(new Error('Transaction failed'), {
      _tag: 'TransactionError' as const,
      cause: driverError('08006'),
    })
    for (const failure of [conflict, uncompilable, timeout, lostTransaction]) {
      expect(asMoveRefusal(failure)).toBe(failure)
    }
  })
})
