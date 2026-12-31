/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { McpClient } from '@/application/ports/services/mcp-client'
import { isHeldOnMailRun } from '@/domain/models/app/agents/mail-run-hold-service'
import { withAgentMcpTools } from './mcp-agent-tools'

const LOOKUP = {
  server: 'registry',
  name: 'lookup_company',
  description: 'Look a company up',
  inputSchema: { type: 'object' },
  readOnly: true,
}

const client = McpClient.of({
  enabled: true,
  undeclared: [],
  statuses: Effect.succeed([]),
  tools: Effect.succeed([LOOKUP]),
  callTool: () => Effect.die('the hold decides before any call'),
  startToolCall: () => Effect.die('the hold decides before any call'),
})

const holdOf = (requiresApproval?: (call: { readonly name: string }) => boolean) =>
  Effect.runPromise(
    withAgentMcpTools({ name: 'triage', mcp: { servers: ['registry'] } } as never, {
      runAction: () => Effect.die('no action runs here'),
      ...(requiresApproval === undefined ? {} : { requiresApproval }),
    }).pipe(
      Effect.map((turn) =>
        turn.tools.requiresApproval?.({
          id: 'c1',
          name: 'registry__lookup_company',
          arguments: {},
        })
      ),
      Effect.provideService(McpClient, client)
    )
  )

describe('withAgentMcpTools and the approval of an MCP tool', () => {
  test('a tool its server marks read-only runs at once off a mail run', async () => {
    expect(await holdOf()).toBe(false)
  })

  test('on a run received mail started, the same read-only tool waits for a person', async () => {
    expect(await holdOf((call) => isHeldOnMailRun(call.name, []))).toBe(true)
  })
})

describe('withAgentMcpTools and a server the environment does not declare', () => {
  test('a call to its tool is answered as not declared, by name, and reaches nothing', async () => {
    const turn = await Effect.runPromise(
      withAgentMcpTools({ name: 'filings-agent', mcp: { servers: ['filings'] } } as never, {
        runAction: () => Effect.die('no action runs here'),
      }).pipe(
        Effect.provideService(
          McpClient,
          McpClient.of({ ...client, tools: Effect.succeed([]), undeclared: ['filings'] })
        )
      )
    )
    expect(turn.toolDefinitions).toEqual([])
    const answer = await Effect.runPromise(
      turn.tools.runOther!({ id: 'c1', name: 'filings__annual_accounts', arguments: {} }).pipe(
        Effect.provideService(
          McpClient,
          McpClient.of({ ...client, tools: Effect.succeed([]), undeclared: ['filings'] })
        )
      )
    )
    expect(answer.content).toContain('"filings"')
    expect(answer.content).toContain('not declared')
    expect(answer.failed).toBe(true)
    expect(answer.undeclaredServer).toBe('filings')
  })
})
