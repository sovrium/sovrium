/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * At boot, a warning for each `runAs` address no account its owner could use
 * now holds (not banned, verified, holding a role the app declares, not held
 * for compulsory two-factor enrolment). The server starts regardless: the
 * account may be created after the first start, and until it qualifies the
 * automation's runs are refused naming `runAs`.
 */

import { Effect } from 'effect'
import { unqualifiedRunAsAddresses } from '@/application/use-cases/automations/run/run-as-account'
import { logWarning } from '@/infrastructure/logging/logger'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { App } from '@/domain/models/app'

export const warnUnqualifiedRunAsAccounts = (
  app: App
): Effect.Effect<void, never, AuthRepository> =>
  unqualifiedRunAsAddresses(app).pipe(
    Effect.tap((addresses) =>
      Effect.sync(() =>
        addresses.forEach((address) =>
          logWarning(
            `[automations] runAs '${address}': no active, verified account holding a role of the app holds this address (or it must still enrol in two-step verification); the runs of the automations naming it are refused until one does`
          )
        )
      )
    ),
    Effect.asVoid,
    Effect.withSpan('automations.warn-unqualified-run-as')
  )
