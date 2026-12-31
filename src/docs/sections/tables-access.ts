/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import assignedRecordsBody from '@/domain/models/app/tables/assigned-records.docs.md' with { type: 'file' }
import fieldPermissionsBody from '@/domain/models/app/tables/field-permissions.docs.md' with { type: 'file' }
import hiddenFieldsBody from '@/domain/models/app/tables/hidden-fields.docs.md' with { type: 'file' }
import ownRowsAccessPageBody from '@/domain/models/app/tables/own-rows-access-page.docs.md' with { type: 'file' }
import {
  FieldPermissionSchema,
  RowLevelPredicateSchema,
  TablePermissionsSchema,
} from '@/domain/models/app/tables/permissions'
import recordSharingApiBody from '@/domain/models/app/tables/record-sharing-api.docs.md' with { type: 'file' }
import recordSharingBody from '@/domain/models/app/tables/record-sharing.docs.md' with { type: 'file' }
import rowLevelPermissionsBody from '@/domain/models/app/tables/row-level-permissions.docs.md' with { type: 'file' }
import sharedRecordsInPagesBody from '@/domain/models/app/tables/shared-records-in-pages.docs.md' with { type: 'file' }
import tablePermissionsBody from '@/domain/models/app/tables/table-permissions.docs.md' with { type: 'file' }
import tablePublicAccessBody from '@/domain/models/app/tables/table-public-access.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Tables articles on who may read and write: roles, visitors, columns, rows and assignments. */
export const accessArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-permissions',
    title: 'Table Permissions',
    description:
      'Role-based access control for a table, per-field read and write audiences, row-level predicates, and why an unauthorized read answers 404.',
    keywords: ['sovrium', 'permissions', 'RBAC', 'roles', '404', 'authorization', 'comments'],
    order: 2050,
    sidebarLabel: 'Permissions',
    body: tablePermissionsBody,
    documents: [TablePermissionsSchema],
    stories: [
      'US-TABLES-PERMISSIONS-001',
      'US-TABLES-PERMISSIONS-002',
      'US-TABLES-PERMISSIONS-005',
      'US-TABLES-PERMISSIONS-006',
    ],
  }),
  defineArticle({
    slug: 'table-public-access',
    title: 'Public Tables and Password Access',
    description:
      "Open a table to signed-out visitors, or to visitors who typed a page's password, and what they may then do.",
    keywords: ['sovrium', 'public', 'anonymous', 'visitors', 'readPassword', 'password'],
    order: 2050.5,
    sidebarLabel: 'Public Access',
    body: tablePublicAccessBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ'],
  }),
  defineArticle({
    slug: 'field-permissions',
    title: 'Field Permissions',
    description:
      'Who may read and write each column of a table, the defaults a viewer gets, and how a hidden field stays hidden everywhere.',
    keywords: ['sovrium', 'field permissions', 'field-level permissions', 'viewer', 'write-only'],
    order: 2051,
    sidebarLabel: 'Field Permissions',
    body: fieldPermissionsBody,
    documents: [FieldPermissionSchema],
    stories: [
      'US-TABLES-PERMISSIONS-003',
      'US-TABLES-PERMISSIONS-004',
      'US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP',
      'US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS',
    ],
  }),
  defineArticle({
    slug: 'hidden-fields',
    title: 'Hidden Fields and Records',
    description:
      "When a field rule hides a whole record or table, and how pages keep a hidden field's name, label and value off the page.",
    keywords: ['sovrium', 'hidden fields', 'field permissions', '404', 'pages'],
    order: 2051.5,
    sidebarLabel: 'Hidden Fields',
    body: hiddenFieldsBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES'],
  }),
  defineArticle({
    slug: 'row-level-permissions',
    title: 'Row-Level Permissions',
    description:
      'Narrowing a role to some rows of a table: owner-only records, records a person is assigned, and the roles a rule does not narrow.',
    keywords: [
      'sovrium',
      'row-level permissions',
      'row-level security',
      'currentUser',
      'exemptRoles',
    ],
    order: 2053,
    sidebarLabel: 'Row-Level Permissions',
    body: rowLevelPermissionsBody,
    documents: [RowLevelPredicateSchema],
    stories: [
      'US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES',
      'US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS',
      'US-TABLES-PERMISSIONS-ROW-LEVEL-TOP-ROLE-BYPASS',
      'US-TABLES-PERMISSIONS-ROW-RULE-COMPARED-VALUES',
    ],
  }),
  defineArticle({
    slug: 'record-sharing',
    title: 'Record Sharing',
    description:
      "Share one record with one account or one group at view, comment, edit or full level, capped by the sharer's own access on every request.",
    keywords: ['sovrium', 'sharing', 'share', 'record access', 'permissions'],
    order: 2052,
    sidebarLabel: 'Sharing',
    body: recordSharingBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-RECORD-SHARING'],
  }),
  defineArticle({
    slug: 'record-sharing-api',
    title: 'Record Sharing API',
    description:
      'The routes that share one record, list and remove its shares, their refusals and limits, the recipient mail, and who sees share activity.',
    keywords: ['sovrium', 'sharing', 'shares api', 'share link', 'revoke access'],
    order: 2052.3,
    sidebarLabel: 'Sharing API',
    body: recordSharingApiBody,
    documents: [],
    stories: ['US-TABLES-PERMISSIONS-RECORD-SHARE-REQUESTS'],
  }),
  defineArticle({
    slug: 'shared-records-in-pages',
    title: 'Shared Records in Pages',
    description:
      "What a share opens for its recipient, which page components show a shared record, and the record sheet's Share dialog.",
    keywords: ['sovrium', 'sharing', 'share button', 'record sheet', 'shared with you'],
    order: 2052.6,
    sidebarLabel: 'Shared Records in Pages',
    body: sharedRecordsInPagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'assigned-records',
    title: 'Assigned Records',
    description:
      'Row rules that keep a person to the records she is assigned, such as her clients, her teams or the projects she manages.',
    keywords: ['sovrium', 'assignments', 'row-level permissions', 'currentUser', 'scope'],
    order: 2053.5,
    sidebarLabel: 'Assigned Records',
    body: assignedRecordsBody,
    documents: [],
    stories: [
      'US-TABLES-PERMISSIONS-ROW-LEVEL-MEMBERSHIP',
      'US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION',
    ],
  }),
  defineArticle({
    slug: 'own-rows-access-page',
    title: 'Own Rows on the Access Page',
    description:
      "Why the console's Access page reports a table every account can read, and which row rules keep it quiet.",
    keywords: ['sovrium', 'access page', 'console', 'own rows', 'decisions'],
    order: 2053.7,
    sidebarLabel: 'Own Rows Report',
    body: ownRowsAccessPageBody,
    documents: [],
    stories: [],
  }),
]
