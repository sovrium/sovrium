/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { callsActions, scriptCallsOf } from './script-calls'

const inScript = (body: string): string => `async function execute(context) {\n${body}\n}`

describe('scriptCallsOf', () => {
  test.each([
    'return { asked: context.inputData.p.trim() }',
    "await context.actions.record.create({ table: 'badges', data: {} })",
    "await context.actions['record'].create({ table: 'badges' })",
    "await context.actions.ref('welcome', { email })",
    'const { actions, log } = context\nawait actions.http.get({ url })',
    'const actions = context.actions\nawait actions.http.get({ url })',
    'const act = context.actions;\nawait act.http.get({ url })',
    'const { record, http } = context.actions\nawait record.create({})\nawait http.get({})',
    'const records = context.actions.record\nawait records.update({})',
    "context.log.info('3 actions[0] left') // actions[name]",
    "await context.actions.automation.call({ name: 'welcome', inputData: { a: b } })",
    "await context.actions.ai.agent({ agent: 'desk', prompt })",
  ])('finds every call it makes named: %s', (body) => {
    expect(scriptCallsOf(inScript(body))).toEqual({
      namesCreateUser: false,
      worksOutAction: false,
      worksOutAutomation: false,
      worksOutAgent: false,
    })
  })

  test.each([
    'await context.actions[family][operator](props)',
    'await context.actions.auth[operator](props)',
    'await context.actions.ref(name, {})',
    "await context.actions.ref('open-' + kind, {})",
    'await context.actions.ref(`open-${kind}`, {})',
    'const act = context.actions\nawait act[family].create({})',
    'const { actions: act } = context\nawait act[family].create({})',
    'const { auth } = context.actions\nawait auth[operator]({})',
    'const { ref } = context.actions\nawait ref(name)',
    'const accounts = context.actions.auth\nawait accounts[operator]({})',
    'const { ...every } = context.actions',
    'await run(context.actions)',
    'await context[part].auth.create({})',
  ])('sees an action called under a name worked out: %s', (body) => {
    expect(scriptCallsOf(inScript(body)).worksOutAction).toBe(true)
  })

  test('sees the account action by its name, wherever it stands', () => {
    const body = 'const { createUser } = context.actions.auth\nawait createUser(person)'
    expect(scriptCallsOf(inScript(body)).namesCreateUser).toBe(true)
  })

  test('sees an automation and an agent called under a name worked out', () => {
    const calls = scriptCallsOf(
      inScript(
        'await context.actions.automation.call({ name: next })\nawait context.actions.ai.agent(task)'
      )
    )
    expect(calls).toMatchObject({ worksOutAutomation: true, worksOutAgent: true })
  })
})

describe('callsActions', () => {
  test('is false for a script that only computes, whatever its comments say', () => {
    expect(callsActions(inScript('return crypto.randomUUID() // no actions'))).toBe(false)
    expect(callsActions(inScript("return context.actions.http.get({ url: 'x' })"))).toBe(true)
  })
})
