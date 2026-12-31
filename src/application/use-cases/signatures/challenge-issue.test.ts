/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { SignatureChallengeRepository } from '@/application/ports/repositories/signatures/signature-challenge-repository'
import { SIGNATURE_CODE_SPACE } from '@/domain/models/app/signatures/signature-challenge-service'
import { drawSignatureCode, expireChallengeOnFailedDelivery } from './challenge-issue'
import { SigningRefusal } from './signing-refusal'

/** Deliver a recorded challenge, against a repository that keeps what it was asked to expire. */
const run = async (deliver: Effect.Effect<void, SigningRefusal>) => {
  const expired: { id: string; nowMs: number }[] = []
  const repository = {
    expireAtBirth: (input: { readonly id: string; readonly nowMs: number }) =>
      Effect.sync(() => {
        expired.push({ id: input.id, nowMs: input.nowMs })
      }),
  } as unknown as SignatureChallengeRepository['Service']
  const result = await Effect.runPromise(
    Effect.result(
      expireChallengeOnFailedDelivery({
        deliver,
        challenge: {
          ...{ id: 'code-1', signerId: 'signer-1', channel: 'sms' },
          ...{ codeHmac: 'f'.repeat(64), documentHash: 'a'.repeat(64) },
        },
        nowMs: 5000,
      })
    ).pipe(Effect.provideService(SignatureChallengeRepository, repository))
  )
  return { result, expired }
}

describe('expireChallengeOnFailedDelivery', () => {
  test('leaves a delivered code as it was recorded', async () => {
    const { result, expired } = await run(Effect.void)
    expect(Result.isSuccess(result)).toBe(true)
    expect(expired).toEqual([])
  })

  test('marks a code whose delivery failed expired at birth, and keeps the failure', async () => {
    const unavailable = new SigningRefusal({ code: 'SMS_UNAVAILABLE', message: 'unavailable' })
    const { result, expired } = await run(Effect.fail(unavailable))
    expect(Result.isFailure(result)).toBe(true)
    expect(Result.isFailure(result) && result.failure).toBe(unavailable)
    expect(expired).toEqual([{ id: 'code-1', nowMs: 5000 }])
  })
})

describe('drawSignatureCode', () => {
  test('asks the secure generator for exactly the code space, so no draw is folded', async () => {
    const asked: number[] = []
    const code = await Effect.runPromise(
      drawSignatureCode((max) => {
        asked.push(max)
        return 42
      })
    )
    expect(asked).toEqual([SIGNATURE_CODE_SPACE])
    expect(code).toBe('000042')
  })

  test('draws six-digit codes from the platform generator', async () => {
    const codes = await Effect.runPromise(
      Effect.all(Array.from({ length: 200 }, () => drawSignatureCode()))
    )
    expect(codes.every((code) => /^\d{6}$/.test(code))).toBe(true)
    expect(new Set(codes).size).toBeGreaterThan(150)
  })

  test('a draw outside the code space is a defect, never a code', async () => {
    const exit = await Effect.runPromiseExit(drawSignatureCode(() => SIGNATURE_CODE_SPACE))
    expect(exit._tag).toBe('Failure')
  })
})
