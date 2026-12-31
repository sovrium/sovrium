/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The services of the agent runtime a builder turn never reaches: a defect each, never a silent answer. */

import { Effect, Layer } from 'effect'
import { AiActivityLogRepository } from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { McpClient } from '@/application/ports/services/mcp-client'
import { TemplateEngine } from '@/application/ports/services/template-engine'

/** A service no builder turn reaches: asking it anything is a defect. */
const unheld = <S extends object>(what: string): S =>
  new Proxy(
    {},
    {
      get: (_target, property) => () =>
        Effect.die(new Error(`${what}.${String(property)} is not held by the builder`)),
    }
  ) as S

/** Every requirement of the agent runtime a builder turn does not hold. */
export const ServicesNoBuilderHolds = Layer.mergeAll(
  Layer.succeed(AgentGuard, unheld<(typeof AgentGuard)['Service']>('AgentGuard')),
  Layer.succeed(
    ApprovalRepository,
    unheld<(typeof ApprovalRepository)['Service']>('ApprovalRepository')
  ),
  Layer.succeed(
    AiActivityLogRepository,
    unheld<(typeof AiActivityLogRepository)['Service']>('AiActivityLogRepository')
  ),
  Layer.succeed(McpClient, unheld<(typeof McpClient)['Service']>('McpClient')),
  // The builder holds no code action, so nothing it runs opens the room code runs in.
  Layer.succeed(
    AutomationFiberBridge,
    unheld<(typeof AutomationFiberBridge)['Service']>('AutomationFiberBridge')
  ),
  Layer.succeed(TemplateEngine, unheld<(typeof TemplateEngine)['Service']>('TemplateEngine'))
)
