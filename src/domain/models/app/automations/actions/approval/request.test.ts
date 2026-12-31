/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ApprovalRequestActionSchema } from './request'

describe('ApprovalRequestActionSchema', () => {
  test('should accept minimal approval with all-admins', () => {
    const input = {
      name: 'approve',
      type: 'approval',
      operator: 'request',
      props: {
        approvers: 'all-admins',
        message: 'Please approve this action',
      },
    }
    const result = Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)
    expect(result.props.approvers).toBe('all-admins')
  })

  test('should accept approval with email list', () => {
    const input = {
      name: 'approve',
      type: 'approval',
      operator: 'request',
      props: {
        approvers: ['manager@example.com', 'director@example.com'],
        message: 'Approve refund of {{trigger.data.amount}}?',
      },
    }
    const result = Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)
    expect(result.props.approvers).toHaveLength(2)
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'fullApproval',
      type: 'approval',
      operator: 'request',
      props: {
        approvers: 'all-admins',
        message: 'Approve?',
        options: [
          { value: 'approve', label: 'Yes, approve' },
          { value: 'reject', label: 'No, reject' },
          { value: 'defer', label: 'Defer to later' },
        ],
        timeout: '24h',
        onTimeout: 'reject',
        notifyVia: 'both',
      },
    }
    const result = Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)
    expect(result.props.options).toHaveLength(3)
    expect(result.props.onTimeout).toBe('reject')
  })

  test('should reject options with fewer than 2 choices', () => {
    const input = {
      name: 'bad',
      type: 'approval',
      operator: 'request',
      props: {
        approvers: 'all-admins',
        message: 'x',
        options: [{ value: 'only-one' }],
      },
    }
    expect(() => Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)).toThrow()
  })

  test('should reject empty approvers array', () => {
    const input = {
      name: 'bad',
      type: 'approval',
      operator: 'request',
      props: { approvers: [], message: 'x' },
    }
    expect(() => Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)).toThrow()
  })

  test('should reject invalid timeout format', () => {
    const input = {
      name: 'bad',
      type: 'approval',
      operator: 'request',
      props: { approvers: 'all-admins', message: 'x', timeout: '5 days' },
    }
    expect(() => Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)).toThrow()
  })

  test('should keep decideByEmail for an approval decided from the email', () => {
    // GIVEN: a refund the manager may approve from the email
    const input = {
      name: 'askManager',
      type: 'approval',
      operator: 'request',
      props: {
        approvers: ['manager@example.com'],
        message: 'Refund 250 EUR?',
        decideByEmail: true,
      },
    }
    // WHEN: it is decoded
    const decoded = Schema.decodeUnknownSync(ApprovalRequestActionSchema)(input)
    // THEN: the switch is kept for the handler, which adds the two links
    expect(decoded.props.decideByEmail).toBe(true)
  })

  test('should leave decideByEmail absent so the email carries no link by default', () => {
    // GIVEN / WHEN / THEN: nothing is defaulted in at decode time
    const decoded = Schema.decodeSync(ApprovalRequestActionSchema)({
      name: 'askManager',
      type: 'approval',
      operator: 'request',
      props: { approvers: 'all-admins', message: 'Refund 250 EUR?' },
    })
    expect(decoded.props.decideByEmail).toBeUndefined()
  })

  test('should refuse a decideByEmail that is not a boolean', () => {
    // GIVEN: spellings that are no switch
    // WHEN / THEN: each is refused
    for (const decideByEmail of ['yes', 1]) {
      expect(() =>
        Schema.decodeUnknownSync(ApprovalRequestActionSchema)({
          name: 'askManager',
          type: 'approval',
          operator: 'request',
          props: { approvers: 'all-admins', message: 'x', decideByEmail },
        })
      ).toThrow()
    }
  })
})

/** An approval step asking a manager, with `reminders` as given. */
const withReminders = (reminders: unknown) => ({
  name: 'askManager',
  type: 'approval',
  operator: 'request',
  props: { message: 'Refund?', reminders },
})

describe('ApprovalRequestActionSchema reminders', () => {
  const decodeRequest = Schema.decodeUnknownSync(ApprovalRequestActionSchema)

  test('should accept an interval of an hour or more and a max from 1 to 10', () => {
    for (const every of ['60m', '90m', '1h', '24h', '2d']) {
      expect(decodeRequest(withReminders({ every })).props.reminders?.every).toBe(every)
    }
    expect(decodeRequest(withReminders({ every: '24h', max: 10 })).props.reminders?.max).toBe(10)
  })

  test('should refuse an interval under an hour or not a duration', () => {
    for (const every of ['59m', '5m', '0h', '1w', 'daily']) {
      expect(() => decodeRequest(withReminders({ every }))).toThrow()
    }
  })

  test('should refuse a max outside 1 to 10', () => {
    for (const max of [0, 11, 2.5]) {
      expect(() => decodeRequest(withReminders({ every: '24h', max }))).toThrow()
    }
  })
})

const committeeRequest = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(ApprovalRequestActionSchema)({
    name: 'askCommittee',
    type: 'approval',
    operator: 'request',
    props: {
      approvers: ['alice@acme.test', 'bob@acme.test', 'carol@acme.test'],
      message: 'Approve the purchase?',
      ...props,
    },
  })

describe('ApprovalRequestActionSchema require', () => {
  test.each(['any', 'all', 'majority', 1, 2, 50])('accepts require %p', (require) => {
    expect(committeeRequest({ require })._tag).toBe('Success')
  })

  test.each([0, 51, 1.5, 'most'])('refuses require %p', (require) => {
    expect(committeeRequest({ require })._tag).toBe('Failure')
  })

  test('refuses a quorum beside custom options, naming both', () => {
    const result = committeeRequest({
      require: 'all',
      options: [{ value: 'yes' }, { value: 'no' }],
    })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('"require"')
  })

  test('accepts custom options when the first answer decides', () => {
    expect(
      committeeRequest({ require: 'any', options: [{ value: 'yes' }, { value: 'no' }] })._tag
    ).toBe('Success')
  })
})

describe('ApprovalRequestActionSchema record', () => {
  test('accepts a request attached to a locked record', () => {
    const result = Schema.decodeSync(ApprovalRequestActionSchema)({
      name: 'review',
      type: 'approval',
      operator: 'request',
      props: {
        message: 'Please review the contract',
        record: { table: 'contracts', id: '{{trigger.data.input.recordId}}', lock: true },
      },
    })
    expect(result.props.record?.lock).toBe(true)
  })

  test('refuses a record without its table', () => {
    expect(() =>
      Schema.decodeUnknownSync(ApprovalRequestActionSchema)({
        name: 'review',
        type: 'approval',
        operator: 'request',
        props: { message: 'Please review', record: { id: '7' } },
      })
    ).toThrow()
  })
})

describe('ApprovalRequestActionSchema tables', () => {
  test('accepts a request attached to two locked tables', () => {
    const result = Schema.decodeSync(ApprovalRequestActionSchema)({
      name: 'budgetReview',
      type: 'approval',
      operator: 'request',
      props: {
        message: 'Please approve the 2027 budget',
        tables: { names: ['budget_lines', 'budget_totals'], lock: true },
      },
    })
    expect(result.props.tables?.names).toEqual(['budget_lines', 'budget_totals'])
    expect(result.props.tables?.lock).toBe(true)
  })

  test('refuses an empty list of tables', () => {
    expect(() =>
      Schema.decodeSync(ApprovalRequestActionSchema)({
        name: 'budgetReview',
        type: 'approval',
        operator: 'request',
        props: { message: 'Please approve', tables: { names: [] } },
      })
    ).toThrow()
  })

  test('refuses more than twenty tables', () => {
    const names = Array.from({ length: 21 }, (_, index) => `ledger_${index + 1}`)
    expect(() =>
      Schema.decodeSync(ApprovalRequestActionSchema)({
        name: 'budgetReview',
        type: 'approval',
        operator: 'request',
        props: { message: 'Please approve', tables: { names } },
      })
    ).toThrow()
  })
})
