/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentMcpSchema } from './mcp'

describe('AgentMcpSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentMcpSchema)

  test('should accept empty object (all optional)', () => {
    expect(decode({})).toEqual({})
  })

  test('should accept config with allowedTools', () => {
    const result = decode({ allowedTools: ['tool1', 'tool2'] })
    expect(result.allowedTools).toEqual(['tool1', 'tool2'])
  })

  test('should reject allowedTools with empty string', () => {
    expect(() => decode({ allowedTools: [''] })).toThrow()
  })

  test('should reject non-object input', () => {
    expect(() => decode('invalid')).toThrow()
  })

  test('accepts the servers an agent may reach, by name', () => {
    expect(decode({ servers: ['registry', 'crm-fr'] }).servers).toEqual(['registry', 'crm-fr'])
  })

  test('accepts servers beside allowedTools', () => {
    const result = decode({ servers: ['registry'], allowedTools: ['lookup_company'] })
    expect(result).toEqual({ servers: ['registry'], allowedTools: ['lookup_company'] })
  })

  test('refuses a server name that is not lowercase kebab-case, naming it', () => {
    expect(() => decode({ servers: ['Registry'] })).toThrow(/"Registry".*kebab-case/)
    expect(() => decode({ servers: ['registry_fr'] })).toThrow()
    expect(() => decode({ servers: [''] })).toThrow()
  })

  test('refuses the same server named twice', () => {
    expect(() => decode({ servers: ['registry', 'registry'] })).toThrow(/same server twice/)
  })
})
