/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import authAccessGrantsBody from '@/domain/models/app/auth/auth-access-grants.docs.md' with { type: 'file' }
import authNetworkAccessBody from '@/domain/models/app/auth/auth-network-access.docs.md' with { type: 'file' }
import authOrganizationRecordsStaffBody from '@/domain/models/app/auth/auth-organization-records-staff.docs.md' with { type: 'file' }
import authUserAttributesBody from '@/domain/models/app/auth/auth-user-attributes.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Access Control articles split from roles and assignments: account values, network limits, record grants and what staff read. */
export const accessExtraArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'auth-organization-records-staff',
    title: 'Organization Records for Staff',
    description:
      'What an administrator reads in an app serving several customer companies: the records of every one, whose each is, and one company at a time.',
    keywords: [
      'sovrium',
      'organizations',
      'administrator',
      'staff',
      'organization filter',
      'multi-tenant',
    ],
    order: 7213.5,
    sidebarLabel: 'Records for Staff',
    body: authOrganizationRecordsStaffBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-ORGANIZATION-STAFF'],
  }),
  defineArticle({
    slug: 'auth-user-attributes',
    title: 'User Attributes',
    description:
      'Values each account may hold, such as a region, set by an admin and read by row rules and filters.',
    keywords: [
      'sovrium',
      'user attributes',
      'region',
      '$currentUser.attributes',
      'set-user-attributes',
    ],
    order: 7202,
    sidebarLabel: 'User Attributes',
    body: authUserAttributesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-network-access',
    title: 'Network Access by Role',
    description:
      'Let some roles use the app, the API or the console only from the networks you list.',
    keywords: [
      'sovrium',
      'networkAccess',
      'IP allowlist',
      'office network',
      'auth.network.refused',
    ],
    order: 7204,
    sidebarLabel: 'Network Access',
    body: authNetworkAccessBody,
    documents: [],
    stories: ['US-SECURITY-NETWORK-ACCESS'],
  }),
  defineArticle({
    slug: 'auth-access-grants',
    title: 'Access Grants',
    description:
      'Give an account some records of a scope table under a role: the admin API, what a grant reads back, and seeding grants.',
    keywords: ['sovrium', 'user_access', 'grant', 'scopeTables', 'record access', 'seed grants'],
    order: 7226,
    sidebarLabel: 'Access Grants',
    body: authAccessGrantsBody,
    documents: [],
    stories: [],
  }),
]
