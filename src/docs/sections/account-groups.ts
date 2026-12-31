/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { section as adminSection } from './admin'
import { auth as authSection } from './auth'
import { authAccounts as authAccountsSection } from './auth-accounts'
import { automations as automationsSection } from './automations'
import { regroup } from './regroup'

/**
 * The rail groups of the Authentication, Accounts, Admin and Automations
 * sections. A rail group holds at most twenty articles, so each files part of
 * its articles in a group of its own; every article keeps its slug and tab.
 */
const authSplit = regroup(authSection, {
  authTwoFactorSso: {
    slug: 'auth-two-step-sso',
    title: 'Two-Step, SSO, Passkeys & SCIM',
    order: 7100,
    slugs: [
      'auth-two-factor',
      'auth-two-factor-required',
      'auth-two-factor-pages',
      'auth-two-factor-lockout',
      'auth-sso',
      'auth-sso-roles',
      'auth-sso-domains',
      'auth-passkeys',
      'auth-passkeys-admins',
      'auth-passkeys-admins-doors',
      'auth-passkeys-admins-organizations',
      'auth-presence',
      'auth-scim',
    ],
  },
})

const authAccountsSplit = regroup(authAccountsSection, {
  authOauthProvider: {
    slug: 'auth-oauth-provider',
    title: 'Your App as an OAuth Server',
    order: 7420,
    slugs: [
      'auth-oauth-server',
      'auth-oauth-clients',
      'auth-oauth-consent',
      'auth-oauth-sign-in',
      'auth-built-in-sign-in-page',
      'auth-oauth-errors',
      'auth-oauth-connected-apps',
      'auth-oauth-connection-end',
      'auth-oauth-audit',
    ],
  },
})

const adminSplit = regroup(adminSection, {
  adminAnalyticsDesign: {
    slug: 'admin-analytics-design-system',
    title: 'Analytics, Activity & Design System',
    order: 9410,
    slugs: [
      'analytics',
      'analytics-events',
      'analytics-privacy',
      'activity-monitoring',
      'activity-agent-entries',
      'activity-retention',
      'design-system-console',
      'design-system-share',
      'design-system-bundle',
      'design-system-tools',
      'design-system-facets',
    ],
  },
})

const automationsSplit = regroup(automationsSection, {
  automationConnectionTypes: {
    slug: 'automation-connection-types',
    title: 'Connections',
    order: 5040,
    slugs: [
      'automation-connections',
      'automation-connection-api-key',
      'automation-connection-basic-auth',
      'automation-connection-token-exchange',
      'automation-connection-file-servers',
      'automation-oauth2-connections',
      'automation-oauth2-client-credentials',
      'automation-oauth2-credential-requests',
      'automation-oauth2-token-renewal',
      'automation-connection-base-url-per-customer',
      'automation-connection-operations',
      'automation-connection-operation-bodies',
      'automation-connection-operation-files',
    ],
  },
})

export const auth = authSplit.parent
export const { authTwoFactorSso } = authSplit.groups
export const authAccounts = authAccountsSplit.parent
export const { authOauthProvider } = authAccountsSplit.groups
export const admin = adminSplit.parent
export const { adminAnalyticsDesign } = adminSplit.groups
export const automations = automationsSplit.parent
export const { automationConnectionTypes } = automationsSplit.groups
