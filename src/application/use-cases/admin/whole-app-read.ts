/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { isHeldToOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import type { AdminReadOperation } from '@/application/use-cases/admin/admin-read-operation'
import type { AdminRoleResolvable } from '@/domain/models/app'

/**
 * Whether what the whole app holds, filed with no organisation, is withheld
 * from the caller. THE question to ask beside `isAdminEquivalent` wherever an
 * administrator is let through to more than one organisation's
 * ({@link administersWholeApp} asks both): a key naming one organisation reads
 * that one and nothing that cannot be told to be its own, and changes nothing
 * that serves the others (the console's writes, `admin-editor-writes.ts`).
 *
 * On the console and its addresses staff signed in are never held to one. In
 * the app itself, an administrator at work in an organisation is
 * (`resolveCallerReach` decides both, once per request).
 */
export const wholeAppIsWithheld: Effect.Effect<boolean, never, OrganizationBoundary> = Effect.map(
  OrganizationBoundary,
  isHeldToOrganization
).pipe(Effect.withSpan('admin.whole-app-is-withheld'))

/**
 * Whether a caller holding `role` is answered with what the whole app holds:
 * an administrator, and not one held to a single organisation. Her role is
 * asked first, so nobody else's reach is looked at.
 */
export const administersWholeApp = Effect.fn('admin.administers-whole-app')(function* (
  role: string,
  app: AdminRoleResolvable
) {
  return isAdminEquivalent(role, app) && !(yield* wholeAppIsWithheld)
})

/** An admin read withheld from a caller held to one organisation. */
interface WholeAppRead extends AdminReadOperation {
  readonly ofWholeApp: true
}

/** Whether `operation` is one {@link ofWholeApp} made. */
export const isOfWholeApp = (operation: AdminReadOperation | undefined): boolean =>
  operation !== undefined && 'ofWholeApp' in operation

/**
 * An admin read of what the whole app holds: who uses it, how many they are,
 * the audit log. It answers a caller held to one organisation as a read that
 * does not exist, before its parameters are looked at, and writes no audit
 * event; its tool is not offered to her either.
 */
export const ofWholeApp = (operation: AdminReadOperation): WholeAppRead => ({
  ...operation,
  ofWholeApp: true,
  run: (request) =>
    Effect.flatMap(wholeAppIsWithheld, (withheld) =>
      withheld ? Effect.succeed({ _tag: 'NotFound' } as const) : operation.run(request)
    ),
})
