/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TableSchema } from '@/domain/models/app/tables'
import { TableCalendarFeedSchema } from '@/domain/models/app/tables/calendar-feed'
import { CheckConstraintSchema } from '@/domain/models/app/tables/constraints'
import { DataProtectionRuleSchema } from '@/domain/models/app/tables/data-protection'
import fieldPermissionsBody from '@/domain/models/app/tables/field-permissions.docs.md' with { type: 'file' }
import {
  BaseFieldSchema,
  RelationshipFieldSchema,
} from '@/domain/models/app/tables/fields/field-types'
import { ForeignKeySchema } from '@/domain/models/app/tables/foreign-keys'
import tableRelationshipsBody from '@/domain/models/app/tables/foreign-keys/foreign-keys.docs.md' with { type: 'file' }
import {
  FieldPermissionSchema,
  RowLevelPredicateSchema,
  TablePermissionsSchema,
} from '@/domain/models/app/tables/permissions'
import { PrimaryKeySchema } from '@/domain/models/app/tables/primary-key'
import recordSharingBody from '@/domain/models/app/tables/record-sharing.docs.md' with { type: 'file' }
import { TableRetentionSchema } from '@/domain/models/app/tables/retention'
import rowLevelPermissionsBody from '@/domain/models/app/tables/row-level-permissions.docs.md' with { type: 'file' }
import { BusinessRuleSchema } from '@/domain/models/app/tables/rules'
import { LockRuleSchema } from '@/domain/models/app/tables/rules-lock'
import { TransitionRuleSchema } from '@/domain/models/app/tables/rules-transition'
import { ValidateRuleSchema } from '@/domain/models/app/tables/rules-validate'
import tableCalendarFeedBody from '@/domain/models/app/tables/table-calendar-feed.docs.md' with { type: 'file' }
import tableDataProtectionBody from '@/domain/models/app/tables/table-data-protection.docs.md' with { type: 'file' }
import tableIndexesConstraintsBody from '@/domain/models/app/tables/table-indexes-constraints.docs.md' with { type: 'file' }
import tablePermissionsBody from '@/domain/models/app/tables/table-permissions.docs.md' with { type: 'file' }
import tableRetentionBody from '@/domain/models/app/tables/table-retention.docs.md' with { type: 'file' }
import tableRulesBody from '@/domain/models/app/tables/table-rules.docs.md' with { type: 'file' }
import tableValidationBody from '@/domain/models/app/tables/table-validation.docs.md' with { type: 'file' }
import tablesOverviewBody from '@/domain/models/app/tables/tables-overview.docs.md' with { type: 'file' }
import { ViewColorRuleSchema, ViewColorScaleSchema } from '@/domain/models/app/tables/views'
import tableColorsBody from '@/domain/models/app/tables/views/view-colors.docs.md' with { type: 'file' }
import {
  WebhookAuthSchema,
  WebhookPayloadSchema,
  WebhookRetrySchema,
  WebhookSchema,
} from '@/domain/models/app/tables/webhooks'
import tableWebhooksBody from '@/domain/models/app/tables/webhooks/webhooks.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { recordFlowArticles } from './tables-record-flow'
import { viewArticles } from './tables-views'

export const tables = defineSection({
  slug: 'tables',
  title: 'Tables',
  order: 2000,
  tab: 'tables',
  articles: [
    defineArticle({
      slug: 'tables-overview',
      title: 'Tables Overview',
      description:
        'Configure data tables: structure, table-level properties, and the base field properties every field type shares.',
      keywords: [
        'sovrium',
        'tables',
        'data models',
        'schema',
        'fields',
        'primary key',
        'indexes',
        'constraints',
        'base field',
      ],
      order: 2000,
      sidebarLabel: 'Tables Overview',
      body: tablesOverviewBody,
      documents: [TableSchema, BaseFieldSchema],
      stories: [
        'US-TABLES-TABLE-ADVANCED',
        'US-TABLES-TABLE-API',
        'US-TABLES-TABLE-DEFINITION-001',
        'US-TABLES-TABLE-DEFINITION-004',
        'US-TABLES-TABLE-DEFINITION-006',
        'US-TABLES-TABLE-DEFINITION-007',
      ],
    }),
    defineArticle({
      slug: 'table-relationships',
      title: 'Relationships & Foreign Keys',
      description:
        'Link Sovrium tables with relationship fields — cardinalities, onDelete/onUpdate referential actions, reciprocal links, and displayField.',
      keywords: [
        'sovrium',
        'relationships',
        'cardinality',
        'one-to-many',
        'many-to-many',
        'onDelete',
        'onUpdate',
        'reciprocal',
        'displayField',
        'foreign key',
      ],
      order: 2010,
      sidebarLabel: 'Relationships',
      body: tableRelationshipsBody,
      documents: [RelationshipFieldSchema, ForeignKeySchema],
      stories: ['US-TABLES-RELATIONSHIPS-CONSTRAINTS', 'US-TABLES-RELATIONSHIPS-VIOLATIONS'],
    }),
    defineArticle({
      slug: 'table-indexes-constraints',
      title: 'Indexes & Constraints',
      description:
        'Primary keys, the indexes the engine derives from how the app reads a table, unique rules (partial ones included), and CHECK constraints for Sovrium tables.',
      keywords: [
        'sovrium',
        'indexes',
        'primary key',
        'unique constraint',
        'check constraint',
        'partial unique index',
        'derived index',
        'foreign key',
        'composite key',
      ],
      order: 2020,
      sidebarLabel: 'Indexes & Constraints',
      body: tableIndexesConstraintsBody,
      documents: [PrimaryKeySchema, CheckConstraintSchema],
      stories: ['US-TABLES-TABLE-INDEXES', 'US-TABLES-UNIQUE-CONSTRAINTS'],
    }),
    ...viewArticles,
    defineArticle({
      slug: 'table-colors',
      title: 'Colours',
      description:
        "Colour a view's rows and cells by condition or scale, and cells by hand, decided on the server so a colour never reveals a value its reader cannot read.",
      keywords: [
        'sovrium',
        'views',
        'colors',
        'conditional formatting',
        'color scale',
        'cell color',
      ],
      order: 2035,
      sidebarLabel: 'Colours',
      body: tableColorsBody,
      documents: [ViewColorRuleSchema, ViewColorScaleSchema],
      stories: ['US-TABLES-VIEWS-COLOR-RULES', 'US-TABLES-VIEWS-COLOR-SCALES'],
    }),
    defineArticle({
      slug: 'table-validation',
      title: 'Validation',
      description:
        'How Sovrium validates table data — field-level rules, CHECK constraints, uniqueness, relational integrity, and config-time schema checks.',
      keywords: [
        'sovrium',
        'validation',
        'required',
        'unique',
        'min',
        'max',
        'precision',
        'check constraint',
        'schema validation',
        'field validation',
      ],
      order: 2040,
      sidebarLabel: 'Validation',
      body: tableValidationBody,
      documents: [],
      stories: ['US-TABLES-TABLE-VALIDATION'],
    }),
    defineArticle({
      slug: 'table-permissions',
      title: 'Table Permissions',
      description:
        'RBAC and per-field permissions for Sovrium tables, with row-level scoping and the 404-not-403 anti-enumeration rule.',
      keywords: [
        'sovrium',
        'permissions',
        'RBAC',
        'field-level permissions',
        'row-level permissions',
        'roles',
        '404',
        'authorization',
        'access control',
      ],
      order: 2050,
      sidebarLabel: 'Permissions',
      body: tablePermissionsBody,
      documents: [TablePermissionsSchema],
      stories: [
        'US-TABLES-PERMISSIONS-001',
        'US-TABLES-PERMISSIONS-002',
        'US-TABLES-PERMISSIONS-005',
        'US-TABLES-PERMISSIONS-006',
        'US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ',
      ],
    }),
    defineArticle({
      slug: 'field-permissions',
      title: 'Field Permissions',
      description:
        'Who may read and write each column of a table, the defaults a viewer gets, and how a hidden field stays hidden everywhere.',
      keywords: [
        'sovrium',
        'field permissions',
        'field-level permissions',
        'viewer',
        'write-only',
        'hidden fields',
      ],
      order: 2051,
      sidebarLabel: 'Field Permissions',
      body: fieldPermissionsBody,
      documents: [FieldPermissionSchema],
      stories: [
        'US-TABLES-PERMISSIONS-003',
        'US-TABLES-PERMISSIONS-004',
        'US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES',
        'US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP',
        'US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS',
      ],
    }),
    defineArticle({
      slug: 'row-level-permissions',
      title: 'Row-Level Permissions',
      description:
        'Narrow a role to some rows of a table: owner-only records, records a person is assigned, and the roles a rule does not narrow.',
      keywords: [
        'sovrium',
        'row-level permissions',
        'row-level security',
        'currentUser',
        'assignments',
        'exemptRoles',
      ],
      order: 2053,
      sidebarLabel: 'Row-Level Permissions',
      body: rowLevelPermissionsBody,
      documents: [RowLevelPredicateSchema],
      stories: [
        'US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES',
        'US-TABLES-PERMISSIONS-ROW-LEVEL-MEMBERSHIP',
        'US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS',
        'US-TABLES-PERMISSIONS-ROW-LEVEL-TOP-ROLE-BYPASS',
        'US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION',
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
      slug: 'table-rules',
      title: 'Table Rules',
      description:
        'Business rules on record writes: locks, status transitions and validations, refused with your own message on every write path, admins and automations included.',
      keywords: [
        'sovrium',
        'business rules',
        'lock',
        'read-only',
        'transition',
        'workflow',
        'validation',
        'status',
        'record state',
      ],
      order: 2055,
      sidebarLabel: 'Rules',
      body: tableRulesBody,
      documents: [BusinessRuleSchema, LockRuleSchema, TransitionRuleSchema, ValidateRuleSchema],
      stories: [
        'US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS',
        'US-TABLES-BUSINESS-RULES-LOCK-RULES',
        'US-TABLES-BUSINESS-RULES-TRANSITION-RULES',
        'US-TABLES-BUSINESS-RULES-VALIDATE-RULES',
        'US-TABLES-BUSINESS-RULES-WRITE-PATHS',
      ],
    }),
    defineArticle({
      slug: 'table-data-protection',
      title: 'Data Protection',
      description:
        'Say who may export, copy and print a table, and refuse or mask the card numbers, IBANs and national ids typed into it, on every road.',
      keywords: [
        'sovrium',
        'data loss prevention',
        'dlp',
        'export',
        'mask',
        'card number',
        'iban',
        'social security number',
        'sensitive data',
      ],
      order: 2057,
      sidebarLabel: 'Data protection',
      body: tableDataProtectionBody,
      documents: [DataProtectionRuleSchema],
      stories: ['US-SECURITY-DATA-LOSS-PREVENTION'],
    }),
    defineArticle({
      slug: 'table-webhooks',
      title: 'Table Webhooks',
      description:
        'Outgoing HTTP webhooks on Sovrium record events — events, authentication (HMAC, API key, bearer), retry policy, and payload selection.',
      keywords: [
        'sovrium',
        'webhooks',
        'outgoing webhooks',
        'record events',
        'HMAC',
        'api key',
        'bearer',
        'retry',
        'payload',
        'create update delete',
      ],
      order: 2060,
      sidebarLabel: 'Webhooks',
      body: tableWebhooksBody,
      documents: [WebhookSchema, WebhookAuthSchema, WebhookRetrySchema, WebhookPayloadSchema],
      stories: [
        'US-TABLES-TABLE-WEBHOOKS-001',
        'US-TABLES-TABLE-WEBHOOKS-002',
        'US-TABLES-TABLE-WEBHOOKS-003',
        'US-TABLES-TABLE-WEBHOOKS-004',
        'US-TABLES-TABLE-WEBHOOKS-005',
        'US-TABLES-TABLE-WEBHOOKS-006',
      ],
    }),
    defineArticle({
      slug: 'table-retention',
      title: 'Table Retention',
      description:
        'Keep a table to a fixed window: a daily sweep deletes old rows for good, in batches, firing no automation. Activity entries hold only what changed.',
      keywords: [
        'sovrium',
        'retention',
        'data retention',
        'purge',
        'delete old rows',
        'log rotation',
        'window',
        'days',
        'activity log',
      ],
      order: 2070,
      sidebarLabel: 'Retention',
      body: tableRetentionBody,
      documents: [TableRetentionSchema],
      stories: ['US-TABLES-TABLE-RETENTION'],
    }),
    defineArticle({
      slug: 'table-calendar-feed',
      title: 'Calendar Feed',
      description:
        'Publish a table as an iCalendar feed each reader subscribes to from Proton, Google or Apple Calendar, at a private address listing only what they may read.',
      keywords: [
        'sovrium',
        'calendar',
        'calendar feed',
        'ics',
        'icalendar',
        'subscribe',
        'proton calendar',
        'google calendar',
        'apple calendar',
      ],
      order: 2080,
      sidebarLabel: 'Calendar Feed',
      body: tableCalendarFeedBody,
      documents: [TableCalendarFeedSchema],
      stories: ['US-TABLES-TABLE-CALENDAR-FEED'],
    }),
    ...recordFlowArticles,
  ],
})
