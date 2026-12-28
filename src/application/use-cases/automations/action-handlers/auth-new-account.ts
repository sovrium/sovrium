/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isGivableRole } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { isMaskedPassword, PASSWORD_NOT_KEPT } from '../run/account-passwords'
import type { AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/** Why the account is not opened: what the step was given does not make one. */
export const createUserRefusal = (
  app: App,
  input: {
    readonly email: string
    readonly name: string
    readonly password: string | undefined
    readonly role: string | undefined
  }
): string | undefined => {
  if (input.email === '') return 'auth.createUser requires a non-empty `email`'
  if (input.name === '') return 'auth.createUser requires a non-empty `name`'
  if (input.role !== undefined && !isGivableRole(input.role, app)) {
    return `auth.createUser: '${input.role}' is not a valid role name (expected a built-in role, an admin-tier role, or one declared in auth.roles, never the guest role of the anonymous strategy)`
  }
  // `***` is what the history shows in place of a password: never one to open an account with.
  return isMaskedPassword(input.password) ? `auth.createUser: ${PASSWORD_NOT_KEPT}` : undefined
}

/** Tell the run which password it opens an account with, so its history hides it. */
export const notePassword = (automation: AutomationContext, password: string | undefined): void =>
  password === undefined ? undefined : automation.writeOnly?.called.recordPassword(password)
