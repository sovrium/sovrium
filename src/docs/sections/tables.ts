/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TableSchema } from '@/domain/models/app/tables'
import { TableCalendarFeedSchema } from '@/domain/models/app/tables/calendar-feed'
import {
  BaseFieldSchema,
  RelationshipFieldSchema,
} from '@/domain/models/app/tables/fields/field-types'
import { ForeignKeySchema } from '@/domain/models/app/tables/foreign-keys'
import tableRelationshipsBody from '@/domain/models/app/tables/foreign-keys/foreign-keys.docs.md' with { type: 'file' }
import tableLinkPickerBody from '@/domain/models/app/tables/foreign-keys/link-picker.docs.md' with { type: 'file' }
import { TableRetentionSchema } from '@/domain/models/app/tables/retention'
import tableCalendarFeedAddressBody from '@/domain/models/app/tables/table-calendar-feed-address.docs.md' with { type: 'file' }
import tableCalendarFeedBody from '@/domain/models/app/tables/table-calendar-feed.docs.md' with { type: 'file' }
import tableRetentionBody from '@/domain/models/app/tables/table-retention.docs.md' with { type: 'file' }
import tablesOverviewBody from '@/domain/models/app/tables/tables-overview.docs.md' with { type: 'file' }
import { ViewColorRuleSchema, ViewColorScaleSchema } from '@/domain/models/app/tables/views'
import cellColorsBody from '@/domain/models/app/tables/views/cell-colors.docs.md' with { type: 'file' }
import tableColorsBody from '@/domain/models/app/tables/views/view-colors.docs.md' with { type: 'file' }
import {
  WebhookAuthSchema,
  WebhookPayloadSchema,
  WebhookRetrySchema,
  WebhookSchema,
} from '@/domain/models/app/tables/webhooks'
import webhookDeliveryBody from '@/domain/models/app/tables/webhooks/webhook-delivery.docs.md' with { type: 'file' }
import tableWebhooksBody from '@/domain/models/app/tables/webhooks/webhooks.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { accessArticles } from './tables-access'
import { keyArticles, ruleArticles, validationArticles } from './tables-integrity'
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
        'Link Sovrium tables with relationship fields: cardinalities, onDelete/onUpdate referential actions, reciprocal links, and displayField.',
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
      slug: 'table-link-picker',
      title: 'Creating Records from a Link Picker',
      description:
        "Let a link's picker create the record a search did not find, and cap how many records a multi-valued link may hold.",
      keywords: [
        'sovrium',
        'relationship',
        'record picker',
        'allowCreate',
        'maxLinked',
        'inline create',
      ],
      order: 2011,
      sidebarLabel: 'Link Picker',
      body: tableLinkPickerBody,
      documents: [],
      stories: [],
    }),
    ...keyArticles,
    ...viewArticles,
    defineArticle({
      slug: 'table-colors',
      title: 'Colours',
      description:
        "Colour a view's rows and cells by condition or scale, decided on the server so a colour never reveals a value its reader cannot read.",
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
      slug: 'table-cell-colors',
      title: 'Cell Colours Set by Hand',
      description:
        "Let a person colour a table's cells and their text herself, as in a spreadsheet, stored with the record and drawn wherever she may read the field.",
      keywords: ['sovrium', 'cell color', 'highlight', 'cellColors', 'spreadsheet'],
      order: 2036,
      sidebarLabel: 'Cell Colours',
      body: cellColorsBody,
      documents: [],
      stories: [],
    }),
    ...validationArticles,
    ...accessArticles,
    ...ruleArticles,
    defineArticle({
      slug: 'table-webhooks',
      title: 'Table Webhooks',
      description:
        'Outgoing HTTP webhooks on record events: which events fire, authentication (HMAC, API key, bearer), and payload selection.',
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
      documents: [WebhookSchema, WebhookAuthSchema, WebhookPayloadSchema],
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
      slug: 'table-webhook-delivery',
      title: 'Webhook Delivery and Retries',
      description:
        'How a table webhook is delivered in the background, retried after a failure, logged, and managed or tested over the API.',
      keywords: ['sovrium', 'webhooks', 'retry', 'delivery log', 'test webhook', 'resend'],
      order: 2061,
      sidebarLabel: 'Webhook Delivery',
      body: webhookDeliveryBody,
      documents: [WebhookRetrySchema],
      stories: [],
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
    defineArticle({
      slug: 'table-calendar-feed-address',
      title: 'Calendar Feed Address',
      description:
        'How a reader gets, replaces and revokes her private calendar address, from the API or from a Subscribe button on a page.',
      keywords: ['sovrium', 'calendar feed', 'subscribe', 'webcal', 'ics', 'token'],
      order: 2081,
      sidebarLabel: 'Calendar Address',
      body: tableCalendarFeedAddressBody,
      documents: [],
      stories: [],
    }),
    ...recordFlowArticles,
  ],
})
