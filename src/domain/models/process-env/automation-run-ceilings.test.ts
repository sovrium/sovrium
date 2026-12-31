/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_APPROVAL_EMAILS_PER_HOUR,
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_MAX_STEP_OUTPUT_BYTES,
  parseSovriumAutomationApprovalEmailsPerHour,
  parseSovriumAutomationMaxRunSteps,
  parseSovriumAutomationMaxStepOutputBytes,
  resolveAutomationApprovalEmailsPerHour,
  resolveAutomationMaxRunSteps,
  resolveAutomationMaxStepOutputBytes,
  runStepCeilingError,
  stepOutputBoundError,
} from './automation-run-ceilings'

const outputBytes = (value: string | undefined) =>
  parseSovriumAutomationMaxStepOutputBytes({ SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: value })

describe('parseSovriumAutomationMaxStepOutputBytes', () => {
  test('unset, empty or blank is 33554432 (32 MiB)', () => {
    expect(DEFAULT_MAX_STEP_OUTPUT_BYTES).toBe(33_554_432)
    expect(parseSovriumAutomationMaxStepOutputBytes({})).toBe(33_554_432)
    expect(outputBytes('')).toBe(33_554_432)
    expect(outputBytes(' ')).toBe(33_554_432)
  })

  test('accepts a whole number from 65536 to 268435456, bounds included', () => {
    expect(outputBytes('65536')).toBe(65_536)
    expect(outputBytes('268435456')).toBe(268_435_456)
  })

  test.each(['65535', '268435457', '0', '-1', '64k', '1e6', '70000.5'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => outputBytes(value)).toThrow(
        `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES must be a whole number between 65536 and 268435456; "${value}" is not one.`
      )
    }
  )

  test('resolves the default for work under way rather than throwing', () => {
    expect(
      resolveAutomationMaxStepOutputBytes({ SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' })
    ).toBe(65_536)
    expect(
      resolveAutomationMaxStepOutputBytes({ SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '1' })
    ).toBe(33_554_432)
  })

  test('the failure names the step, the size, the bound and the variable', () => {
    expect(stepOutputBoundError('renderNote', 100_015, 65_536)).toBe(
      "Step 'renderNote' returned 100015 bytes of output, more than one step may keep (65536, SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES)."
    )
  })
})

const steps = (value: string | undefined) =>
  parseSovriumAutomationMaxRunSteps({ SOVRIUM_AUTOMATION_MAX_RUN_STEPS: value })

describe('parseSovriumAutomationMaxRunSteps', () => {
  test('unset, empty or blank is 100000', () => {
    expect(DEFAULT_MAX_RUN_STEPS).toBe(100_000)
    expect(parseSovriumAutomationMaxRunSteps({})).toBe(100_000)
    expect(steps('')).toBe(100_000)
    expect(steps('  ')).toBe(100_000)
  })

  test('accepts a whole number from 10 to 10000000, bounds included', () => {
    expect(steps('10')).toBe(10)
    expect(steps(' 40 ')).toBe(40)
    expect(steps('10000000')).toBe(10_000_000)
  })

  test.each(['9', '10000001', '0', '-40', '1.5', '1e5', '100k', 'Infinity'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => steps(value)).toThrow(
        `SOVRIUM_AUTOMATION_MAX_RUN_STEPS must be a whole number between 10 and 10000000; "${value}" is not one.`
      )
    }
  )
})

describe('resolveAutomationMaxRunSteps', () => {
  test('answers the value when valid and the default otherwise, never throwing', () => {
    expect(resolveAutomationMaxRunSteps({ SOVRIUM_AUTOMATION_MAX_RUN_STEPS: '40' })).toBe(40)
    expect(resolveAutomationMaxRunSteps({})).toBe(100_000)
    expect(resolveAutomationMaxRunSteps({ SOVRIUM_AUTOMATION_MAX_RUN_STEPS: '5' })).toBe(100_000)
  })
})

describe('runStepCeilingError', () => {
  test('names the ceiling, the variable and the step that did not run', () => {
    expect(runStepCeilingError(100_000, 'printLabel')).toBe(
      "Run stopped: it reached 100000 step executions, the most one run may execute (SOVRIUM_AUTOMATION_MAX_RUN_STEPS); step 'printLabel' did not run."
    )
  })
})

const emails = (value: string | undefined) =>
  parseSovriumAutomationApprovalEmailsPerHour({
    SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: value,
  })

describe('parseSovriumAutomationApprovalEmailsPerHour', () => {
  test('unset, empty or blank is 200', () => {
    expect(DEFAULT_APPROVAL_EMAILS_PER_HOUR).toBe(200)
    expect(parseSovriumAutomationApprovalEmailsPerHour({})).toBe(200)
    expect(emails(' ')).toBe(200)
  })

  test('accepts 0, which sends none, up to 1000000', () => {
    expect(emails('0')).toBe(0)
    expect(emails('3')).toBe(3)
    expect(emails('1000000')).toBe(1_000_000)
  })

  test.each(['1000001', '-1', '2.5', 'ten', '1e3'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => emails(value)).toThrow(
        `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR must be a whole number between 0 and 1000000; "${value}" is not one.`
      )
    }
  )

  test('a run under way reads the default for an invalid value, never throwing', () => {
    expect(
      resolveAutomationApprovalEmailsPerHour({ SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: 'x' })
    ).toBe(200)
  })
})
