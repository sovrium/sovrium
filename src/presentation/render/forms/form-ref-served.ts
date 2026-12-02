/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { emailDomainAdmits } from '@/domain/models/app/forms/form-access-flow'
import {
  formGateAdmits,
  type GatedAccess,
} from '@/domain/models/app/forms/form-access-gate-service'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { readEmbeddedFormRef } from '@/domain/models/app/pages/embedded-form-ref'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * Whether this node places a form (a form or a dialog by `formRef`) this reader
 * is not served: one kept as a draft, one limited to email domains her
 * confirmed address is outside, one with a country rule, or one whose role
 * expiry has ended her access.
 */
export function placesUnservedForm(
  component: Component,
  app: App,
  session: SessionInfo | undefined
): boolean {
  const ref = readEmbeddedFormRef(component)
  if (ref === undefined) return false
  const form = app.forms?.find((candidate) => candidate.name === ref)
  if (form === undefined) return false
  const domains = form.access?.emailDomains
  return (
    isDraftForm(form) ||
    (domains !== undefined &&
      !emailDomainAdmits(domains, session?.emailVerified === true ? session.email : undefined)) ||
    !placementPassesFormGate(form.access, app, session)
  )
}

/**
 * A page drawn for many readers cannot answer by one visitor's address, so a
 * form with a country rule is never drawn in a page (it is answered at its
 * own address); a role whose access ended no longer reaches it there either.
 */
const placementPassesFormGate = (
  access: GatedAccess | undefined,
  app: App,
  session: SessionInfo | undefined
): boolean =>
  formGateAdmits(access, {
    country: () => ({ kind: 'unavailable' }),
    account:
      session === undefined
        ? undefined
        : [session.role, ...(isAdminEquivalent(session.role, app) ? ['admin'] : [])],
    now: Date.now(),
  })
