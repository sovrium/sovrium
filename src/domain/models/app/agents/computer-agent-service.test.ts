/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AGENT_READ_TEXT_MAX_CHARS,
  agentOfferedUnder,
  computerFileFacts,
  computerTool,
  computerToolsOutOfReach,
  readAnswerForModel,
} from './computer-agent-service'
import type { Agent } from './agent'

const ACTIONS = [
  'computer.list',
  'computer.read',
  'computer.search',
  'computer.notify',
  'computer.open',
  'computer.clipboard',
  'record.create',
]

describe('computerToolsOutOfReach', () => {
  test('every computer tool with the family off, the desktop tools without the desktop app', () => {
    expect(computerToolsOutOfReach(ACTIONS, { on: false, desktop: false })).toEqual(
      ACTIONS.slice(0, 6)
    )
    expect(computerToolsOutOfReach(ACTIONS, { on: true, desktop: false })).toEqual([
      'computer.notify',
      'computer.open',
      'computer.clipboard',
    ])
    expect(computerToolsOutOfReach(ACTIONS, { on: true, desktop: true })).toEqual([])
  })
})

describe('agentOfferedUnder', () => {
  test('leaves out the tools that cannot act, and keeps the others', () => {
    const agent = { name: 'filer', tools: { actions: ACTIONS } } as unknown as Agent
    expect(agentOfferedUnder(agent, { on: true, desktop: false }).tools?.actions).toEqual([
      'computer.list',
      'computer.read',
      'computer.search',
      'record.create',
    ])
  })
})

describe('computerTool', () => {
  test('names the folders the agent may reach', () => {
    const tool = computerTool('computer.read', ['contracts', 'contracts-filed'])
    expect(tool.function.description).toContain('contracts, contracts-filed')
    expect(JSON.stringify(tool.function.parameters)).toContain('contracts-filed')
  })

  test('describes what search and clipboard take', () => {
    expect(
      JSON.stringify(computerTool('computer.search', ['contracts']).function.parameters)
    ).toContain('query')
    expect(
      JSON.stringify(computerTool('computer.clipboard', ['contracts']).function.parameters)
    ).toContain('text')
  })
})

describe('readAnswerForModel', () => {
  test('hands a short text whole', () => {
    const output = { path: 'a.txt', text: 'short' }
    expect(readAnswerForModel(output)).toBe(output)
  })

  test('cuts a long text to its start, and says so', () => {
    const text = `${'a'.repeat(AGENT_READ_TEXT_MAX_CHARS)}END`
    const answer = readAnswerForModel({ path: 'ledger.csv', size: text.length, text })
    expect(String(answer['text'])).not.toContain('END')
    expect(answer['truncated']).toBe(true)
    expect(String(answer['note'])).toContain('cut')
    expect(answer['size']).toBe(text.length)
  })
})

describe('computerFileFacts', () => {
  test('keeps the folder, path, size, time and hash of a read, never its text', () => {
    const facts = computerFileFacts(
      'computer.read',
      { folder: 'contracts', path: 'a.txt' },
      {
        path: 'a.txt',
        size: 12,
        modifiedAt: '2026-12-14T10:00:00.000Z',
        sha256: 'ab',
        text: 'IBAN',
      }
    )
    expect(facts).toEqual({
      action: 'computer.read',
      folder: 'contracts',
      path: 'a.txt',
      size: 12,
      modifiedAt: '2026-12-14T10:00:00.000Z',
      sha256: 'ab',
    })
    expect(JSON.stringify(facts)).not.toContain('IBAN')
  })

  test('keeps nothing for another action, or an answer naming no file', () => {
    expect(computerFileFacts('record.read', {}, { path: 'a' })).toBeUndefined()
    expect(computerFileFacts('computer.list', { folder: 'x' }, { entries: [] })).toBeUndefined()
  })
})
