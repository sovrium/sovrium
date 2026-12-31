/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer, Ref } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { BootstrapTokenRepository } from '@/application/ports/repositories/auth/bootstrap-token-repository'
import { AccountProvisioner } from '@/application/ports/services/account-provisioner'
import { BreachedPasswordList } from '@/application/ports/services/breached-password-list'
import { UNREACHABLE_ADDRESS_MESSAGE } from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import {
  BootstrapTokenAlreadyUsedError,
  BootstrapTokenExpiredError,
  BootstrapTokenNotFoundError,
  type BootstrapToken,
} from '@/domain/models/process-env'
import {
  BOOTSTRAP_TOKEN_TTL_MS,
  claimBootstrapToken,
  generateBootstrapTokenIfNeeded,
  generatePlaintextToken,
  hashBootstrapToken,
} from './bootstrap-token'

// ---------------------------------------------------------------------------
// hashBootstrapToken / generatePlaintextToken (pure)
// ---------------------------------------------------------------------------

describe('hashBootstrapToken', () => {
  test('produces a 64-char hex digest', () => {
    const hash = hashBootstrapToken('hello')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })

  test('is deterministic', () => {
    expect(hashBootstrapToken('abc')).toBe(hashBootstrapToken('abc'))
  })

  test('different inputs produce different hashes', () => {
    expect(hashBootstrapToken('a')).not.toBe(hashBootstrapToken('b'))
  })
})

describe('generatePlaintextToken', () => {
  test('produces a 64-char hex token (32 bytes)', () => {
    const token = generatePlaintextToken()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
  })

  test('two consecutive calls produce different tokens', () => {
    expect(generatePlaintextToken()).not.toBe(generatePlaintextToken())
  })
})

// ---------------------------------------------------------------------------
// generateBootstrapTokenIfNeeded — uses a fake repository via DI
// ---------------------------------------------------------------------------

interface FakeRepoState {
  readonly tokens: ReadonlyArray<{
    readonly tokenHash: string
    readonly expiresAt: Date
  }>
}

/** Build a BootstrapTokenRepository test layer backed by an in-memory Ref. */
const makeFakeRepoLayer = () =>
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<FakeRepoState>({ tokens: [] })

    const layer = Layer.succeed(
      BootstrapTokenRepository,
      BootstrapTokenRepository.of({
        create: ({ tokenHash, expiresAt }) =>
          Effect.gen(function* () {
            yield* Ref.update(stateRef, (s) => ({
              tokens: [...s.tokens, { tokenHash, expiresAt }],
            }))
            const result: BootstrapToken = {
              tokenHash,
              expiresAt,
              createdAt: new Date(),
            }
            return result
          }),
        replaceAll: ({ tokenHash, expiresAt }) =>
          Effect.gen(function* () {
            yield* Ref.set(stateRef, { tokens: [{ tokenHash, expiresAt }] })
            const result: BootstrapToken = { tokenHash, expiresAt, createdAt: new Date() }
            return result
          }),
        findClaimable: () =>
          Effect.fail(new BootstrapTokenNotFoundError({ tokenHash: 'unused-in-this-test' })),
        claim: () =>
          Effect.fail(new BootstrapTokenNotFoundError({ tokenHash: 'unused-in-this-test' })),
        expireAll: Effect.void,
        purgeAll: Ref.update(stateRef, (s) => ({ tokens: s.tokens.filter(() => false) })),
      })
    )

    return { layer, stateRef }
  })

describe('generateBootstrapTokenIfNeeded', () => {
  test('skips when AUTH_ADMIN_EMAIL env is set', async () => {
    const { layer, stateRef } = await Effect.runPromise(makeFakeRepoLayer())

    const result = await Effect.runPromise(
      generateBootstrapTokenIfNeeded({
        hasAuthAdminEmailEnv: true,
        userTableIsEmpty: true,
      }).pipe(Effect.provide(layer))
    )

    expect(result.kind).toBe('skipped')
    if (result.kind === 'skipped') {
      expect(result.reason).toBe('env-var-bootstrap')
    }

    const state = await Effect.runPromise(Ref.get(stateRef))
    expect(state.tokens).toEqual([])
  })

  test('skips when users already exist', async () => {
    const { layer, stateRef } = await Effect.runPromise(makeFakeRepoLayer())

    const result = await Effect.runPromise(
      generateBootstrapTokenIfNeeded({
        hasAuthAdminEmailEnv: false,
        userTableIsEmpty: false,
      }).pipe(Effect.provide(layer))
    )

    expect(result.kind).toBe('skipped')
    if (result.kind === 'skipped') {
      expect(result.reason).toBe('users-exist')
    }
    const state = await Effect.runPromise(Ref.get(stateRef))
    expect(state.tokens).toEqual([])
  })

  test('generates a token + persists the hash when bootstrap mode is active', async () => {
    const { layer, stateRef } = await Effect.runPromise(makeFakeRepoLayer())
    const now = new Date('2026-05-08T12:00:00Z')

    const result = await Effect.runPromise(
      generateBootstrapTokenIfNeeded(
        { hasAuthAdminEmailEnv: false, userTableIsEmpty: true },
        now
      ).pipe(Effect.provide(layer))
    )

    expect(result.kind).toBe('generated')
    if (result.kind !== 'generated') {
      throw new Error('expected generated kind')
    }
    expect(result.plaintext).toMatch(/^[0-9a-f]{64}$/)
    expect(result.expiresAt.getTime()).toBe(now.getTime() + BOOTSTRAP_TOKEN_TTL_MS)

    const state = await Effect.runPromise(Ref.get(stateRef))
    expect(state.tokens.length).toBe(1)
    // The persisted hash must match the SHA-256 of the printed plaintext.
    expect(state.tokens[0]?.tokenHash).toBe(hashBootstrapToken(result.plaintext))
  })
})

// ---------------------------------------------------------------------------
// claimBootstrapToken — the order its input is judged in
// ---------------------------------------------------------------------------

const VALID_TOKEN = 'a'.repeat(64)

/** What one claim did: whether the token was spent, the breach list read, an account made. */
interface ClaimTrace {
  spent: boolean
  breachChecks: number
  breachEvents: number
  accountsCreated: number
}

/**
 * The claim's services, faked: a store holding one valid token (`VALID_TOKEN`),
 * a breach list answering `verdict`, a provisioner that always succeeds.
 */
const claimLayer = (trace: ClaimTrace, verdict: 'clear' | 'breached') => {
  const validHash = hashBootstrapToken(VALID_TOKEN)
  const token: BootstrapToken = {
    tokenHash: validHash,
    expiresAt: new Date(Date.now() + BOOTSTRAP_TOKEN_TTL_MS),
    createdAt: new Date(),
  }
  const lookup = (tokenHash: string) =>
    tokenHash === validHash && !trace.spent
      ? Effect.succeed(token)
      : Effect.fail(new BootstrapTokenNotFoundError({ tokenHash }))
  return Layer.mergeAll(
    Layer.succeed(
      BootstrapTokenRepository,
      BootstrapTokenRepository.of({
        create: () => Effect.succeed(token),
        replaceAll: () => Effect.succeed(token),
        findClaimable: lookup,
        claim: (tokenHash) =>
          lookup(tokenHash).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                trace.spent = true
              })
            )
          ),
        expireAll: Effect.void,
        purgeAll: Effect.void,
      })
    ),
    Layer.succeed(
      BreachedPasswordList,
      BreachedPasswordList.of({
        fileRefusal: () => Effect.void as Effect.Effect<string | undefined>,
        check: () =>
          Effect.sync(() => {
            trace.breachChecks += 1
            return verdict
          }),
        reportBreached: () =>
          Effect.sync(() => {
            trace.breachEvents += 1
          }),
      })
    ),
    Layer.succeed(AccountProvisioner, {
      createUser: () =>
        Effect.sync(() => {
          trace.accountsCreated += 1
          return { userId: 'first-admin' }
        }),
    } as unknown as AccountProvisioner['Service']),
    Layer.succeed(AuthRepository, {
      verifyUserEmail: () => Effect.void,
    } as unknown as AuthRepository['Service'])
  )
}

const BREACH_CHECKED = {
  strategies: [{ type: 'emailAndPassword', rejectBreachedPasswords: true }],
} as const

const runClaim = (
  input: { readonly token: string; readonly email: string },
  verdict: 'clear' | 'breached' = 'clear'
) => {
  const trace: ClaimTrace = { spent: false, breachChecks: 0, breachEvents: 0, accountsCreated: 0 }
  const result = Effect.runPromise(
    claimBootstrapToken({
      ...input,
      password: 'correct horse battery staple',
      name: 'Ada',
      authConfig: BREACH_CHECKED as never,
    }).pipe(Effect.result, Effect.provide(claimLayer(trace, verdict)))
  )
  return result.then((outcome) => ({ outcome, trace }))
}

describe('claimBootstrapToken — the token is judged first', () => {
  test('without a valid token: refused as before, no breach lookup, no event, nothing made', async () => {
    const { outcome, trace } = await runClaim(
      { token: 'b'.repeat(64), email: 'nobody@placeholder.invalid' },
      'breached'
    )
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure') expect(outcome.failure._tag).toBe('BootstrapTokenNotFoundError')
    expect(trace).toEqual({ spent: false, breachChecks: 0, breachEvents: 0, accountsCreated: 0 })
  })

  test('an unreachable address is refused saying why, the token unspent, before the breach list', async () => {
    const { outcome, trace } = await runClaim(
      { token: VALID_TOKEN, email: 'ada@placeholder.invalid' },
      'breached'
    )
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure') {
      expect(outcome.failure._tag).toBe('BootstrapAddressRefusedError')
      if (outcome.failure._tag === 'BootstrapAddressRefusedError') {
        expect(outcome.failure.message).toBe(UNREACHABLE_ADDRESS_MESSAGE)
      }
    }
    expect(trace).toEqual({ spent: false, breachChecks: 0, breachEvents: 0, accountsCreated: 0 })
  })

  test('a breached password is refused, the token unspent', async () => {
    const { outcome, trace } = await runClaim(
      { token: VALID_TOKEN, email: 'ada@example.com' },
      'breached'
    )
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure') {
      expect(outcome.failure._tag).toBe('BootstrapPasswordRefusedError')
    }
    expect(trace).toEqual({ spent: false, breachChecks: 1, breachEvents: 1, accountsCreated: 0 })
  })

  test('a valid claim spends the token and makes the first administrator', async () => {
    const { outcome, trace } = await runClaim({ token: VALID_TOKEN, email: 'ada@example.com' })
    expect(outcome._tag).toBe('Success')
    expect(trace).toEqual({ spent: true, breachChecks: 1, breachEvents: 0, accountsCreated: 1 })
  })
})

// ---------------------------------------------------------------------------
// Error type smoke checks (ensure they remain assignable to BootstrapTokenError)
// ---------------------------------------------------------------------------

describe('BootstrapTokenError union', () => {
  test('NotFound, Expired, AlreadyUsed all implement the union', () => {
    const errors = [
      new BootstrapTokenNotFoundError({ tokenHash: 'a'.repeat(64) }),
      new BootstrapTokenExpiredError({ expiresAt: new Date() }),
      new BootstrapTokenAlreadyUsedError({ usedAt: new Date() }),
    ]
    for (const e of errors) {
      expect(typeof e._tag).toBe('string')
    }
  })
})
