/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `enableTwoFactor` form drawn for an account the app's compulsory two-step
 * rule holds tells her why she is there. The engine cannot edit the app's page,
 * but it draws this form, so the form carries the reason above itself.
 *
 * Read from the session on the server, never from the address: the rule holds
 * her on every route to the page, and no query parameter is added to the
 * redirect that sends her here.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/** Whether `node` is a form running `enableTwoFactor`. */
const isEnrolmentForm = (node: Readonly<Record<string, unknown>>): boolean => {
  const action = node['action'] as { readonly type?: unknown; readonly method?: unknown } | null
  return action?.type === 'auth' && action.method === 'enableTwoFactor'
}

/** `tree` with `_enrolmentRequiredBy: appName` on the action of every enrolment form. */
const withStamp = (tree: unknown, appName: string): unknown => {
  if (Array.isArray(tree)) return tree.map((child) => withStamp(child, appName))
  if (!isRecord(tree)) return tree
  const node = tree
  const walked = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === 'action' ? value : withStamp(value, appName),
    ])
  )
  return isEnrolmentForm(node)
    ? { ...walked, action: { ...(node['action'] as object), _enrolmentRequiredBy: appName } }
    : walked
}

/** The page with its enrolment forms stamped when the reader must still enrol; else unchanged. */
export const stampEnrolmentRequirement = (
  page: Page,
  app: Pick<App, 'auth' | 'name' | 'displayName'>,
  session: SessionInfo | undefined
): Page => {
  if (session === undefined || !mustEnrol(app.auth, session)) return page
  return {
    ...page,
    components: withStamp(page.components, displayNameOf(app)) as Page['components'],
  }
}
