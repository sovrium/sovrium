/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import { PHONE_CODES } from '@/domain/models/app/auth/phone-sign-in-service'
import { confirmedNumberChange, failedConfirmationAnswer } from './phone-number-confirmation'

/** The answer for a failed write, with the console quiet while it is logged. */
const answerFor = async (
  holder: { readonly id: string } | null,
  failure: unknown = new Error('connection reset')
) => {
  const quiet = [
    spyOn(console, 'error').mockImplementation(() => undefined),
    spyOn(process.stderr, 'write').mockImplementation(() => true),
    spyOn(process.stdout, 'write').mockImplementation(() => true),
  ]
  try {
    return await failedConfirmationAnswer(failure, () => Promise.resolve(holder), 'berenice')
  } finally {
    quiet.forEach((spy) => spy.mockRestore())
  }
}

describe('failedConfirmationAnswer', () => {
  test('a number confirmed on another account meanwhile answers 409', async () => {
    const answer = await answerFor({ id: 'rosalie' })
    expect(answer.statusCode).toBe(409)
    expect(answer.body?.code).toBe(PHONE_CODES.unavailable)
  })

  test('any other failure answers 500, never 409', async () => {
    expect((await answerFor(null)).statusCode).toBe(500)
    expect((await answerFor({ id: 'berenice' })).statusCode).toBe(500)
  })

  test('a holder that cannot be read is no holder: 500', async () => {
    const quiet = spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      const answer = await failedConfirmationAnswer(
        new Error('connection reset'),
        () => Promise.reject(new Error('still down')),
        'berenice'
      )
      expect(answer.statusCode).toBe(500)
    } finally {
      quiet.mockRestore()
    }
  })
})

describe('confirmedNumberChange', () => {
  const account = { name: 'Bérénice', email: 'berenice@example.com', language: 'fr' }

  test('a first number replaces nothing', () => {
    expect(confirmedNumberChange('berenice', account, '+33639982344').formerNumber).toBeUndefined()
  })

  test('a confirmed number taken over by another one is the former number', () => {
    const before = { ...account, phoneNumber: '+33639982233', phoneNumberVerified: true }
    expect(confirmedNumberChange('berenice', before, '+33639982344')).toEqual({
      userId: 'berenice',
      email: 'berenice@example.com',
      name: 'Bérénice',
      language: 'fr',
      formerNumber: '+33639982233',
    })
  })

  test('the same number confirmed again, or one never confirmed, replaces nothing', () => {
    const same = { ...account, phoneNumber: '+33639982344', phoneNumberVerified: true }
    const unconfirmed = { ...account, phoneNumber: '+33639982233', phoneNumberVerified: false }
    expect(confirmedNumberChange('berenice', same, '+33639982344').formerNumber).toBeUndefined()
    expect(
      confirmedNumberChange('berenice', unconfirmed, '+33639982344').formerNumber
    ).toBeUndefined()
  })
})
