/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  allocateHelperPorts,
  completeEnvLocal,
  envLocalText,
  helperBlock,
  missingPortKeys,
  offsetOfBlock,
  portsIn,
  RESERVATION_STALE_MS,
  reserveOffsetIn,
} from './helper-ports'

describe('helper-port blocks', () => {
  test('never the global block, never one a peer uses', () => {
    expect(portsIn('AI_TEST_PORT=4110\n# PORT=1\nexport MOCK_SERVER_PORT="4312"\nX=1\n')).toEqual([
      4110, 4312,
    ])
    expect(allocateHelperPorts(new Set())).toEqual([4110, 4210, 4310])
    expect(allocateHelperPorts(new Set([4310]))).toEqual([4111, 4211, 4311])
    expect(envLocalText([4111, 4211, 4311])).toContain('WEBHOOK_TEST_PORT=4211')
  })

  test('once 41nn is full, a block of its own range, and never a port a worktree holds', () => {
    const first = Array.from({ length: 90 }, (_, index) => helperBlock(10 + index))
    const used = new Set(first.flat())
    expect(allocateHelperPorts(used)).toEqual([21_100, 22_100, 23_100])
    expect(allocateHelperPorts(new Set([...used, 22_100]))).toEqual([21_101, 22_101, 23_101])
    // One worktree removed: its block comes back first.
    expect(allocateHelperPorts(new Set(first.slice(1).flat()))).toEqual([4110, 4210, 4310])
  })

  test('no two blocks share one, and each names its reservation', () => {
    const offsets = Array.from({ length: 990 }, (_, index) => 10 + index)
    const ports = offsets.flatMap(helperBlock)
    expect(new Set(ports).size).toBe(ports.length)
    expect(Math.max(...ports)).toBeLessThan(32_768)
    expect(offsets.every((offset) => offsetOfBlock(helperBlock(offset)) === offset)).toBe(true)
    expect(allocateHelperPorts(new Set(ports))).toBeUndefined()
  })

  test('two runs whose census reads the same peers still get distinct blocks', () => {
    // Both runs read the peers' `.env.local` before either wrote its own, so the
    // census alone would hand both the same block.
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-ports-'))
    try {
      const census = new Set([4110, 4210, 4310])
      const first = allocateHelperPorts(census, reserveOffsetIn(dir))
      const second = allocateHelperPorts(census, reserveOffsetIn(dir))
      expect(first).toEqual([4111, 4211, 4311])
      expect(second).toEqual([4112, 4212, 4312])
      // Released once the first worktree's `.env.local` holds it, the block counts
      // through the census from then on, not the claim.
      rmSync(join(dir, '11.reserved'))
      expect(allocateHelperPorts(new Set([...census, 4111]), reserveOffsetIn(dir))).toEqual([
        4113, 4213, 4313,
      ])
      // A claim left by a crashed run is taken over once it is stale, never before.
      const later = (ms: number) => () => Date.now() + ms
      expect(reserveOffsetIn(dir, later(RESERVATION_STALE_MS / 2))(12)).toBe(false)
      expect(reserveOffsetIn(dir, later(RESERVATION_STALE_MS + 60_000))(12)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('completeEnvLocal', () => {
  const ports = [4111, 4211, 4311]

  test('writes the whole block into an absent or empty file', () => {
    expect(completeEnvLocal(undefined, ports)).toBe(envLocalText(ports))
    expect(completeEnvLocal('\n', ports)).toBe(envLocalText(ports))
  })

  test('changes nothing once the three keys are set, whatever their values', () => {
    expect(completeEnvLocal('AI_TEST_PORT=1\nWEBHOOK_TEST_PORT=2\nMOCK_SERVER_PORT=3', ports)).toBe(
      undefined
    )
  })

  test("appends the missing keys only, after the person's own lines", () => {
    const mine = 'BASE_URL=http://localhost:3000\nexport AI_TEST_PORT="4999"'
    const completed = completeEnvLocal(mine, ports) ?? ''
    expect(completed.startsWith(`${mine}\n`)).toBe(true)
    expect(completed).toContain('\nWEBHOOK_TEST_PORT=4211\n')
    expect(completed).toContain('\nMOCK_SERVER_PORT=4311\n')
    expect(completed.match(/AI_TEST_PORT/g)).toHaveLength(1)
  })

  test('a commented key is not a set key', () => {
    expect(missingPortKeys('# AI_TEST_PORT=4100')).toContain('AI_TEST_PORT')
  })
})
