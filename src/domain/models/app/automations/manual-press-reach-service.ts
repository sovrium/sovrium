/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  isOpenToEveryone,
  requiresOnlyASession,
} from '@/domain/models/app/auth/permission-evaluation'
import { pagesBindingAutomation } from '@/domain/models/app/pages/page-automation-binding-service'

/**
 * Who can press a `manual` automation from a page: the ONE judgement of the
 * page road that both the open-trigger rule (who may reach a host) and the
 * approval lock's trigger list (who may freeze a record) read.
 *
 * A page binds the automation when a button, an alert-dialog confirm or a
 * data form on it, at any depth and inside any placed component template,
 * runs it ({@link pagesBindingAutomation}). A page is open to:
 *
 *   - anyone, when it declares no `access`, `all`, or only a shared password;
 *   - any signed-in account, when it requires `authenticated`;
 *   - any account of a role, when its role list holds a role in `roles`.
 *
 * A page whose role list holds none of `roles` is closed. A component's
 * `visibility` is not counted: it hides a button, it does not guard the road.
 * Runs over the config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** Who a page binding an automation lets press it. */
export type PageReach =
  | { readonly kind: 'anyone' }
  | { readonly kind: 'signed-in' }
  | { readonly kind: 'role'; readonly role: string }

/** One page that binds the automation and is open, with who it is open to. */
export interface OpenPress {
  readonly page: string
  readonly reach: PageReach
}

/** The `require` a page's `access` holds: the value itself, or an extended block's. */
const requireOf = (access: unknown): unknown => (isRecord(access) ? access['require'] : access)

/**
 * Who a page's `access` lets in, when anyone holding a role in `roles` can
 * open it; `undefined` when only a role the team gives may. Any shape other
 * than a role list is open: the page road is closed only by a list.
 */
export const pageReachOf = (access: unknown, roles: ReadonlySet<string>): PageReach | undefined => {
  const require = requireOf(access)
  if (require === undefined || isOpenToEveryone(require as never)) return { kind: 'anyone' }
  if (requiresOnlyASession(require as never)) return { kind: 'signed-in' }
  if (!Array.isArray(require)) return { kind: 'anyone' }
  const role = require.map(String).find((candidate) => roles.has(candidate))
  return role === undefined ? undefined : { kind: 'role', role }
}

/** The words a refusal gives for one open page. */
export const openPressReason = ({ page, reach }: OpenPress): string => {
  const who =
    reach.kind === 'anyone'
      ? 'anyone'
      : reach.kind === 'signed-in'
        ? 'any signed-in account'
        : `any '${reach.role}' account`
  return `a control on page '${page}', which ${who} may open`
}

/** The pages binding the automation `name` that a holder of a role in `roles` can open. */
export const openPressesOf = (
  config: RawRecord,
  name: string,
  roles: ReadonlySet<string>
): readonly OpenPress[] =>
  pagesBindingAutomation(config as never, name).flatMap((page) => {
    const reach = pageReachOf(page.access, roles)
    const label = String(page.name ?? page.path ?? '(unnamed)')
    return reach === undefined ? [] : [{ page: label, reach }]
  })
