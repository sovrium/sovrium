/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_APPROVAL_TIMEOUT_SECONDS,
  validateAllAgentApprovalRules,
} from './approval-validation'

describe('validateAllAgentApprovalRules', () => {
  test('passes when no agents are configured', () => {
    expect(validateAllAgentApprovalRules({})).toBe(true)
  })

  test('passes when agents have no approval blocks', () => {
    expect(
      validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'plain-bot' }],
      })
    ).toBe(true)
  })

  test('passes for approval mode none', () => {
    expect(
      validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'a', approval: { mode: 'none' } }],
      })
    ).toBe(true)
  })

  describe('agents require auth configuration (APP-AI-AGENT-CROSS-001)', () => {
    test('rejects agents declared without auth', () => {
      const result = validateAllAgentApprovalRules({
        agents: [{ name: 'plain-bot' }],
      })
      expect(typeof result).toBe('string')
      expect(result).toMatch(/auth/)
    })

    test('rejects agents with an approval block but no auth', () => {
      const result = validateAllAgentApprovalRules({
        agents: [{ name: 'guarded-bot', approval: { mode: 'all' } }],
      })
      expect(result).toMatch(/auth/)
    })

    test('passes when agents are declared alongside auth', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [{ name: 'plain-bot' }],
        })
      ).toBe(true)
    })
  })

  describe('agent names must be unique (APP-AI-AGENT-DEF-001)', () => {
    test('rejects two agents sharing the same name', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'support-agent' }, { name: 'support-agent' }],
      })
      expect(typeof result).toBe('string')
      expect(result).toMatch(/unique/)
    })

    test('passes when all agent names are distinct', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [{ name: 'agent-a' }, { name: 'agent-b' }],
        })
      ).toBe(true)
    })
  })

  describe('agent role must reference a known role (APP-AI-AGENT-DEF-004)', () => {
    test('rejects an agent role absent from auth.roles and built-ins', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'orphan-agent', role: 'superadmin' }],
      })
      expect(result).toMatch(/role|superadmin/)
    })

    test('accepts a built-in role', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [{ name: 'member-agent', role: 'member' }],
        })
      ).toBe(true)
    })

    test('accepts a custom role declared in auth.roles', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: { roles: [{ name: 'supervisor' }] },
          agents: [{ name: 'sup-agent', role: 'supervisor' }],
        })
      ).toBe(true)
    })
  })

  describe('selective mode requires a required list (APP-AI-AGENT-APPROVAL-004)', () => {
    test('rejects selective mode with no required list', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'sel-bot', approval: { mode: 'selective' } }],
      })
      expect(typeof result).toBe('string')
      expect(result).toMatch(/required/)
    })

    test('rejects selective mode with an empty required list', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [{ name: 'sel-bot', approval: { mode: 'selective', required: [] } }],
      })
      expect(result).toMatch(/required/)
    })
  })

  describe('required must be a subset of capabilities (APP-AI-AGENT-APPROVAL-005)', () => {
    test('rejects a required action absent from tools.actions', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [
          {
            name: 'sel-bot',
            tools: { actions: ['record.read'] },
            approval: { mode: 'selective', required: ['record.delete'] },
          },
        ],
      })
      expect(result).toMatch(/subset|capabilities/)
    })

    test('passes when required is a subset of tools.actions', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [
            {
              name: 'sel-bot',
              tools: { actions: ['record.read', 'record.delete'] },
              approval: { mode: 'selective', required: ['record.delete'] },
            },
          ],
        })
      ).toBe(true)
    })
  })

  describe('escalation.to must reference a known role (APP-AI-AGENT-APPROVAL-009)', () => {
    test('rejects an unknown escalation role', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [
          {
            name: 'esc-bot',
            approval: { mode: 'all', timeout: 3600, escalation: { after: 60, to: 'superadmin' } },
          },
        ],
      })
      expect(result).toMatch(/role|superadmin/)
    })

    test('accepts a built-in role even without auth.roles', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [
            {
              name: 'esc-bot',
              approval: { mode: 'all', timeout: 3600, escalation: { after: 60, to: 'admin' } },
            },
          ],
        })
      ).toBe(true)
    })

    test('accepts a custom role declared in auth.roles', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: { roles: [{ name: 'supervisor' }] },
          agents: [
            {
              name: 'esc-bot',
              approval: { mode: 'all', timeout: 3600, escalation: { after: 60, to: 'supervisor' } },
            },
          ],
        })
      ).toBe(true)
    })
  })

  describe('escalation.after must be less than timeout (APP-AI-AGENT-APPROVAL-010)', () => {
    test('rejects escalation.after greater than or equal to timeout', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [
          {
            name: 'esc-bot',
            approval: { mode: 'all', timeout: 3600, escalation: { after: 7200, to: 'admin' } },
          },
        ],
      })
      expect(result).toMatch(/escalation|timeout/)
    })

    test('compares against the default timeout when timeout is omitted', () => {
      const result = validateAllAgentApprovalRules({
        auth: {},
        agents: [
          {
            name: 'esc-bot',
            approval: {
              mode: 'all',
              escalation: { after: DEFAULT_APPROVAL_TIMEOUT_SECONDS, to: 'admin' },
            },
          },
        ],
      })
      expect(result).toMatch(/escalation|timeout/)
    })

    test('passes when escalation.after is less than timeout', () => {
      expect(
        validateAllAgentApprovalRules({
          auth: {},
          agents: [
            {
              name: 'esc-bot',
              approval: { mode: 'all', timeout: 3600, escalation: { after: 1800, to: 'admin' } },
            },
          ],
        })
      ).toBe(true)
    })
  })

  test('reports the first violation across multiple agents', () => {
    const result = validateAllAgentApprovalRules({
      auth: {},
      agents: [
        { name: 'ok-bot', approval: { mode: 'all' } },
        { name: 'bad-bot', approval: { mode: 'selective' } },
      ],
    })
    expect(result).toMatch(/bad-bot/)
  })
})
