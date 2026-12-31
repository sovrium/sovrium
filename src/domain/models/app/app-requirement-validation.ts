/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { validateAccessRequests, type AccessRequestsApp } from './auth/access-requests-service'
import {
  validateAllowedDomainsVerification,
  validateClaimsAreAllowed,
  validateSsoProvidersAreAllowed,
} from './auth/allowed-email-domains-service'
import { validateAnonymousStrategy, type AnonymousApp } from './auth/anonymous-sign-in-service'
import { validateInviteLinks, type InviteLinksApp } from './auth/invite-links-service'
import { validatePhoneStrategy, type PhoneApp } from './auth/phone-sign-in-service'
import { validateAllRoleReferences, validateTableRoleReferences } from './auth/role-validation'
import { validateSocialProvidersProve } from './auth/strategies/oauth/provider-address-service'
import { flattenActions } from './automations/step-read-service'
import { validateWebhookTriggersAgainstApp } from './automations/trigger/webhook-app-validation'
import { hasTriggerOfType } from './automations/trigger-entries-service'
import { validateBucketFileRuleReferences } from './buckets/bucket-file-rule-validation'
import { validateRunAsConnections } from './connections/connection-run-as-validation'
import { validateAttributeReferences } from './tables/attribute-reference-validation'
import { validateBusinessRuleAppReferences } from './tables/business-rule-validation'
import { validateCommentReaders } from './tables/comment-readers-validation'
import { validateDataProtection } from './tables/data-protection-validation'
import { tablesHoldingPersonField } from './tables/fields/field-types/user/user-directory-need-service'
import { validateRecordSharing } from './tables/record-share-validation'
import { validateRowRuleExemptRoles } from './tables/row-rule-exempt-roles-validation'
import { validateRowRuleGrantRoles } from './tables/row-rule-grant-role-validation'
import type { ActionTemplates } from './actions'
import type { Action, Automations } from './automations'
import type { Tables } from './tables'

/**
 * The config blocks a feature REQUIRES: user fields and auth or approval steps
 * need `auth`, analytics steps need `analytics`; and every role a declaration
 * names must exist. Each function is the body of one `AppSchema` filter, with
 * the same messages, kept beside `app.ts` so the schema reads as a list.
 */

/** The decode error of a person detail in an app without `auth`, as a refused config prints it. */
export const USER_FIELDS_REQUIRE_AUTH =
  'User fields (user, created-by, updated-by) require auth configuration'

/**
 * A user, created-by or updated-by field names a person, so it needs `auth`.
 *
 * Pure; `AppSchema` runs it as one of its `Schema.check` filters, so its
 * message is the decode error a refused config prints.
 */
export const validateUserFieldsRequireAuth = (app: {
  readonly tables?: Tables | undefined
  readonly auth?: unknown
}): true | string => {
  const hasUserFields = tablesHoldingPersonField(app).length > 0

  if (hasUserFields && !app.auth) {
    return USER_FIELDS_REQUIRE_AUTH
  }
  return true
}

/**
 * Every role a table permission, a row rule, a business rule, a bucket or a
 * trigger names exists. Table permissions accept the built-in and custom roles as
 * soon as `auth` exists; bucket and trigger permissions stay format-only until
 * `auth.roles` (`validateAllRoleReferences`).
 *
 * Pure; `AppSchema` runs it as one of its `Schema.check` filters, so its
 * message is the decode error a refused config prints.
 */
export const validateAppRoleReferences = (
  app: Parameters<typeof validateBusinessRuleAppReferences>[0] &
    Parameters<typeof validateDataProtection>[0] &
    Parameters<typeof validateRecordSharing>[0] &
    Parameters<typeof validateCommentReaders>[0] &
    Parameters<typeof validateAttributeReferences>[0] &
    Parameters<typeof validateTableRoleReferences>[0] &
    Parameters<typeof validateRowRuleGrantRoles>[0] &
    Parameters<typeof validateRowRuleExemptRoles>[0] &
    Parameters<typeof validateBucketFileRuleReferences>[0] &
    Parameters<typeof validateAllRoleReferences>[0]
): true | string => {
  if (!app.auth) {
    // roles: once auth exists; record sharing and a bucket's file conditions are checked either way.
    return (
      validateBusinessRuleAppReferences(app) ??
      validateDataProtection(app) ??
      validateRecordSharing(app) ??
      validateCommentReaders(app) ??
      validateBucketFileRuleReferences(app) ??
      true
    )
  }
  // Table permissions: built-in + custom roles as soon as auth exists; bucket/trigger
  // permissions stay format-only until `auth.roles` (validateAllRoleReferences).
  const tableError = validateTableRoleReferences(app)
  if (tableError !== true) return tableError
  return firstRuleRefusal(app) ?? validateAllRoleReferences(app)
}

/** The first refusal of the checks an app with `auth` runs over its rules and claims. */
const firstRuleRefusal = (
  app: Parameters<typeof validateAppRoleReferences>[0]
): string | undefined =>
  [
    // First: an open phone sign-up conflicts with `allowedEmailDomains` as a whole.
    () => validatePhoneStrategy({ auth: app.auth } as PhoneApp),
    () => validateClaimsAreAllowed(app.auth as Parameters<typeof validateClaimsAreAllowed>[0]),
    () =>
      validateSsoProvidersAreAllowed(
        app.auth as Parameters<typeof validateSsoProvidersAreAllowed>[0]
      ),
    () =>
      validateSocialProvidersProve(app.auth as Parameters<typeof validateSocialProvidersProve>[0]),
    () =>
      validateAllowedDomainsVerification(
        app.auth as Parameters<typeof validateAllowedDomainsVerification>[0]
      ),
    () => validateAccessRequests({ auth: app.auth } as AccessRequestsApp),
    () => validateInviteLinks({ auth: app.auth } as InviteLinksApp),
    () => validateAnonymousStrategy({ auth: app.auth, agents: app.agents } as AnonymousApp),
    () => validateRowRuleGrantRoles(app),
    () => validateRowRuleExemptRoles(app),
    () => validateAttributeReferences(app),
    () => validateBucketFileRuleReferences(app),
    () => validateBusinessRuleAppReferences(app),
    () => validateDataProtection(app),
    () => validateRecordSharing(app),
    () => validateCommentReaders(app),
  ].reduce<string | undefined>((found, check) => found ?? check(), undefined)

/**
 * Auth triggers and auth actions need `auth`; session webhooks are checked against
 * the app by `validateWebhookTriggersAgainstApp`, and a `runAs` automation may not
 * use a per-user connection (`validateRunAsConnections`).
 *
 * Pure; `AppSchema` runs it as one of its `Schema.check` filters, so its
 * message is the decode error a refused config prints.
 */
export const validateAutomationAuthRequirements = (
  app: {
    readonly automations?: Automations | undefined
    readonly auth?: unknown
  } & Parameters<typeof validateWebhookTriggersAgainstApp>[0] &
    Parameters<typeof validateRunAsConnections>[0]
): true | string => {
  if (!app.automations) return true
  const hasAuthTrigger = app.automations.some((a) => hasTriggerOfType(a, 'auth'))
  if (hasAuthTrigger && !app.auth) {
    return 'Auth triggers require auth configuration to be enabled'
  }

  const hasAuthAction = app.automations.some((a) =>
    a.actions.some((action) => action.type === 'auth')
  )
  if (hasAuthAction && !app.auth) {
    return 'Auth actions require auth configuration to be enabled'
  }
  const webhookVerdict = validateWebhookTriggersAgainstApp(app)
  return webhookVerdict === true ? validateRunAsConnections(app) : webhookVerdict
}

/**
 * An analytics action needs `analytics`.
 *
 * Pure; `AppSchema` runs it as one of its `Schema.check` filters, so its
 * message is the decode error a refused config prints.
 */
export const validateAnalyticsActionRequirement = (app: {
  readonly automations?: Automations | undefined
  readonly analytics?: unknown
}): true | string => {
  if (!app.automations) return true

  const hasAnalyticsAction = app.automations.some((a) =>
    a.actions.some((action) => action.type === 'analytics')
  )
  if (hasAnalyticsAction && !app.analytics) {
    return 'Analytics actions require analytics configuration to be enabled'
  }
  return true
}

/**
 * An approval step waits on a signed-in approver, so it needs `auth` — wherever
 * a run can reach it: inside a `loop` or a `path`, or in an `app.actions[]` template.
 *
 * Pure; `AppSchema` runs it as one of its `Schema.check` filters, so its
 * message is the decode error a refused config prints.
 */
export const validateApprovalActionRequirement = (app: {
  readonly automations?: Automations | undefined
  readonly actions?: ActionTemplates | undefined
  readonly auth?: unknown
}): true | string => {
  // Every step a run can reach: an approval inside a `loop` body or a
  // `path` branch waits on a signed-in approver exactly like a top-level one,
  // and so does one declared as an `app.actions[]` template — a `$ref` is
  // rewritten to its template before the run dispatches anything.
  const declared: ReadonlyArray<Action> = [
    ...(app.automations ?? []).flatMap((a) => a.actions),
    ...(app.actions ?? []).map((template) => template.action),
  ]
  const hasApprovalAction = flattenActions(declared).some((action) => action.type === 'approval')
  if (hasApprovalAction && !app.auth) {
    return 'Approval actions require auth configuration to be enabled'
  }
  return true
}
