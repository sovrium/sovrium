/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Turning the texted second factor on answers the account's backup codes, as
 * turning on an authenticator does: a sign-in that was itself a texted code is
 * never finished by another texted code, so the backup codes are how an
 * account whose only second factor is a text finishes one.
 *
 * The auth library's `otp` method turns the factor on at once and answers no
 * codes, so this `after` hook gives them: the account's own when it already
 * holds a second-factor row (an authenticator turned on before), else ten new
 * ones, stored as the library stores them (encrypted under the instance's
 * secret) on a row whose authenticator secret
 * is a fresh random one nobody holds and which is left unverified, so turning
 * on an authenticator later replaces it.
 */

import { createAuthMiddleware } from 'better-auth/api'
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { endpointSucceeded } from './hook-context'
import type { AuthMiddlewareCtx } from './hook-context'

/** One second-factor row, as this hook reads it. */
interface TwoFactorRow {
  readonly id: string
  readonly backupCodes?: string | null
}

/** Ten codes shaped as the library shapes them (`xxxxx-xxxxx`). */
const freshBackupCodes = (): readonly string[] =>
  Array.from({ length: 10 }, () => generateRandomString(10, 'a-z', '0-9', 'A-Z')).map(
    (code) => `${code.slice(0, 5)}-${code.slice(5)}`
  )

/** The stored codes of a row, when they decrypt to a list. */
const storedCodes = async (
  ctx: AuthMiddlewareCtx,
  row: TwoFactorRow | null
): Promise<readonly string[] | undefined> => {
  if (typeof row?.backupCodes !== 'string') return undefined
  // Stored another way (it does not decrypt, or is not a list): the codes are made again.
  const decrypted = await symmetricDecrypt({
    key: ctx.context.secretConfig,
    data: row.backupCodes,
  }).catch((): undefined => undefined)
  const parsed = decrypted === undefined ? undefined : parseJsonText(decrypted)
  return Array.isArray(parsed) && parsed.every((code) => typeof code === 'string')
    ? (parsed as readonly string[])
    : undefined
}

/** Codes encrypted as the library stores them. */
const sealed = (ctx: AuthMiddlewareCtx, codes: readonly string[]): Promise<string> =>
  symmetricEncrypt({ key: ctx.context.secretConfig, data: JSON.stringify(codes) })

/** The account's backup codes: kept when it holds readable ones, else made and stored. */
const backupCodesOf = async (ctx: AuthMiddlewareCtx, userId: string) => {
  const row = await ctx.context.adapter.findOne<TwoFactorRow>({
    model: 'twoFactor',
    where: [{ field: 'userId', value: userId }],
  })
  const kept = await storedCodes(ctx, row)
  if (kept !== undefined) return kept
  const codes = freshBackupCodes()
  if (row !== null) {
    await ctx.context.adapter.update({
      model: 'twoFactor',
      where: [{ field: 'id', value: row.id }],
      update: { backupCodes: await sealed(ctx, codes) },
    })
    return codes
  }
  await ctx.context.adapter.create({
    model: 'twoFactor',
    data: {
      userId,
      secret: await symmetricEncrypt({
        key: ctx.context.secretConfig,
        data: generateRandomString(32),
      }),
      backupCodes: await sealed(ctx, codes),
      verified: false,
    },
  })
  return codes
}

/** The `after` hook of `/two-factor/enable`: the texted factor's answer carries the backup codes. */
export const answerTextedFactorBackupCodes = createAuthMiddleware(
  async (ctx: AuthMiddlewareCtx) => {
    const { returned } = ctx.context
    if (!endpointSucceeded(returned) || returned instanceof Response) return undefined
    const answered = returned as Readonly<Record<string, unknown>>
    const userId = ctx.context.session?.user.id
    if (answered['method'] !== 'otp' || userId === undefined) return undefined
    return ctx.json({ ...answered, backupCodes: await backupCodesOf(ctx, userId) })
  }
)
