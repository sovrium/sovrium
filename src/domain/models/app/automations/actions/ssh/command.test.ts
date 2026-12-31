/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../action-union'
import { SshCommandActionSchema } from './command'

const step = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(SshCommandActionSchema)({
    name: 'buildReport',
    type: 'ssh',
    operator: 'command',
    props: { connection: 'build-host', command: '/opt/reports/build-report.sh', ...props },
  })

describe('SshCommandActionSchema', () => {
  test('accepts a fixed command with templated arguments and a JSON input', () => {
    expect(
      step({
        args: ['{{trigger.data.record.region}}', '--month', '2026-11'],
        stdin: { invoice: '{{trigger.data.record.id}}' },
        okExitCodes: [0, 3],
        timeout: 900_000,
      })._tag
    ).toBe('Success')
  })

  test('refuses run data inside the command text, naming the rule', () => {
    const templated = step({ command: 'build-report.sh {{trigger.data.record.region}}' })
    expect(templated._tag).toBe('Failure')
    expect(String(templated)).toContain('pass run data as args or stdin')
    expect(step({ command: 'curl -H "Authorization: $env.TOKEN"' })._tag).toBe('Failure')
  })

  test('refuses a command spread over two lines or carrying a control character', () => {
    expect(step({ command: 'build-report.sh\nrm -rf /tmp/x' })._tag).toBe('Failure')
    expect(step({ command: 'build-report.sh\u0000' })._tag).toBe('Failure')
  })

  test('refuses more arguments, a longer deadline or an exit code than allowed', () => {
    expect(step({ args: Array.from({ length: 65 }, (_, i) => String(i)) })._tag).toBe('Failure')
    expect(step({ timeout: 900_001 })._tag).toBe('Failure')
    expect(step({ okExitCodes: [256] })._tag).toBe('Failure')
    expect(step({ okExitCodes: [] })._tag).toBe('Failure')
  })

  test('is an arm of the automation action union', () => {
    expect(
      Schema.decodeResult(ActionSchema)({
        name: 'buildReport',
        type: 'ssh',
        operator: 'command',
        props: { connection: 'build-host', command: 'uptime' },
      })._tag
    ).toBe('Success')
  })
})
