/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { AppSchemaEnvSchema } from './app-schema'

describe('AppSchemaEnvSchema', () => {
  test('should accept inline JSON', () => {
    const config = { appSchema: '{"name":"my-app"}' }
    const result = Schema.decodeSync(AppSchemaEnvSchema)(config)
    expect(result.appSchema).toBe('{"name":"my-app"}')
  })

  test('should accept inline YAML', () => {
    const config = { appSchema: 'name: my-app' }
    const result = Schema.decodeSync(AppSchemaEnvSchema)(config)
    expect(result.appSchema).toBe('name: my-app')
  })

  test('should accept remote URL', () => {
    const config = { appSchema: 'https://example.com/app-config.yaml' }
    const result = Schema.decodeSync(AppSchemaEnvSchema)(config)
    expect(result.appSchema).toBe('https://example.com/app-config.yaml')
  })

  test('should accept empty config (optional)', () => {
    const result = Schema.decodeSync(AppSchemaEnvSchema)({})
    expect(result.appSchema).toBeUndefined()
  })

  test('should reject empty string', () => {
    expect(() => Schema.decodeSync(AppSchemaEnvSchema)({ appSchema: '' })).toThrow()
  })
})
