/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiAgentActionSchema } from './agent'

describe('AiAgentActionSchema', () => {
  test('should accept minimal input (agent + task)', () => {
    const input = {
      name: 'runAgent',
      type: 'ai',
      operator: 'agent',
      props: { agent: 'my-agent', task: 'Summarize the document' },
    }
    const result = Schema.decodeUnknownSync(AiAgentActionSchema)(input)
    expect(result.props.agent).toBe('my-agent')
    expect(result.props.task).toBe('Summarize the document')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'runAgent',
      type: 'ai',
      operator: 'agent',
      props: {
        agent: 'data-analyst',
        task: '{{trigger.data.question}}',
        context: { userId: '123', scope: 'full' },
        maxSteps: 20,
        responseFormat: 'json',
        timeout: 300,
        connection: 'openai-prod',
      },
    }
    const result = Schema.decodeUnknownSync(AiAgentActionSchema)(input)
    expect(result.props.maxSteps).toBe(20)
    expect(result.props.responseFormat).toBe('json')
    expect(result.props.timeout).toBe(300)
    expect(result.props.connection).toBe('openai-prod')
  })

  test('should reject invalid agent name (uppercase)', () => {
    const input = {
      name: 'runAgent',
      type: 'ai',
      operator: 'agent',
      props: { agent: 'MyAgent', task: 'do something' },
    }
    expect(() => Schema.decodeUnknownSync(AiAgentActionSchema)(input)).toThrow()
  })

  test('should reject maxSteps = 0', () => {
    const input = {
      name: 'runAgent',
      type: 'ai',
      operator: 'agent',
      props: { agent: 'my-agent', task: 'do something', maxSteps: 0 },
    }
    expect(() => Schema.decodeUnknownSync(AiAgentActionSchema)(input)).toThrow()
  })

  test('should reject maxSteps = 101', () => {
    const input = {
      name: 'runAgent',
      type: 'ai',
      operator: 'agent',
      props: { agent: 'my-agent', task: 'do something', maxSteps: 101 },
    }
    expect(() => Schema.decodeUnknownSync(AiAgentActionSchema)(input)).toThrow()
  })
})
