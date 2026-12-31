/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which of a page's account parts its reader is offered: a component bound to
 * one of the account lists (`dataSource: { auth: <list> }`), and a form running
 * an account method.
 *
 * A list she may not read, `members` and `invitations` for anyone who may not
 * administer accounts (an administrator whose session no passkey opened, on an
 * app that requires one, included) and every list for a signed-out visitor, is not hers. Nor
 * is a form that could only fail for her. The page renderer leaves such a
 * component out, and a press of one of the page's buttons finds nothing it held.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { administratorAdmits } from '@/domain/models/app/auth/passkeys-service'
import type { ViewerIdentity } from './component-session-visibility-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** The lists that range over the whole app, read only by an administrator. */
const ADMIN_LISTS: ReadonlySet<string> = new Set(['members', 'invitations'])

/** The account methods that act on the signed-in reader's own account. */
const SIGNED_IN_METHODS: ReadonlySet<string> = new Set([
  'enableTwoFactor',
  'disableTwoFactor',
  'regenerateBackupCodes',
  'createApiKey',
  'revokeApiKey',
  'renamePasskey',
  'removePasskey',
  'revokeSession',
  'revokeOtherSessions',
])

/** The account methods that act on another member, for an administrator only. */
const ADMIN_METHODS: ReadonlySet<string> = new Set([
  'setRole',
  'resendInvitation',
  'revokeInvitation',
])

const fieldOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

/** The `auth` method a form runs, if it runs one. */
const authMethodOf = (component: object): string | undefined => {
  const action = fieldOf(component, 'action')
  const method = fieldOf(action, 'method')
  return fieldOf(action, 'type') === 'auth' && typeof method === 'string' ? method : undefined
}

/**
 * Whether the reader may run an account method at all. A page rendered without
 * a session for a signed-in reader (a mounted operator console, which carries
 * her {@link ViewerIdentity} instead) still offers her the methods acting on her
 * OWN account; the administrator's methods and the lists keep asking the session.
 */
const mayRun = (
  method: string,
  app: App,
  session: SessionInfo | undefined,
  viewer: ViewerIdentity | undefined
): boolean => {
  if (ADMIN_METHODS.has(method)) return session !== undefined && administratorAdmits(session, app)
  return !SIGNED_IN_METHODS.has(method) || session !== undefined || viewer !== undefined
}

/** The account list a component is bound to, if it is bound to one. */
export const accountListOf = (component: object): string | undefined => {
  const list = fieldOf(fieldOf(component, 'dataSource'), 'auth')
  return typeof list === 'string' ? list : undefined
}

/** Whether the reader may read the account list `list`. */
const mayList = (list: string, app: App, session: SessionInfo | undefined): boolean =>
  session !== undefined && (!ADMIN_LISTS.has(list) || administratorAdmits(session, app))

/**
 * Whether `component` is offered to the reader: always, but for an account form
 * whose method she may not run and a component bound to a list she may not read.
 */
export const isAccountPartOffered = (
  component: object,
  app: App,
  session: SessionInfo | undefined,
  viewer?: ViewerIdentity
): boolean => {
  const method = authMethodOf(component)
  if (method !== undefined && !mayRun(method, app, session, viewer)) return false
  const list = accountListOf(component)
  return list === undefined || mayList(list, app, session)
}
