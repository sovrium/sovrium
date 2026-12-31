/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isEngineFunctionNamedAfter,
  triggerDropStatements,
  type TableTrigger,
} from './postgres-engine-triggers'

const trigger = (name: string, fn: string, calledElsewhere = false): TableTrigger => ({
  ...{ name, function: fn, calledElsewhere },
})

const FORMULAS = trigger('trigger_compute_members_formulas', 'compute_members_formulas')
const HAND_MADE = trigger('audit_members', 'audit_changes')

const dropped = (triggers: readonly TableTrigger[], leaving: readonly TableTrigger[]) =>
  triggerDropStatements({ relation: 'members', triggers, leaving, names: ['members'] })

describe('isEngineFunctionNamedAfter', () => {
  test('reads the table a function was written for', () => {
    expect(isEngineFunctionNamedAfter('prevent_members_autonumber_update', 'members')).toBe(true)
    expect(isEngineFunctionNamedAfter('prevent_membership_update', 'members')).toBe(false)
    expect(isEngineFunctionNamedAfter('audit_members_changes', 'members')).toBe(false)
  })
})

describe('triggerDropStatements', () => {
  test('a trigger goes with the function it calls', () => {
    expect(dropped([FORMULAS, HAND_MADE], [FORMULAS])).toEqual([
      'DROP TRIGGER IF EXISTS trigger_compute_members_formulas ON members',
      'DROP FUNCTION IF EXISTS compute_members_formulas()',
    ])
  })

  test('a function made by hand stays', () => {
    expect(dropped([HAND_MADE], [HAND_MADE])).toEqual([
      'DROP TRIGGER IF EXISTS audit_members ON members',
    ])
  })

  test('a function still called stays, from this table or another', () => {
    const twin = trigger('another_trigger', FORMULAS.function)
    expect(dropped([FORMULAS, twin], [FORMULAS])).toHaveLength(1)
    const shared = { ...FORMULAS, calledElsewhere: true }
    expect(dropped([shared], [shared])).toHaveLength(1)
  })
})
