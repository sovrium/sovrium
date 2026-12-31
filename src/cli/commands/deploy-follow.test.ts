/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CliExit, CliRefusal } from '@/cli/runtime/run-command'
import { errorEventOf } from './deploy-follow'

describe('errorEventOf', () => {
  test('carries the refusal code and its words', () => {
    const event = errorEventOf(
      new CliRefusal({
        headline: 'This machine is not signed in.',
        guidance: 'Set SOVRIUM_API_KEY.',
        code: 'not-signed-in',
      })
    )
    expect(event).toEqual({
      event: 'error',
      code: 'not-signed-in',
      message: 'This machine is not signed in. Set SOVRIUM_API_KEY.',
    })
  })

  test('prints nothing more for a failed deployment, whose failed event is already out', () => {
    expect(
      errorEventOf(new CliRefusal({ headline: 'x', guidance: 'y', code: 'deployment-failed' }))
    ).toBeUndefined()
  })

  test('reads the first line of an exit', () => {
    expect(
      errorEventOf(new CliExit({ code: 1, stderr: 'Error: Validation failed.\n\nmore' }))
    ).toEqual({
      event: 'error',
      code: 'refused',
      message: 'Error: Validation failed.',
    })
  })
})
