/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which forms a page draws where it places them by `formRef` (a `form` or a
 * `dialog`): the page renderer leaves the others out of the page, and a press
 * of one of the page's buttons finds nothing they held.
 */

import { isCrudWriteOffered } from '@/domain/models/app/auth/crud-write-offer-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { emailDomainAdmits } from '@/domain/models/app/forms/form-access-flow'
import {
  formGateAdmits,
  type GatedAccess,
} from '@/domain/models/app/forms/form-access-gate-service'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { readEmbeddedFormRef } from './embedded-form-ref'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * Whether this caller is offered the form `formRef` names.
 *
 * A form that declares its own `access` is an intake its author opened on
 * purpose — a public contact form writing to a table no visitor may write
 * through the records API — and that rule alone decides (the page's form
 * access gate applies it).
 *
 * A form that declares none is public: `/forms/<name>` serves it to anyone and
 * its submission endpoint writes with the form's authority. A signed-out
 * visitor is therefore offered the embed as that page offers it, whatever the
 * bound table's `create` grant says. A signed-in reader is offered it only
 * when the bound table lets her create — the same ladder, policy and group
 * handling as {@link isCrudWriteOffered}. That narrowing is the embed's own:
 * the submission endpoint does not judge a signed-in submitter's table grants,
 * so it is a courtesy that keeps a form she may not use off her page, never
 * the boundary that refuses her write. A form writing to no table is always
 * offered.
 */
export const isFormRefOffered = (
  formRef: string,
  app: App,
  session: SessionInfo | undefined
): boolean => {
  const form = app.forms?.find((candidate) => candidate.name === formRef)
  if (form === undefined || form.access !== undefined || session === undefined) return true
  const { table } = form.submitTo
  return table === undefined || isCrudWriteOffered('create', table, app.tables, session)
}

/** Who a placement is drawn for, and when: a role's access may end at a given time. */
interface PlacementReader {
  readonly session: SessionInfo | undefined
  readonly now: number
}

/**
 * A page drawn for many readers cannot answer by one visitor's address, so a
 * form with a country rule is never drawn in a page (it is answered at its
 * own address); a role whose access ended no longer reaches it there either.
 */
const placementPassesFormGate = (
  access: GatedAccess | undefined,
  app: App,
  { session, now }: PlacementReader
): boolean =>
  formGateAdmits(access, {
    country: () => ({ kind: 'unavailable' }),
    account:
      session === undefined
        ? undefined
        : [session.role, ...(isAdminEquivalent(session.role, app) ? ['admin'] : [])],
    now,
  })

/**
 * Whether this node places a form (a form or a dialog by `formRef`) this reader
 * is not served: one kept as a draft, one limited to email domains her
 * confirmed address is outside, one with a country rule, or one whose role
 * expiry has ended her access.
 */
export const placesUnservedForm = (node: unknown, app: App, reader: PlacementReader): boolean => {
  const ref = readEmbeddedFormRef(node)
  if (ref === undefined) return false
  const form = app.forms?.find((candidate) => candidate.name === ref)
  if (form === undefined) return false
  const { session } = reader
  const domains = form.access?.emailDomains
  return (
    isDraftForm(form) ||
    (domains !== undefined &&
      !emailDomainAdmits(domains, session?.emailVerified === true ? session.email : undefined)) ||
    !placementPassesFormGate(form.access, app, reader)
  )
}
