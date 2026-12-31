/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CONFIDENTIAL_WITHHELD_NOTE,
  confidentialStepOutline,
  isConfidentialAutomation,
  isConfidentialAutomationNamed,
  isConfidentialRun,
  withheldError,
} from './confidential-run-service'

describe('confidential runs', () => {
  test('only an explicit true marks an automation confidential', () => {
    expect(isConfidentialAutomation({ confidential: true })).toBe(true)
    expect(isConfidentialAutomation({ confidential: false })).toBe(false)
    expect(isConfidentialAutomation({})).toBe(false)
    expect(isConfidentialAutomation(undefined)).toBe(false)
  })

  test('an automation is found by its exact name', () => {
    const app = {
      automations: [{ name: 'payroll', confidential: true }, { name: 'payroll-plain' }],
    }
    expect(isConfidentialAutomationNamed(app, 'payroll')).toBe(true)
    expect(isConfidentialAutomationNamed(app, 'payroll-plain')).toBe(false)
    expect(isConfidentialAutomationNamed(app, 'missing')).toBe(false)
    expect(isConfidentialAutomationNamed(undefined, 'payroll')).toBe(false)
  })

  test('a confidential error reads as the withheld note, and no error stays none', () => {
    expect(withheldError(true, 'Bank refused account FR76')).toBe(CONFIDENTIAL_WITHHELD_NOTE)
    expect(withheldError(true, undefined)).toBeUndefined()
    expect(withheldError(false, 'Bank refused account FR76')).toBe('Bank refused account FR76')
  })
})

describe('isConfidentialRun', () => {
  test('a run is confidential when its automation declares it, or when it carries the mark', () => {
    expect(isConfidentialRun({ automation: { confidential: true } })).toBe(true)
    expect(isConfidentialRun({ automation: { confidential: false }, confidential: true })).toBe(
      true
    )
    expect(isConfidentialRun({ confidential: true })).toBe(true)
  })

  test('a run neither its automation nor its mark declares confidential keeps its values', () => {
    expect(isConfidentialRun({ automation: { confidential: false } })).toBe(false)
    expect(isConfidentialRun({ automation: undefined, confidential: false })).toBe(false)
    expect(isConfidentialRun({})).toBe(false)
  })
})

describe('confidentialStepOutline', () => {
  const command = {
    exitCode: 3,
    stdout: 'archived',
    stderr: 'already archived',
    stdoutTruncated: false,
    stderrTruncated: false,
    durationMs: 120,
  }

  test("a command step's output keeps its exit code and duration only", () => {
    expect(confidentialStepOutline(command)).toEqual({ exitCode: 3, durationMs: 120 })
    expect(confidentialStepOutline({ ...command, exitCode: null })).toEqual({
      exitCode: null,
      durationMs: 120,
    })
  })

  test('a kept outline answers the same again', () => {
    expect(confidentialStepOutline({ exitCode: 0, durationMs: 5 })).toEqual({
      exitCode: 0,
      durationMs: 5,
    })
  })

  test('a computer step outline, its duration alone, keeps itself', () => {
    expect(confidentialStepOutline({ durationMs: 12 })).toEqual({ durationMs: 12 })
    expect(confidentialStepOutline({ durationMs: '12' })).toBeUndefined()
  })

  test('every other output keeps nothing', () => {
    for (const output of [
      undefined,
      null,
      'text',
      [1, 2],
      {},
      { exitCode: 0 },
      { exitCode: 0, durationMs: 5, extra: 'value' },
      { ...command, note: 'value' },
      { exitCode: '0', durationMs: 5 },
      { exitCode: 0, durationMs: Number.NaN },
    ]) {
      expect(confidentialStepOutline(output)).toBeUndefined()
    }
  })
})
