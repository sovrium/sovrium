/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_AUTOMATIONS_HINTS, migrationHintForRemovedAutomationsKey } from './removed-keys'

describe('migrationHintForRemovedAutomationsKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedAutomationsKey('automations[0]', 'name')).toBeUndefined()
    expect(
      migrationHintForRemovedAutomationsKey('automations[0].actions[1]', 'type')
    ).toBeUndefined()
  })

  test('refuses `aiAccess` on an automation, naming `requiredRole`', () => {
    const hint = migrationHintForRemovedAutomationsKey('automations[2]', 'aiAccess')
    expect(hint).toContain('`aiAccess` has been removed from automations')
    expect(hint).toContain('`requiredRole`')
    expect(
      migrationHintForRemovedAutomationsKey('automations[2].trigger', 'aiAccess')
    ).toBeUndefined()
  })

  test("refuses `maxQueueSize` on a step's props, naming `interval`", () => {
    const hint = migrationHintForRemovedAutomationsKey(
      'automations[2].actions[0].props',
      'maxQueueSize'
    )
    expect(hint).toContain('`maxQueueSize` has been removed from a `delay/queue` step')
    expect(hint).toContain('`interval`')
  })

  test('finds a step nested in a branch', () => {
    expect(
      migrationHintForRemovedAutomationsKey(
        'automations[0].actions[1].props.paths[0].actions[0].props',
        'maxQueueSize'
      )
    ).toContain('has been removed')
  })

  test("refuses `waitForCompletion` on a step's props, naming `mode`", () => {
    const hint = migrationHintForRemovedAutomationsKey(
      'automations[0].actions[0].props',
      'waitForCompletion'
    )
    expect(hint).toContain('`waitForCompletion` has been removed from an `automation/call` step')
    expect(hint).toContain('`mode`')
  })

  test("refuses `timeout` in a step's props, naming the step-level `timeout`", () => {
    const hint = migrationHintForRemovedAutomationsKey('automations[0].actions[3].props', 'timeout')
    expect(hint).toContain('`props.timeout` has been removed')
    expect(hint).toContain('step-level `timeout`')
  })

  test('says nothing about `maxQueueSize` on the step itself', () => {
    expect(
      migrationHintForRemovedAutomationsKey('automations[0].actions[1]', 'maxQueueSize')
    ).toBeUndefined()
  })

  test("refuses `provider` and `model` on a step's props, naming AI_PROVIDER and AI_MODEL", () => {
    expect(
      migrationHintForRemovedAutomationsKey('automations[0].actions[1].props', 'provider')
    ).toContain('`AI_PROVIDER`')
    expect(
      migrationHintForRemovedAutomationsKey('automations[0].actions[1].props', 'model')
    ).toContain('`AI_MODEL`')
  })

  test('names STT_MODEL for a transcription step', () => {
    expect(
      migrationHintForRemovedAutomationsKey('automations[2].actions[0].props', 'model')
    ).toContain('`STT_MODEL`')
  })

  test('answers for a step nested under a branch', () => {
    expect(
      migrationHintForRemovedAutomationsKey(
        'automations[0].actions[1].props.paths[0].actions[0].props',
        'model'
      )
    ).toContain('`AI_MODEL`')
  })

  test("refuses an agent's `model` and its knowledge-retrieval tuning, naming the variables", () => {
    expect(migrationHintForRemovedAutomationsKey('agents[0]', 'model')).toContain('`AI_MODEL`')
    expect(
      migrationHintForRemovedAutomationsKey('agents[1].memory.knowledge', 'retrievalLimit')
    ).toContain('`AI_RAG_MAX_RESULTS`')
    expect(
      migrationHintForRemovedAutomationsKey('agents[1].memory.knowledge', 'similarityThreshold')
    ).toContain('`AI_RAG_SIMILARITY`')
  })

  test("says nothing about `model` outside a step's props or an agent", () => {
    expect(migrationHintForRemovedAutomationsKey('automations[0]', 'model')).toBeUndefined()
    expect(migrationHintForRemovedAutomationsKey('agents[0].memory', 'model')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_AUTOMATIONS_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
