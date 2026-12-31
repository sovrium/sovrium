/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { PROFILE_WRITING_ROUTES } from './account-opening-routes'
import type { createAuthMiddleware } from 'better-auth/api'

/**
 * The Better Auth `before`-hook context. Re-derived here (rather than imported
 * from `auth.ts`) so this guard module has no cycle back to the instance
 * factory that consumes it — same reasoning as `admin-role-guards.ts`.
 */
type AuthMiddlewareCtx = Parameters<typeof createAuthMiddleware>[0] extends (
  ctx: infer C
) => unknown
  ? C
  : never

/**
 * Endpoints on which a CLIENT can put a value into `auth.user.image`, and where
 * in the body it sits.
 *
 * Better Auth writes that column verbatim from the request body and validates only that
 * it is a string, and several readers project it into OTHER users' browsers as an
 * `<img src>`. Every door therefore passes this guard: the value arrives at the same
 * column whichever one it takes.
 *
 * - `/sign-up/email` — `body.image`, on the one door that takes no session (vendored
 *   `sign-up.ts` writes `image: image ?? null`).
 * - `/update-user` — `body.image`, the self-service path, session-scoped.
 * - `/admin/create-user`, `/admin/update-user` — `body.data.image`. Both take a
 *   `data: z.record(z.string(), z.any())` passthrough for additional fields,
 *   so `image` rides in on it without appearing in either body schema. An admin
 *   is trusted to administer, not to plant a third-party asset in a column that
 *   renders into every other user's browser.
 *
 * The nesting mirrors `admin-role-guards.ts`, where `/admin/update-user` puts
 * `role` under `data` for the same reason. Reading the wrong key there silently
 * skips validation, so the location is data, not a conditional.
 */
const IMAGE_WRITING_PATHS = PROFILE_WRITING_ROUTES

/**
 * Read the `image` field, distinguishing "absent" from "present and null".
 *
 * The distinction is load-bearing: absent means the request is not about the
 * avatar at all and must pass through untouched (a plain name change through
 * `/update-user` must keep working), whereas an explicit `null` is a caller
 * clearing their avatar, which is allowed.
 */
const readImageField = (ctx: AuthMiddlewareCtx, location: 'body' | 'data'): unknown => {
  const body = ctx.body as { image?: unknown; data?: { image?: unknown } } | undefined
  if (location === 'data') {
    const data = body?.data
    if (typeof data !== 'object' || data === null) return undefined
    return (data as { image?: unknown }).image
  }
  return body?.image
}

/** The one 400 a client-supplied avatar URL answers, on every door that refuses it. */
export const avatarRefusal = (): APIError =>
  new APIError('BAD_REQUEST', {
    message:
      'A profile image cannot be set directly. Upload one through the account avatar endpoint, or send `image: null` to clear it.',
  })

/**
 * Refuse any client-supplied avatar URL, with a 400. `null` (clear the avatar)
 * and an absent field both pass.
 *
 * ─── WHY EVERY NON-NULL VALUE, RATHER THAN A SHAPE CHECK ────────────────────
 *
 * The shape of a URL (`/api/buckets/{bucket}/files/{key}`) says it points at THIS origin;
 * it does not say the object is the caller's. So the rule is the narrow one: a client may
 * CLEAR the column and nothing else. Setting it is a server-side act, performed by the
 * upload route after it has written the bytes itself and therefore knows what it issued.
 *
 * ─── HOW THE SERVER SETS IT ─────────────────────────────────────────────────
 *
 * This guard runs on the Better Auth request path, which `auth.api.updateUser` also
 * traverses, so an upload route writes the column through the internal adapter instead
 * (`avatar-profile-store.ts`). "The server issued this URL" is a fact only the
 * server-side path can attest to.
 *
 * ─── STATUS CODE ────────────────────────────────────────────────────────────
 *
 * 400, not 404. Standing rule S1 mandates 404 for UNAUTHORIZED access, so that
 * a probe cannot distinguish "exists but forbidden" from "does not exist". No
 * such ambiguity exists here: the caller is writing their OWN row, is allowed
 * to write it, and has simply sent a value that is not permitted. There is
 * nothing to enumerate, so a 400 discloses nothing and — unlike a 404 — tells
 * the caller what to fix.
 */
export function applyAvatarUrlGuard(ctx: AuthMiddlewareCtx) {
  const location = IMAGE_WRITING_PATHS.get(ctx.path)
  if (location === undefined) return

  const image = readImageField(ctx, location)
  // Absent → the request is not about the avatar. Explicit null → clearing it.
  if (image === undefined || image === null) return

  throw avatarRefusal()
}
