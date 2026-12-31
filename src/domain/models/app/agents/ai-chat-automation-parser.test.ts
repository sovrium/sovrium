/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseAutomationIntent, type AutomationCandidate } from './ai-chat-automation-parser'

const weeklyReport: AutomationCandidate = { name: 'weekly-report', triggerType: 'manual' }
const dailySync: AutomationCandidate = { name: 'daily-sync', triggerType: 'cron' }
const monthlyCleanup: AutomationCandidate = { name: 'monthly-cleanup', triggerType: 'manual' }

const automations: ReadonlyArray<AutomationCandidate> = [weeklyReport, dailySync, monthlyCleanup]

describe('parseAutomationIntent', () => {
  describe('trigger verb detection', () => {
    test('returns undefined when no trigger verb is present', () => {
      expect(parseAutomationIntent('the weekly report looks great', automations)).toBeUndefined()
    })

    test('returns undefined for a benign mention with no verb', () => {
      expect(parseAutomationIntent('What is the weekly-report?', automations)).toBeUndefined()
    })

    test('recognises "run" as a trigger verb', () => {
      const intent = parseAutomationIntent('Run the weekly report', automations)
      expect(intent).toEqual({ matched: 'found', automation: weeklyReport })
    })

    test('recognises "trigger" as a trigger verb', () => {
      const intent = parseAutomationIntent('Trigger weekly-report now', automations)
      expect(intent).toEqual({ matched: 'found', automation: weeklyReport })
    })

    test('recognises "execute" as a trigger verb', () => {
      const intent = parseAutomationIntent('Execute the monthly-cleanup', automations)
      expect(intent).toEqual({ matched: 'found', automation: monthlyCleanup })
    })

    test('recognises "launch" as a trigger verb', () => {
      const intent = parseAutomationIntent('Launch weekly-report', automations)
      expect(intent).toEqual({ matched: 'found', automation: weeklyReport })
    })
  })

  describe('name matching', () => {
    test('matches an automation by its exact kebab-case name', () => {
      const intent = parseAutomationIntent('Run the daily-sync automation', automations)
      expect(intent).toEqual({ matched: 'found', automation: dailySync })
    })

    test('matches an automation when the message writes the name informally', () => {
      // "weekly report" (space) still resolves to the `weekly-report` automation.
      const intent = parseAutomationIntent('Run the weekly report', automations)
      expect(intent).toEqual({ matched: 'found', automation: weeklyReport })
    })

    test('matches a non-manual automation so it can be politely refused', () => {
      // The parser only detects intent; triggerability is decided downstream.
      const intent = parseAutomationIntent('Run daily-sync', automations)
      expect(intent).toEqual({ matched: 'found', automation: dailySync })
    })

    test('prefers the longest-named automation when several names match', () => {
      const overlapping: ReadonlyArray<AutomationCandidate> = [
        { name: 'report', triggerType: 'manual' },
        { name: 'weekly-report', triggerType: 'manual' },
      ]
      const intent = parseAutomationIntent('Run the weekly-report', overlapping)
      expect(intent).toEqual({
        matched: 'found',
        automation: { name: 'weekly-report', triggerType: 'manual' },
      })
    })
  })

  describe('unknown automation', () => {
    test('returns matched:"unknown" when a trigger verb names no declared automation', () => {
      const intent = parseAutomationIntent('Run the nonexistent-automation', automations)
      expect(intent).toEqual({ matched: 'unknown' })
    })

    test('returns matched:"unknown" against an empty automation list', () => {
      const intent = parseAutomationIntent('Run something', [])
      expect(intent).toEqual({ matched: 'unknown' })
    })
  })
})
