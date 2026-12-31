/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SUMMARY_MAX_BYTES } from '@/domain/models/api/config'
import {
  alsoLetGo,
  heldOnDoor,
  NOTHING_WRITTEN,
  WHERE_TO_ALLOW,
} from './edit-operation-consent-words-service'

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

describe('alsoLetGo', () => {
  const summary = `Removing Note from Clients would delete the value 1 client hold. ${NOTHING_WRITTEN}`

  test('names what an earlier change took out, before the closing words', () => {
    expect(alsoLetGo(summary, ['Phone of 1 client'])).toBe(
      `Removing Note from Clients would delete the value 1 client hold. It would also delete Phone of 1 client, taken out by an earlier change. ${NOTHING_WRITTEN}`
    )
    expect(alsoLetGo(summary, [])).toBe(summary)
  })

  test('names three at most, and counts the others', () => {
    const named = [
      'A of 1 client',
      'B of 2 clients',
      'C of 3 clients',
      'D of 1 client',
      'E of 1 client',
    ]
    expect(alsoLetGo('It goes.', named)).toBe(
      'It goes. It would also delete A of 1 client, B of 2 clients, C of 3 clients and 2 more details, taken out by an earlier change.'
    )
  })

  test('counts them when their names do not fit, at the doors that say the most', () => {
    const named = [
      'Preferred delivery address, with its opening and closing hours',
      'Emergency phone number, home or work',
      'Notes of the last call before the first order',
    ].map((name) => `${name} of an unknown number of delivery clients`)
    const counted = 'It would also delete 3 more details, taken out by earlier changes.'
    const answered = heldOnDoor(alsoLetGo(summary, named), 'terminal')
    expect(answered).toBe(
      `Removing Note from Clients would delete the value 1 client hold. ${counted} ${NOTHING_WRITTEN} ${WHERE_TO_ALLOW}`
    )

    // A summary with no room left makes some: the sentence is never left out.
    const long = `Removing it. ${'It also takes one more thing out of the app. '.repeat(8)}${NOTHING_WRITTEN}`
    const full = heldOnDoor(alsoLetGo(long, named.slice(0, 1)), 'terminal')
    expect(full).toContain('It would also delete 1 more detail, taken out by an earlier change.')
    expect(full.startsWith('Removing it. It also takes')).toBe(true)
    expect(bytesOf(full)).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
  })
})

describe('heldOnDoor', () => {
  const held = `An automation would email each new booking outside the app. ${NOTHING_WRITTEN}`

  test('the desktop builder keeps the summary as it is', () => {
    expect(heldOnDoor(held, 'desktop')).toBe(held)
  })

  test('any other door ends saying where the person can allow it, once', () => {
    const answered = heldOnDoor(held, 'terminal')
    expect(answered).toBe(`${held} ${WHERE_TO_ALLOW}`)
    expect(heldOnDoor(answered, 'terminal')).toBe(answered)
  })

  test('a summary with no closing sentence gets both', () => {
    expect(heldOnDoor('It would open 3 clients to anyone.', 'terminal')).toBe(
      `It would open 3 clients to anyone. ${NOTHING_WRITTEN} ${WHERE_TO_ALLOW}`
    )
  })

  test('a full summary leaves out its last whole sentences to fit', () => {
    const sentences = Array.from(
      { length: 12 },
      (_, index) => `Sentence ${String(index + 1)} says what was found here.`
    )
    const answered = heldOnDoor(`${sentences.join(' ')} ${NOTHING_WRITTEN}`, 'terminal')
    expect(bytesOf(answered)).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
    expect(answered.startsWith('Sentence 1 says what was found here.')).toBe(true)
    expect(answered.endsWith(`${NOTHING_WRITTEN} ${WHERE_TO_ALLOW}`)).toBe(true)
    expect(answered).not.toContain('Sentence 12')
  })
})
