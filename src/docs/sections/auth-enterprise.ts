/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AuthPresenceSchema,
  PasskeysConfigSchema,
  ScimConfigSchema,
  SsoOidcConfigSchema,
  SsoProviderSchema,
  SsoSamlConfigSchema,
} from '@/domain/models/app/auth'
import authPasskeysAdminsDoorsBody from '@/domain/models/app/auth/auth-passkeys-admins-doors.docs.md' with { type: 'file' }
import authPasskeysAdminsOrganizationsBody from '@/domain/models/app/auth/auth-passkeys-admins-organizations.docs.md' with { type: 'file' }
import authPasskeysAdminsBody from '@/domain/models/app/auth/auth-passkeys-admins.docs.md' with { type: 'file' }
import authPasskeysBody from '@/domain/models/app/auth/auth-passkeys.docs.md' with { type: 'file' }
import authPresenceBody from '@/domain/models/app/auth/auth-presence.docs.md' with { type: 'file' }
import authScimBody from '@/domain/models/app/auth/auth-scim.docs.md' with { type: 'file' }
import authSsoDomainsBody from '@/domain/models/app/auth/auth-sso-domains.docs.md' with { type: 'file' }
import authSsoRolesBody from '@/domain/models/app/auth/auth-sso-roles.docs.md' with { type: 'file' }
import authSsoBody from '@/domain/models/app/auth/auth-sso.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Authentication articles on enterprise sign-in: single sign-on, passkeys, presence and SCIM provisioning. */
export const enterpriseArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'auth-sso',
    title: 'Single Sign-On (OIDC & SAML)',
    description:
      'Declare OpenID Connect and SAML 2.0 identity providers in config: the sign-in buttons, email-domain routing, role mapping from a claim, and who may sign up.',
    keywords: [
      'sovrium',
      'single sign-on',
      'SSO',
      'OIDC',
      'OpenID Connect',
      'SAML',
      'Okta',
      'Entra ID',
      'Keycloak',
      'identity provider',
      'role mapping',
      'domains',
    ],
    order: 7022,
    sidebarLabel: 'Single Sign-On',
    body: authSsoBody,
    documents: [SsoProviderSchema, SsoOidcConfigSchema, SsoSamlConfigSchema],
    stories: [
      'US-AUTH-SSO-001',
      'US-AUTH-SSO-002',
      'US-AUTH-SSO-003',
      'US-AUTH-SSO-004',
      'US-AUTH-SSO-005',
      'US-AUTH-SSO-006',
      'US-AUTH-SSO-007',
    ],
  }),
  defineArticle({
    slug: 'auth-sso-roles',
    title: 'SSO Roles & Sign-up',
    description:
      "Take each person's role from a claim of the identity provider, decide who may sign up through it, and cap the session length.",
    keywords: ['sovrium', 'roleMapping', 'SSO roles', 'sessionLength', 'SSO sign-up'],
    order: 7022.3,
    sidebarLabel: 'SSO Roles',
    body: authSsoRolesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-sso-domains',
    title: 'SSO Domains & Account Linking',
    description:
      "What a provider's domains close to other sign-ins, and when an existing account is linked to the provider instead of duplicated.",
    keywords: [
      'sovrium',
      'SSO domains',
      'account linking',
      'EMAIL_DOMAIN_OWNED_BY_IDENTITY_PROVIDER',
    ],
    order: 7022.6,
    sidebarLabel: 'SSO Domains',
    body: authSsoDomainsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-passkeys',
    title: 'Passkeys',
    description:
      'Enable passkey (WebAuthn) sign-in beside the other strategies: registering a passkey, the passkey sign-in button, and the host a passkey works on.',
    keywords: [
      'sovrium',
      'passkeys',
      'WebAuthn',
      'FIDO2',
      'passwordless',
      'security key',
      'rpName',
    ],
    order: 7024,
    sidebarLabel: 'Passkeys',
    body: authPasskeysBody,
    documents: [PasskeysConfigSchema],
    stories: ['US-AUTH-PASSKEYS-001', 'US-AUTH-PASSKEYS-003'],
  }),
  defineArticle({
    slug: 'auth-passkeys-admins',
    title: 'Passkeys for Administrators',
    description:
      'Ask every administrator for a passkey: turning it on, adding and removing passkeys, a lost device, scripts and AI clients.',
    keywords: [
      'sovrium',
      'passkeys',
      'requireForAdmin',
      'administrators',
      'admin plane',
      'API key',
      '404',
    ],
    order: 7024.5,
    sidebarLabel: 'Passkeys for Admins',
    body: authPasskeysAdminsBody,
    documents: [],
    stories: ['US-AUTH-PASSKEYS-002'],
  }),
  defineArticle({
    slug: 'auth-passkeys-admins-doors',
    title: "What Asks for an Admin's Passkey",
    description:
      'With passkeys required of admins: what answers 404 to a password session or an API key, what an agent refuses, and what an admin keeps without one.',
    keywords: [
      'sovrium',
      'passkeys',
      'requireForAdmin',
      'administrators',
      'API key',
      'agents',
      'approvals',
      '404',
    ],
    order: 7024.6,
    sidebarLabel: 'What Asks for a Passkey',
    body: authPasskeysAdminsDoorsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-passkeys-admins-organizations',
    title: 'Admin Passkeys with Customer Organizations',
    description:
      'With passkeys required of admins in an app serving customer organisations: what a password session, a key or an automation of an administrator still reaches.',
    keywords: [
      'sovrium',
      'passkeys',
      'requireForAdmin',
      'organizations',
      'customers',
      'staff',
      'API key',
    ],
    order: 7024.7,
    sidebarLabel: 'Admin Passkeys and Customers',
    body: authPasskeysAdminsOrganizationsBody,
    documents: [],
    stories: ['US-AUTH-PASSKEYS-004'],
  }),
  defineArticle({
    slug: 'auth-presence',
    title: 'Presence',
    description:
      'Show who is online, when each person was last seen and who is typing, to the roles you name and never to anonymous visitors.',
    keywords: [
      'sovrium',
      'presence',
      'online status',
      'last seen',
      'typing indicator',
      'visibleTo',
    ],
    order: 7025,
    sidebarLabel: 'Presence',
    body: authPresenceBody,
    documents: [AuthPresenceSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-scim',
    title: 'SCIM Provisioning',
    description:
      'Let the identity provider create, update and deactivate users and group memberships over SCIM 2.0, authenticated by a bearer token from the environment.',
    keywords: [
      'sovrium',
      'SCIM',
      'SCIM 2.0',
      'provisioning',
      'deprovisioning',
      'joiners and leavers',
      'Okta',
      'Entra ID',
      'bearer token',
      'groups',
    ],
    order: 7026,
    sidebarLabel: 'SCIM Provisioning',
    body: authScimBody,
    documents: [ScimConfigSchema],
    stories: ['US-AUTH-SCIM-001', 'US-AUTH-SCIM-002', 'US-AUTH-SCIM-003'],
  }),
]
