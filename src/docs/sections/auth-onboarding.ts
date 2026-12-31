/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import apiKeyLimitsBody from '@/domain/models/app/auth/api-key-limits.docs.md' with { type: 'file' }
import apiKeyOrganizationBody from '@/domain/models/app/auth/api-key-organization.docs.md' with { type: 'file' }
import apiKeyScopeBody from '@/domain/models/app/auth/api-key-scope.docs.md' with { type: 'file' }
import authActiveScopeBody from '@/domain/models/app/auth/auth-active-scope.docs.md' with { type: 'file' }
import authBuiltInSignInPageBody from '@/domain/models/app/auth/auth-built-in-sign-in-page.docs.md' with { type: 'file' }
import authCloudSignInBody from '@/domain/models/app/auth/auth-cloud-sign-in.docs.md' with { type: 'file' }
import authFirstAdminBody from '@/domain/models/app/auth/auth-first-admin.docs.md' with { type: 'file' }
import authInvitationDelegationBody from '@/domain/models/app/auth/auth-invitation-delegation.docs.md' with { type: 'file' }
import authInviteLinksBody from '@/domain/models/app/auth/auth-invite-links.docs.md' with { type: 'file' }
import authOauthAuditBody from '@/domain/models/app/auth/auth-oauth-audit.docs.md' with { type: 'file' }
import authOauthClientsBody from '@/domain/models/app/auth/auth-oauth-clients.docs.md' with { type: 'file' }
import authOauthConnectedAppsBody from '@/domain/models/app/auth/auth-oauth-connected-apps.docs.md' with { type: 'file' }
import authOauthConnectionEndBody from '@/domain/models/app/auth/auth-oauth-connection-end.docs.md' with { type: 'file' }
import authOauthConsentBody from '@/domain/models/app/auth/auth-oauth-consent.docs.md' with { type: 'file' }
import authOauthErrorsBody from '@/domain/models/app/auth/auth-oauth-errors.docs.md' with { type: 'file' }
import authOauthSignInBody from '@/domain/models/app/auth/auth-oauth-sign-in.docs.md' with { type: 'file' }
import authSessionSecurityBody from '@/domain/models/app/auth/auth-session-security.docs.md' with { type: 'file' }
import deviceAuthorizationLoopbackBody from '@/domain/models/app/auth/device-authorization-loopback.docs.md' with { type: 'file' }
import { AuthInviteLinksSchema } from '@/domain/models/app/auth/invite-links'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Accounts articles split from sessions, user management, invitations and access requests. */
export const onboardingArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'auth-session-security',
    title: 'Session Security',
    description:
      'What keeps a session cookie to the browser that opened it, and what decides its Secure flag.',
    keywords: [
      'sovrium',
      'session cookie',
      'Secure flag',
      'TRUSTED_PROXY_HOPS',
      'sovrium-session-mark',
    ],
    order: 7401,
    sidebarLabel: 'Session Security',
    body: authSessionSecurityBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-active-scope',
    title: 'Active Scope',
    description:
      'Let a user who holds several records of a scope table pick the one in context, and filter pages by it.',
    keywords: ['sovrium', 'active scope', 'activeAssignment', 'switch company', 'multi-tenant'],
    order: 7402,
    sidebarLabel: 'Active Scope',
    body: authActiveScopeBody,
    documents: [],
    stories: ['US-AUTH-ACTIVE-SCOPE-SESSION'],
  }),
  defineArticle({
    slug: 'auth-first-admin',
    title: 'First Administrator',
    description:
      'Where the first administrator comes from on a fresh database: environment variables, the CLI, or a one-time bootstrap token.',
    keywords: ['sovrium', 'first admin', 'AUTH_ADMIN_EMAIL', 'admin create', 'bootstrap token'],
    order: 7409,
    sidebarLabel: 'First Admin',
    body: authFirstAdminBody,
    documents: [],
    stories: ['US-USER-MGMT-ADMIN-BOOTSTRAP'],
  }),
  defineArticle({
    slug: 'auth-cloud-sign-in',
    title: 'Sovrium Cloud Sign-in',
    description:
      'How an app hosted on Sovrium Cloud lets its owner sign in to the console with her Cloud account.',
    keywords: ['sovrium', 'Sovrium Cloud', 'platform SSO', 'SOVRIUM_PLATFORM_SSO_ISSUER'],
    order: 7409.5,
    sidebarLabel: 'Cloud Sign-in',
    body: authCloudSignInBody,
    documents: [],
    stories: ['US-USER-MGMT-PLATFORM-SSO'],
  }),
  defineArticle({
    slug: 'auth-invitation-delegation',
    title: 'Delegated Invitations',
    description:
      "Let a role other than admin invite people, who then receive the inviter's own grants under the invited role.",
    keywords: ['sovrium', 'canInvite', 'delegated invitation', 'scoped invitation', 'team invite'],
    order: 7414.5,
    sidebarLabel: 'Delegated Invitations',
    body: authInvitationDelegationBody,
    documents: [],
    stories: ['US-AUTH-SCOPED-INVITATIONS'],
  }),
  defineArticle({
    slug: 'auth-invite-links',
    title: 'Invite Links',
    description:
      'One shared link that lets many people ask for an invitation, with one role, an expiry and a use limit.',
    keywords: ['sovrium', 'invite link', 'inviteLinks', 'shareable link', 'maxUses'],
    order: 7415.5,
    sidebarLabel: 'Invite Links',
    body: authInviteLinksBody,
    documents: [AuthInviteLinksSchema],
    stories: ['US-AUTH-INVITE-LINKS'],
  }),
  defineArticle({
    slug: 'api-key-scope',
    title: 'API Key Scope',
    description:
      'Mint a key that does less than its owner: read only, or only on the API or MCP, and what any key is refused on the auth endpoints.',
    keywords: ['sovrium', 'read-only API key', 'key scope', 'surfaces', 'mcp key'],
    order: 7404.5,
    sidebarLabel: 'API Key Scope',
    body: apiKeyScopeBody,
    documents: [],
    stories: ['US-AUTH-SCOPED-API-KEYS'],
  }),
  defineArticle({
    slug: 'api-key-limits',
    title: 'API Key Limits',
    description:
      'Mint a key for one job: only some records, or only some automations, and what stops it.',
    keywords: ['sovrium', 'limited API key', 'key records', 'key automations', 'trigger.key'],
    order: 7404.6,
    sidebarLabel: 'API Key Limits',
    body: apiKeyLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'api-key-organization',
    title: 'API Key of an Organization',
    description:
      'What a key works in when the app serves several customer organisations, and what an administrator’s reads and is refused.',
    keywords: ['sovrium', 'organization API key', 'key organization', 'scope.organization'],
    order: 7404.7,
    sidebarLabel: 'Organization API Key',
    body: apiKeyOrganizationBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-ORGANIZATION-KEY'],
  }),
  defineArticle({
    slug: 'device-authorization-loopback',
    title: 'Device Login Loopback',
    description:
      'The one-click return of sovrium login: the approval page sends the browser back to the CLI on this machine, with no code to compare.',
    keywords: ['sovrium', 'sovrium login', 'loopback', 'device/decide', 'Sovrium-Device-Return'],
    order: 7406.5,
    sidebarLabel: 'Device Loopback',
    body: deviceAuthorizationLoopbackBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-clients',
    title: 'OAuth Clients',
    description:
      'Who may register an app that signs in through yours, how an AI client connects by its metadata document, and the limits on client details.',
    keywords: [
      'sovrium',
      'oauth client',
      'dynamic client registration',
      'client metadata document',
      'redirect uri',
    ],
    order: 7420.1,
    sidebarLabel: 'OAuth Clients',
    body: authOauthClientsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-consent',
    title: 'OAuth Consent Screen',
    description:
      'What a user sees when an app or AI client asks to connect, the read-only or read-and-change choice, and how to reword the screen.',
    keywords: ['sovrium', 'consent screen', 'read only', 'oauth consent', 'Identified by'],
    order: 7420.2,
    sidebarLabel: 'Consent Screen',
    body: authOauthConsentBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-sign-in',
    title: 'OAuth Sign-In Return',
    description:
      'A signed-out user sent to authorize lands on your sign-in page, and every way in there carries the request on to the consent screen.',
    keywords: ['sovrium', 'callbackURL', 'prompt=login', 'max_age', 'sign-in return'],
    order: 7420.3,
    sidebarLabel: 'Sign-In Return',
    body: authOauthSignInBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-built-in-sign-in-page',
    title: 'Built-In Sign-In Page',
    description:
      'The sign-in page the engine serves when the app declares none at the sign-in path, and how to reword or replace it.',
    keywords: ['sovrium', 'sign-in page', 'login page', 'loginPage', 'signInPage'],
    order: 7420.4,
    sidebarLabel: 'Built-In Sign-In',
    body: authBuiltInSignInPageBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-errors',
    title: 'OAuth Connection Errors',
    description:
      'Where a user lands when connecting an app or AI client fails, what the client is told, and how to reword the error page.',
    keywords: ['sovrium', 'oauth error', 'access_denied', 'invalid_target', 'connection failed'],
    order: 7420.5,
    sidebarLabel: 'Connection Errors',
    body: authOauthErrorsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-connected-apps',
    title: 'Connected Apps',
    description:
      'The page and API where a user sees the apps connected to their account, switches their access and disconnects them.',
    keywords: [
      'sovrium',
      'connected apps',
      'disconnect',
      'change access',
      '/api/account/connected-apps',
    ],
    order: 7420.6,
    sidebarLabel: 'Connected Apps',
    body: authOauthConnectedAppsBody,
    documents: [],
    stories: ['US-AUTH-OAUTH-SERVER-CONNECTED-APPS'],
  }),
  defineArticle({
    slug: 'auth-oauth-connection-end',
    title: 'When an OAuth Connection Ends',
    description:
      'What ends an app or AI client connection to an account, what stops working then, and what a sign-out or password change leaves running.',
    keywords: [
      'sovrium',
      'revoke connection',
      'offline_access',
      'revokeOtherSessions',
      'introspect',
    ],
    order: 7420.7,
    sidebarLabel: 'Connection End',
    body: authOauthConnectionEndBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-oauth-audit',
    title: 'OAuth Connection Audit Trail',
    description:
      'The audit log entries written when an AI client connects, is refused, changes access or is disconnected, and the user export of connections.',
    keywords: [
      'sovrium',
      'audit log',
      'ai_client.connected',
      'ai_client.disconnected',
      'connectedApps',
    ],
    order: 7420.8,
    sidebarLabel: 'Connection Audit',
    body: authOauthAuditBody,
    documents: [],
    stories: [],
  }),
]
