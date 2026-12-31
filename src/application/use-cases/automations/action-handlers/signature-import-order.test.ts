/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/**
 * The signing steps and the step registry each load first in a fresh process.
 * A test file shares its module cache with every other file of the run, so a
 * cycle between the two only shows when one of them loads first: each order
 * gets its own process here.
 */
const loadFirst = (entry: string, probe: string) => {
  const script = [
    `const first = await import(${JSON.stringify(join(import.meta.dir, entry))})`,
    `const { defaultActionHandlers } = await import(${JSON.stringify(join(import.meta.dir, 'registry.ts'))})`,
    `const { handleSignatureSend } = await import(${JSON.stringify(join(import.meta.dir, 'signature.ts'))})`,
    `if (typeof first.${probe} === 'undefined') throw new Error('${probe} missing')`,
    `if (defaultActionHandlers.get('signature/send') !== handleSignatureSend) throw new Error('unregistered')`,
  ].join('\n')
  return Bun.spawnSync([process.execPath, '--eval', script], {
    cwd: join(import.meta.dir, '../../../../..'),
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

describe('signature steps and the step registry', () => {
  test('load with the signing steps first', () => {
    const run = loadFirst('signature.ts', 'handleSignatureSend')
    expect(run.stderr.toString()).toBe('')
    expect(run.exitCode).toBe(0)
  }, 30_000)

  test('load with the registry first', () => {
    const run = loadFirst('registry.ts', 'defaultActionHandlers')
    expect(run.stderr.toString()).toBe('')
    expect(run.exitCode).toBe(0)
  }, 30_000)
})
