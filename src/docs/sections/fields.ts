/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { BaseFieldSchema } from '@/domain/models/app/tables/fields/field-types'
import fieldTypesOverviewBody from '@/domain/models/app/tables/fields/field-types/field-types.docs.md' with { type: 'file' }
import {
  BarcodeFieldSchema,
  MultipleAttachmentsFieldSchema,
  SignatureFieldSchema,
  SingleAttachmentFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/media'
import attachmentFieldsBody from '@/domain/models/app/tables/fields/field-types/media/media.docs.md' with { type: 'file' }
import signatureFieldsBody from '@/domain/models/app/tables/fields/field-types/media/signature.docs.md' with { type: 'file' }
import {
  CurrencyFieldSchema,
  DecimalFieldSchema,
  IntegerFieldSchema,
  PercentageFieldSchema,
  ProgressFieldSchema,
  RatingFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/numeric'
import numberFieldsBody from '@/domain/models/app/tables/fields/field-types/numeric/numeric.docs.md' with { type: 'file' }
import {
  LookupFieldSchema,
  RelationshipFieldSchema,
  RollupFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/relational'
import linkRulesBody from '@/domain/models/app/tables/fields/field-types/relational/link-rules.docs.md' with { type: 'file' }
import lookupFieldsBody from '@/domain/models/app/tables/fields/field-types/relational/lookup.docs.md' with { type: 'file' }
import readStateBody from '@/domain/models/app/tables/fields/field-types/relational/read-state.docs.md' with { type: 'file' }
import relationalFieldsBody from '@/domain/models/app/tables/fields/field-types/relational/relational.docs.md' with { type: 'file' }
import rollupFieldsBody from '@/domain/models/app/tables/fields/field-types/relational/rollup.docs.md' with { type: 'file' }
import {
  CheckboxFieldSchema,
  MultiSelectFieldSchema,
  SingleSelectFieldSchema,
  StatusFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/selection'
import selectionFieldsBody from '@/domain/models/app/tables/fields/field-types/selection/selection.docs.md' with { type: 'file' }
import {
  CreatedByFieldSchema,
  DeletedByFieldSchema,
  UpdatedByFieldSchema,
  UserFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/user'
import peoplePickersBody from '@/domain/models/app/tables/fields/field-types/user/user-picker.docs.md' with { type: 'file' }
import userAuditFieldsBody from '@/domain/models/app/tables/fields/field-types/user/user.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { dateFieldArticles } from './fields-dates'
import { derivedFieldArticles } from './fields-derived'
import { textFieldArticles } from './fields-text'

/**
 * Fields — the section manifest.
 *
 * Every `body` is imported `with { type: 'file' }`, so the value is a PATH and
 * the prose is never loaded until something reads it. Every entry of
 * `documents` is a VALUE import, so deleting the schema fails `tsc` here
 * rather than at the moment a reader asks for the article.
 */
export const section = defineSection({
  slug: 'fields',
  title: 'Fields',
  order: 2200,
  tab: 'tables',
  articles: [
    defineArticle({
      slug: 'field-types-overview',
      title: 'Field Types Overview',
      description:
        'Every field type a table column can declare, grouped into nine categories, and the base properties all of them share.',
      keywords: [
        'sovrium',
        'field types',
        'columns',
        'schema',
        'text',
        'numeric',
        'relational',
        'ai fields',
        'formula',
        'rollup',
        'lookup',
      ],
      order: 2200,
      sidebarLabel: 'Field Types',
      body: fieldTypesOverviewBody,
      documents: [BaseFieldSchema],
      stories: [
        'US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION',
        'US-TABLES-FIELD-TYPES-COMMON-INDEXED',
        'US-TABLES-FIELD-TYPES-COMMON-LABEL',
        'US-TABLES-FIELD-TYPES-COMMON-REQUIRED',
        'US-TABLES-FIELD-TYPES-COMMON-UNIQUE',
      ],
    }),
    ...textFieldArticles,
    defineArticle({
      slug: 'number-fields',
      title: 'Number Fields',
      description:
        'The numeric field types: integer, decimal (also spelled number), currency, percentage, rating and progress.',
      keywords: [
        'sovrium',
        'numeric fields',
        'integer',
        'decimal',
        'number',
        'currency',
        'percentage',
        'rating',
        'progress',
        'precision',
        'thousandsSeparator',
      ],
      order: 2220,
      sidebarLabel: 'Number Fields',
      body: numberFieldsBody,
      documents: [
        IntegerFieldSchema,
        DecimalFieldSchema,
        CurrencyFieldSchema,
        PercentageFieldSchema,
        RatingFieldSchema,
        ProgressFieldSchema,
      ],
      stories: [
        'US-DESIGN-SYSTEM-FIELD-TYPES-NUMERIC',
        'US-TABLES-FIELD-TYPES-NUMBER-CURRENCY',
        'US-TABLES-FIELD-TYPES-NUMBER-DECIMAL',
        'US-TABLES-FIELD-TYPES-NUMBER-INTEGER',
        'US-TABLES-FIELD-TYPES-NUMBER-PERCENTAGE',
        'US-TABLES-FIELD-TYPES-SPECIAL-PROGRESS',
        'US-TABLES-FIELD-TYPES-SPECIAL-RATING',
      ],
    }),
    ...dateFieldArticles,
    defineArticle({
      slug: 'selection-fields',
      title: 'Selection Fields',
      description:
        'The four selection field types: checkbox, single-select, multi-select and status.',
      keywords: [
        'sovrium',
        'selection fields',
        'checkbox',
        'single-select',
        'multi-select',
        'status',
        'options',
        'colors',
        'workflow states',
      ],
      order: 2240,
      sidebarLabel: 'Selection Fields',
      body: selectionFieldsBody,
      documents: [
        CheckboxFieldSchema,
        SingleSelectFieldSchema,
        MultiSelectFieldSchema,
        StatusFieldSchema,
      ],
      stories: [
        'US-DESIGN-SYSTEM-FIELD-TYPES-SELECTION',
        'US-TABLES-FIELD-TYPES-SELECTION-CHECKBOX',
        'US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT',
        'US-TABLES-FIELD-TYPES-SELECTION-SINGLE-SELECT',
        'US-TABLES-FIELD-TYPES-SELECTION-STATUS',
      ],
    }),
    defineArticle({
      slug: 'relational-fields',
      title: 'Relational Fields',
      description:
        'The three relational field types (relationship, lookup and rollup) that link tables and derive data without duplicating it, and the `relationship` field itself.',
      keywords: [
        'sovrium',
        'relational fields',
        'relationship',
        'link',
        'foreign key',
        'many-to-many',
        'onDelete',
        'displayField',
      ],
      order: 2250,
      sidebarLabel: 'Relational Fields',
      body: relationalFieldsBody,
      documents: [RelationshipFieldSchema],
      stories: [
        'US-DESIGN-SYSTEM-FIELD-TYPES-RELATIONAL',
        'US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP',
      ],
    }),
    defineArticle({
      slug: 'lookup-fields',
      title: 'Lookup Fields',
      description:
        "The `lookup` field: show a field of a linked record, such as the client's city on each order, without copying it.",
      keywords: ['sovrium', 'lookup', 'relatedField', 'relationshipField', 'linked record'],
      order: 2251,
      sidebarLabel: 'Lookup Fields',
      body: lookupFieldsBody,
      documents: [LookupFieldSchema],
      stories: ['US-TABLES-FIELD-TYPES-ADVANCED-LOOKUP'],
    }),
    defineArticle({
      slug: 'rollup-fields',
      title: 'Rollup Fields',
      description:
        "The `rollup` field: total, average, minimum or maximum of a field across the linked records, such as the total of an order's lines.",
      keywords: ['sovrium', 'rollup', 'aggregation', 'sum', 'average', 'total'],
      order: 2253,
      sidebarLabel: 'Rollup Fields',
      body: rollupFieldsBody,
      documents: [RollupFieldSchema],
      stories: ['US-TABLES-FIELD-TYPES-ADVANCED-ROLLUP'],
    }),
    defineArticle({
      slug: 'link-capacity-and-choices',
      title: 'Link Capacity and Choices',
      description:
        'Cap how many records may link to one record, and limit which records a link offers to the person writing it.',
      keywords: ['sovrium', 'relationship', 'maxPerTarget', 'capacity', 'selection', 'picker'],
      order: 2252,
      sidebarLabel: 'Link Capacity & Choices',
      body: linkRulesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'read-state',
      title: 'Read State and Unread Records',
      description:
        "Count each reader's unread child records, such as messages in a channel, and mark records read or unread per person.",
      keywords: ['sovrium', 'readState', 'readTracking', 'unread', 'unreadCount', 'inbox'],
      order: 2254,
      sidebarLabel: 'Read State',
      body: readStateBody,
      documents: [],
      stories: ['US-RECORDS-API-READ-STATE'],
    }),
    defineArticle({
      slug: 'user-audit-fields',
      title: 'User & Audit Fields',
      description:
        'The four user and audit field types (user, created-by, updated-by and deleted-by) that reference accounts and record who did what.',
      keywords: [
        'sovrium',
        'user fields',
        'created-by',
        'updated-by',
        'deleted-by',
        'audit',
        'authorship',
        'auth',
      ],
      order: 2260,
      sidebarLabel: 'User & Audit Fields',
      body: userAuditFieldsBody,
      documents: [
        UserFieldSchema,
        CreatedByFieldSchema,
        UpdatedByFieldSchema,
        DeletedByFieldSchema,
      ],
      stories: [
        'US-DESIGN-SYSTEM-FIELD-TYPES-USER',
        'US-FORMS-SUBMISSION-AUTHORSHIP',
        'US-RECORDS-API-AUTHORSHIP-CUSTOM-NAMED-FIELDS',
        'US-RECORDS-API-AUTHORSHIP-METADATA',
        'US-TABLES-FIELD-TYPES-ADVANCED-USER',
        'US-TABLES-FIELD-TYPES-SYSTEM-CREATED-BY',
        'US-TABLES-FIELD-TYPES-SYSTEM-DELETED-BY',
        'US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-BY',
      ],
    }),
    defineArticle({
      slug: 'people-pickers',
      title: 'People Pickers and Candidates',
      description:
        'Limit who a people field may hold to some roles, and what the people picker and its directory show.',
      keywords: ['sovrium', 'candidates', 'people picker', 'directory', 'assignee', 'roles'],
      order: 2262,
      sidebarLabel: 'People Pickers',
      body: peoplePickersBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'attachment-fields',
      title: 'Attachment Fields',
      description:
        'File uploads with bucket, MIME, size and thumbnail controls, plus the barcode field that shares their directory.',
      keywords: [
        'sovrium',
        'attachment fields',
        'single-attachment',
        'multiple-attachments',
        'file upload',
        'bucket',
        'MIME types',
        'barcode',
      ],
      order: 2270,
      sidebarLabel: 'Attachment Fields',
      body: attachmentFieldsBody,
      documents: [SingleAttachmentFieldSchema, MultipleAttachmentsFieldSchema, BarcodeFieldSchema],
      stories: [
        'US-DESIGN-SYSTEM-FIELD-TYPES-MEDIA',
        'US-TABLES-FIELD-TYPES-ATTACHMENT-ATTACHMENT-UPLOAD-INTEGRATION',
        'US-TABLES-FIELD-TYPES-ATTACHMENT-MULTIPLE-ATTACHMENTS',
        'US-TABLES-FIELD-TYPES-ATTACHMENT-SINGLE-ATTACHMENT',
        'US-TABLES-FIELD-TYPES-SPECIAL-BARCODE',
      ],
    }),
    defineArticle({
      slug: 'signature-fields',
      title: 'Signature Fields',
      description:
        'The `signature` field: one signature per record, drawn or typed, with its signer, instant and statement, written once.',
      keywords: ['sovrium', 'signature', 'sign', 'signature-pad', 'consent', 'evidence'],
      order: 2272,
      sidebarLabel: 'Signature Fields',
      body: signatureFieldsBody,
      documents: [SignatureFieldSchema],
      stories: [],
    }),
    ...derivedFieldArticles,
  ],
})
