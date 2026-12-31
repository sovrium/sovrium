/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One signed-in jar per role, KEPT ALIVE across the cells that share it.
 *
 * Every cell of a role reuses the role's jar, so the session behind it is
 * shared: a scenario that signs out (the auth flow photographs exactly that),
 * an `expireSession: revoke`, or an explored control that ends the session
 * would turn every LATER cell of that role into a 404 — measured on the
 * kitchen-sink, where one sign-out scenario made 284 console shots INVALID.
 * So after each cell the runner asks the server whether the jar still holds a
 * session, and signs the role in again when it does not.
 *
 * Plain async; the runner bridges it with `Effect.tryPromise`.
 */

import { openCaptureContext, signIn, type StorageState } from '../browser-context'
import { credentialFor, type HostProfile } from './host-profile'
import type { Dataset } from './scenario-schema'
import type { Browser } from '@playwright/test'

export type RoleState = StorageState | undefined | { readonly unavailable: string }

export const isUnavailable = (state: RoleState): state is { readonly unavailable: string } =>
  state !== undefined && 'unavailable' in state

export interface RoleSessions {
  readonly get: (role: string) => RoleState
  /** Sign each role in once. */
  readonly signInAll: (roles: readonly string[]) => Promise<void>
  /** Re-sign `role` when its jar no longer holds a session; answers whether it did. */
  readonly renewIfDead: (role: string) => Promise<boolean>
}

export const createRoleSessions = (input: {
  readonly browser: Browser
  readonly baseUrl: string
  readonly profile: HostProfile
  readonly dataset: Dataset
  readonly boot: {
    readonly admin: { readonly email: string; readonly password: string }
    readonly seedPassword: string
  }
  readonly onSignIn: (role: string, email: string) => void
}): RoleSessions => {
  const states = new Map<string, RoleState>()

  const signInOne = async (role: string): Promise<void> => {
    const credential = credentialFor(role, input.profile, input.dataset, input.boot)
    if (credential.kind === 'anonymous') {
      states.set(role, undefined)
      return
    }
    if (credential.kind === 'unavailable') {
      states.set(role, { unavailable: credential.reason })
      return
    }
    const context = await openCaptureContext(input.browser, {
      viewport: { width: 1440, height: 900 },
      dpr: 1,
      scheme: 'light',
    })
    try {
      await signIn(context, { ...credential, envFile: '', base: input.baseUrl })
      states.set(role, await context.storageState())
      input.onSignIn(role, credential.email)
    } finally {
      await context.close()
    }
  }

  const alive = async (state: StorageState): Promise<boolean> => {
    const context = await input.browser.newContext({ storageState: state })
    try {
      const response = await context.request.get(`${input.baseUrl}/api/auth/get-session`, {
        failOnStatusCode: false,
      })
      return response.ok() && (await response.text()).includes('"user"')
    } finally {
      await context.close()
    }
  }

  return {
    get: (role) => states.get(role),
    signInAll: async (roles) => {
      for (const role of roles) await signInOne(role)
    },
    renewIfDead: async (role) => {
      const state = states.get(role)
      if (state === undefined || isUnavailable(state) || (await alive(state))) return false
      await signInOne(role)
      return true
    },
  }
}
