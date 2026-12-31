/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentStepToolRecord } from './agent-step-tool-record-service'

describe('agentStepToolRecord', () => {
  test('lists the tools that ran, a failed run included, and records nothing failed', () => {
    expect(
      agentStepToolRecord([
        { name: 'record.create', outcome: 'ok', content: 'ok' },
        { name: 'registry__lookup', outcome: 'failed', content: 'Error: timed out.' },
        { name: 'record.delete', outcome: 'denied', content: 'Error: denied.' },
      ])
    ).toEqual({ toolsUsed: ['record.create', 'registry__lookup'] })
  })

  test('records a call to an undeclared server as failed, by server, and never as used', () => {
    expect(
      agentStepToolRecord([
        {
          name: 'filings__annual_accounts',
          outcome: 'failed',
          content: 'Error: the MCP server "filings" is not declared.',
          undeclaredServer: 'filings',
        },
      ])
    ).toEqual({
      toolsUsed: [],
      failedTools: [
        {
          name: 'filings__annual_accounts',
          server: 'filings',
          error: 'Error: the MCP server "filings" is not declared.',
        },
      ],
    })
  })

  test('keeps the files its computer tools reached, never what they hold', () => {
    const file = { action: 'computer.read', folder: 'contracts', path: 'a.txt', sha256: 'ab' }
    expect(
      agentStepToolRecord([
        { name: 'computer.read', outcome: 'ok', content: '{"text":"secret"}', file },
      ])
    ).toEqual({ toolsUsed: ['computer.read'], files: [file] })
  })
})
