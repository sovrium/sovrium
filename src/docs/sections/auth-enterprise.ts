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
import authPasskeysBody from '@/domain/models/app/auth/auth-passkeys.docs.md' with { type: 'file' }
import authPresenceBody from '@/domain/models/app/auth/auth-presence.docs.md' with { type: 'file' }
import authScimBody from '@/domain/models/app/auth/auth-scim.docs.md' with { type: 'file' }
import authSsoBody from '@/domain/models/app/auth/auth-sso.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Authentication articles on enterprise sign-in: single sign-on, passkeys, presence and SCIM provisioning. */
export const enterpriseArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'auth-sso',
    title: 'Single Sign-On (OIDC & SAML)',
    description:
      'Declare OpenID Connect and SAML 2.0 identity providers in config — the sign-in buttons, email-domain routing, role mapping from a claim, and who may sign up.',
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
    slug: 'auth-passkeys',
    title: 'Passkeys',
    description:
      'Enable passkey (WebAuthn) sign-in beside the other strategies — registering a passkey, the passkey sign-in button, and requiring one for administrators.',
    keywords: [
      'sovrium',
      'passkeys',
      'WebAuthn',
      'FIDO2',
      'passwordless',
      'security key',
      'rpName',
      'requireForAdmin',
    ],
    order: 7024,
    sidebarLabel: 'Passkeys',
    body: authPasskeysBody,
    documents: [PasskeysConfigSchema],
    stories: ['US-AUTH-PASSKEYS-001', 'US-AUTH-PASSKEYS-002', 'US-AUTH-PASSKEYS-003'],
  }),
  defineArticle({
    slug: 'auth-presence',
    title: 'Presence',
    description:
      'Show who is online, when each person was last seen and who is typing — to the roles you name, never to anonymous visitors.',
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
