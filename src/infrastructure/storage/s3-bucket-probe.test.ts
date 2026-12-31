/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { probeS3BucketOnce } from './s3-bucket-probe'

/**
 * The memo is process-global by design, so every test here uses a DISTINCT key.
 * A shared key would make one test's result answer another's call and the
 * assertions would pass for the wrong reason — the memo is exactly what is
 * under test.
 */
describe('probeS3BucketOnce', () => {
  describe('Given a bucket that answers', () => {
    test('When probed twice Then the check runs once and both report reachable', async () => {
      const calls: string[] = []
      const validate = async (): Promise<void> => {
        calls.push('x')
      }

      const first = await probeS3BucketOnce('https://s3.test|ok-bucket', validate)
      const second = await probeS3BucketOnce('https://s3.test|ok-bucket', validate)

      expect(first.reachable).toBe(true)
      expect(second.reachable).toBe(true)
      expect(calls).toHaveLength(1)
    })
  })

  describe('Given a bucket that rejects', () => {
    test('When probed Then it resolves unreachable with the cause instead of rejecting', async () => {
      const result = await probeS3BucketOnce('https://s3.test|down-bucket', () =>
        Promise.reject(new Error('connection refused'))
      )

      expect(result.reachable).toBe(false)
      expect(String((result.cause as Error).message)).toBe('connection refused')
    })

    test('When probed again Then the failure is memoised, not retried', async () => {
      const calls: string[] = []
      const validate = (): Promise<never> => {
        calls.push('x')
        return Promise.reject(new Error('still down'))
      }

      await probeS3BucketOnce('https://s3.test|sticky-bucket', validate)
      const second = await probeS3BucketOnce('https://s3.test|sticky-bucket', validate)

      expect(second.reachable).toBe(false)
      expect(calls).toHaveLength(1)
    })
  })

  describe('Given the endpoint or bucket moves', () => {
    test('When the key changes Then the memo misses and the new target is probed', async () => {
      const calls: string[] = []
      const validate = async (): Promise<void> => {
        calls.push('x')
      }

      await probeS3BucketOnce('https://a.test|moving-bucket', validate)
      await probeS3BucketOnce('https://b.test|moving-bucket', validate)

      expect(calls).toHaveLength(2)
    })
  })

  describe('Given concurrent builds', () => {
    test('When two probes race on one key Then they share a single round trip', async () => {
      const calls: string[] = []
      const validate = async (): Promise<void> => {
        calls.push('x')
        await Bun.sleep(5)
      }

      const [a, b] = await Promise.all([
        probeS3BucketOnce('https://s3.test|racing-bucket', validate),
        probeS3BucketOnce('https://s3.test|racing-bucket', validate),
      ])

      expect(a.reachable).toBe(true)
      expect(b.reachable).toBe(true)
      expect(calls).toHaveLength(1)
    })
  })
})
