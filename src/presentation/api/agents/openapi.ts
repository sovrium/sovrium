/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  agentApprovalListResponseSchema,
  agentScheduleResponseSchema,
  agentMemberUsageResponseSchema,
  agentUsageResponseSchema,
  approvalStatusSchema,
  executeResultSchema,
  serializedAgentSchema,
  serializedApprovalSchema,
} from '@/domain/models/api/agents/agents'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec, type StaticGroupSpec } from '../openapi/route-spec'

/**
 * AI agent routes — split into a per-agent group (resource-scoped to
 * `app.agents`, tagged `Agent: <name>`) and a static collection group.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const routes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}',
    summary: 'Get an agent',
    description: 'Returns the resolved configuration of a single agent.',
    operationIdBase: 'getAgent',
    responses: {
      200: effectJsonResponse(serializedAgentSchema, 'Agent configuration'),
      404: errorResponse('Agent not found, or the caller lacks permission to read it back'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/agents/{agentSlug}/execute',
    summary: 'Execute an agent action',
    description: 'Runs an agent action or conversational turn; may require approval or be queued.',
    operationIdBase: 'executeAgentAction',
    request: {
      body: {
        content: {
          'application/json': {
            schema: effectSchema(
              Schema.Struct({
                action: Schema.optionalKey(Schema.String),
                message: Schema.optionalKey(Schema.String),
                table: Schema.optionalKey(Schema.String),
                recordId: Schema.optionalKey(Schema.Unknown),
                fields: Schema.optionalKey(Schema.Unknown),
              })
            ),
          },
        },
      },
    },
    responses: {
      200: effectJsonResponse(executeResultSchema, 'Action completed'),
      202: effectJsonResponse(executeResultSchema, 'Action pending approval or queued'),
      400: errorResponse('Neither action nor message provided'),
      403: errorResponse('Agent disabled'),
      404: errorResponse('Agent not found, or the caller lacks permission to invoke it'),
      429: errorResponse(
        'Rate limit exceeded; the daily token budget spent (code AGENT_DAILY_BUDGET, with Retry-After); or the signed-in member has spent her allowance with the agent for the period (code MEMBER_AI_LIMIT, with resetsAt)'
      ),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}/usage',
    summary: 'Get agent token usage',
    description: 'Returns the agent token usage for the current UTC day.',
    operationIdBase: 'getAgentUsage',
    responses: {
      200: effectJsonResponse(agentUsageResponseSchema, 'Agent usage'),
      404: errorResponse('Agent not found, or the caller lacks permission to read it back'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}/usage/me',
    summary: "Get the caller's allowance on an agent",
    description:
      "Returns the signed-in member's own token allowance on the agent for the current UTC period, what she spent in it and when it resets. Only her own figures are ever answered.",
    operationIdBase: 'getAgentMemberUsage',
    responses: {
      200: effectJsonResponse(agentMemberUsageResponseSchema, 'Her allowance and spending'),
      404: errorResponse(
        'No session, an agent she may not chat with, or an agent with no allowance for each member'
      ),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}/approvals',
    summary: 'List agent approvals',
    description:
      "Lists approval requests for the agent, optionally filtered by status. Open to the callers the agent's trigger grant admits and to admins.",
    operationIdBase: 'listAgentApprovals',
    parameters: effectParameters(
      Schema.Struct({
        status: Schema.optionalKey(
          approvalStatusSchema.annotate({ description: 'Filter by approval status' })
        ),
      }),
      'query'
    ),
    responses: {
      200: effectJsonResponse(agentApprovalListResponseSchema, 'Approval list'),
      404: errorResponse('Agent not found, or the caller lacks permission to read it back'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}/approvals/{id}',
    summary: 'Get an agent approval',
    description:
      "Returns a single approval request. Open to the callers the agent's trigger grant admits and to admins.",
    operationIdBase: 'getAgentApproval',
    parameters: effectParameters(
      Schema.Struct({ id: Schema.String.annotate({ description: 'Approval identifier' }) }),
      'path'
    ),
    responses: {
      200: effectJsonResponse(serializedApprovalSchema, 'Approval detail'),
      404: errorResponse(
        'Agent or approval not found, or the caller lacks permission to read it back'
      ),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/agents/{agentSlug}/approvals/{id}/approve',
    summary: 'Approve an agent approval',
    description:
      "Approves a pending approval request and executes the deferred action. Open to the callers the agent's trigger grant admits and to admins, whose role level is at least the agent's; anyone else is answered as for an unknown agent, before the approval is looked up.",
    operationIdBase: 'approveAgentApproval',
    parameters: effectParameters(
      Schema.Struct({ id: Schema.String.annotate({ description: 'Approval identifier' }) }),
      'path'
    ),
    responses: {
      200: effectJsonResponse(serializedApprovalSchema, 'Approval approved'),
      401: errorResponse('Not authenticated, on an agent whose trigger grant is open to everyone'),
      404: errorResponse(
        'Agent or approval not found, the caller is outside the trigger grant, or the caller role level is below the agent role'
      ),
      409: effectJsonResponse(
        Schema.Struct({ error: Schema.String, status: approvalStatusSchema }),
        'Approval already decided'
      ),
      503: errorResponse(
        'The decision could not be saved: nothing ran and the approval still waits, so try again'
      ),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/agents/{agentSlug}/approvals/{id}/reject',
    summary: 'Reject an agent approval',
    description:
      "Rejects a pending approval request. Open to the callers the agent's trigger grant admits and to admins, whose role level is at least the agent's; anyone else is answered as for an unknown agent, before the approval is looked up.",
    operationIdBase: 'rejectAgentApproval',
    parameters: effectParameters(
      Schema.Struct({ id: Schema.String.annotate({ description: 'Approval identifier' }) }),
      'path'
    ),
    responses: {
      200: effectJsonResponse(serializedApprovalSchema, 'Approval rejected'),
      401: errorResponse('Not authenticated, on an agent whose trigger grant is open to everyone'),
      404: errorResponse(
        'Agent or approval not found, the caller is outside the trigger grant, or the caller role level is below the agent role'
      ),
      409: effectJsonResponse(
        Schema.Struct({ error: Schema.String, status: approvalStatusSchema }),
        'Approval already decided'
      ),
      503: errorResponse(
        'The decision could not be saved: nothing ran and the approval still waits, so try again'
      ),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/agents/{agentSlug}/schedule',
    summary: 'Get agent schedule',
    description: 'Returns the cron schedule configured for the agent.',
    operationIdBase: 'getAgentSchedule',
    responses: {
      200: effectJsonResponse(agentScheduleResponseSchema, 'Agent schedule'),
      404: errorResponse(
        'Agent not found, no schedule configured, or the caller lacks permission to read it back'
      ),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/agents/{agentSlug}/schedule/trigger',
    summary: 'Trigger the agent schedule',
    description: 'Runs the agent scheduled task once, immediately.',
    operationIdBase: 'triggerAgentSchedule',
    responses: {
      200: effectJsonResponse(executeResultSchema, 'Scheduled task completed'),
      202: effectJsonResponse(executeResultSchema, 'Scheduled task pending approval'),
      403: errorResponse('Agent disabled'),
      404: errorResponse(
        'Agent not found, no schedule configured, or the caller lacks permission to invoke it'
      ),
      429: errorResponse(
        'Rate limit exceeded; the daily token budget spent (code AGENT_DAILY_BUDGET, with Retry-After); or the signed-in member has spent her allowance with the agent for the period (code MEMBER_AI_LIMIT, with resetsAt)'
      ),
      503: errorResponse('AI provider not configured'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/agents/{agentSlug}/chat',
    summary: 'Chat with an agent',
    description: 'Sends a chat turn to the agent, forwarding its MCP tool catalog to the LLM.',
    operationIdBase: 'chatWithAgent',
    request: {
      body: {
        content: {
          'application/json': {
            schema: effectSchema(
              Schema.Struct({
                message: Schema.String,
                sessionId: Schema.optionalKey(Schema.String),
              })
            ),
          },
        },
      },
    },
    responses: {
      200: effectJsonResponse(
        Schema.Struct({
          reply: Schema.String,
          sessionId: Schema.optionalKey(Schema.String),
        }),
        'Agent reply'
      ),
      400: errorResponse('Missing agent name or empty message'),
      404: errorResponse('Agent not found, or the caller lacks permission to invoke it'),
      503: errorResponse('AI provider not configured'),
    },
  },
]

/** Per-agent route group — resource-scoped to the configured agents. */
export const agentGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Agent',
  genericTag: 'Agents',
  genericTagDescription: 'AI agent execution, approval, and schedule endpoints',
  collection: (app) => app.agents ?? [],
  resourcePlaceholder: '{agentSlug}',
  genericPlaceholder: '{name}',
  genericParamName: 'name',
  routes,
}

/** Agent collection route group — not scoped to one agent. */
export const agentCollectionGroup: StaticGroupSpec = {
  tag: 'Agents',
  tagDescription: 'AI agent execution, approval, and schedule endpoints',
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/agents',
      summary: 'List agents',
      description: 'Returns all configured agents.',
      operationIdBase: 'listAgents',
      responses: {
        200: effectJsonResponse(Schema.Array(serializedAgentSchema), 'Agent list'),
      },
    },
  ],
}
