/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DateTime } from 'effect'
import {
  agentBudgetDay,
  agentCallRefusalSentence,
  callEstimate,
  DEFAULT_QUOTABLE_FILE_CHARACTERS,
  quotableFileCharacters,
  secondsUntilNextUtcDay,
} from './agent-daily-budget-service'

describe('agentBudgetDay', () => {
  test('is the UTC calendar day, whatever the zone of the instant', () => {
    const lateEvening = DateTime.makeZonedUnsafe(Date.parse('2026-11-12T23:30:00Z'), {
      timeZone: 'Pacific/Auckland',
    })
    expect(agentBudgetDay(lateEvening)).toBe('2026-11-12')
  })

  test('changes at midnight UTC', () => {
    expect(agentBudgetDay(DateTime.makeUnsafe('2026-11-12T23:59:59.999Z'))).toBe('2026-11-12')
    expect(agentBudgetDay(DateTime.makeUnsafe('2026-11-13T00:00:00.000Z'))).toBe('2026-11-13')
  })
})

describe('secondsUntilNextUtcDay', () => {
  test('counts the whole seconds to the next midnight UTC', () => {
    expect(secondsUntilNextUtcDay(DateTime.makeUnsafe('2026-11-12T23:00:00.000Z'))).toBe(3600)
    expect(secondsUntilNextUtcDay(DateTime.makeUnsafe('2026-11-12T00:00:00.000Z'))).toBe(86_400)
  })

  test('is at least one second', () => {
    expect(secondsUntilNextUtcDay(DateTime.makeUnsafe('2026-11-12T23:59:59.999Z'))).toBe(1)
  })

  test('ignores the zone of the instant', () => {
    const zoned = DateTime.makeZonedUnsafe(Date.parse('2026-11-12T23:00:00Z'), {
      timeZone: 'Pacific/Auckland',
    })
    expect(secondsUntilNextUtcDay(zoned)).toBe(3600)
  })
})

const bounds = { files: DEFAULT_QUOTABLE_FILE_CHARACTERS, answerCap: 200 }
const text = (characters: number) => ({ characters, files: 0, images: 0 })

describe('callEstimate', () => {
  test('is one token per four characters sent, rounded up, plus the answer cap', () => {
    expect(callEstimate(text(9), bounds)).toBe(3 + 200)
    expect(callEstimate(text(8), bounds)).toBe(2 + 200)
  })

  test('reserves the whole answer cap, 4,096 tokens when it is the default', () => {
    expect(callEstimate(text(0), { ...bounds, answerCap: 4096 })).toBe(4096)
  })

  test('counts 1,600 tokens per image', () => {
    expect(callEstimate({ characters: 8, files: 0, images: 2 }, bounds)).toBe(2 + 3200 + 200)
  })

  test('counts what may be quoted of each file, rounded up once with the text', () => {
    expect(callEstimate({ characters: 2, files: 1, images: 0 }, bounds)).toBe(
      Math.ceil(20_002 / 4) + 200
    )
  })
})

describe('quotableFileCharacters', () => {
  test("is each file's bound, the files together at most the call's", () => {
    expect(quotableFileCharacters(1, DEFAULT_QUOTABLE_FILE_CHARACTERS)).toBe(20_000)
    expect(quotableFileCharacters(2, DEFAULT_QUOTABLE_FILE_CHARACTERS)).toBe(40_000)
    expect(quotableFileCharacters(3, DEFAULT_QUOTABLE_FILE_CHARACTERS)).toBe(50_000)
  })

  test('is nothing without a file', () => {
    expect(quotableFileCharacters(0, DEFAULT_QUOTABLE_FILE_CHARACTERS)).toBe(0)
  })
})

describe('agentCallRefusalSentence', () => {
  test('names the agent for a spent day', () => {
    expect(agentCallRefusalSentence('kit-rush', 'budget-exhausted')).toBe(
      "Daily token budget exhausted for agent 'kit-rush'."
    )
  })

  test('says the day could not be read', () => {
    expect(agentCallRefusalSentence('kit-rush', 'budget-unreadable')).toBe(
      "The agent's daily token budget could not be read, so the agent was not asked. Try again in a moment."
    )
  })
})
