/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PRECOMPILE_GENERIC_CSS_ENV } from '../../src/cli/runtime/precompile-generic-css'
import { PRECOMPILE_CSS_ENV, precompileCommand } from './precompile-css'

describe('precompileCommand', () => {
  test('names the same variable the engine reads', () => {
    expect(PRECOMPILE_CSS_ENV).toBe(PRECOMPILE_GENERIC_CSS_ENV)
  })

  test('without a binary: bun -e over the source compile, env untouched', () => {
    const env = { PATH: '/usr/bin' }
    const command = precompileCommand('/tmp/x.css', undefined, env)
    expect(command.file).toBe('bun')
    expect(command.args[0]).toBe('-e')
    expect(command.args[1]).toContain("Bun.write('/tmp/x.css'")
    expect(command.args[1]).toContain('precompiledStampOf()')
    expect(command.args[1]).not.toContain('\n')
    expect(command.env).toEqual(env)
    expect(command.env[PRECOMPILE_CSS_ENV]).toBeUndefined()
  })

  test('a blank binary counts as none', () => {
    expect(precompileCommand('/tmp/x.css', '', {}).file).toBe('bun')
  })

  test('with a binary: the binary itself, no argv, the seam in a COPY of the env', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' }
    const command = precompileCommand('/tmp/x.css', '/repo/sovrium', env)
    expect(command.file).toBe('/repo/sovrium')
    expect(command.args).toEqual([])
    expect(command.env).toEqual({ PATH: '/usr/bin', [PRECOMPILE_CSS_ENV]: '/tmp/x.css' })
    expect(env[PRECOMPILE_CSS_ENV]).toBeUndefined()
    expect(command.env).not.toBe(env)
  })
})
