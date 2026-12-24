/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CheckConstraintSchema } from '@/domain/models/app/tables/constraints'
import { DataProtectionRuleSchema } from '@/domain/models/app/tables/data-protection'
import { PrimaryKeySchema } from '@/domain/models/app/tables/primary-key'
import { BusinessRuleSchema } from '@/domain/models/app/tables/rules'
import { LockRuleSchema } from '@/domain/models/app/tables/rules-lock'
import { TransitionRuleSchema } from '@/domain/models/app/tables/rules-transition'
import { ValidateRuleSchema } from '@/domain/models/app/tables/rules-validate'
import tableConfigRefusalsBody from '@/domain/models/app/tables/table-config-refusals.docs.md' with { type: 'file' }
import tableDataBlockingBody from '@/domain/models/app/tables/table-data-blocking.docs.md' with { type: 'file' }
import tableDataMaskingBody from '@/domain/models/app/tables/table-data-masking.docs.md' with { type: 'file' }
import tableDataProtectionBody from '@/domain/models/app/tables/table-data-protection.docs.md' with { type: 'file' }
import tableDerivedIndexesBody from '@/domain/models/app/tables/table-derived-indexes.docs.md' with { type: 'file' }
import tableIndexesConstraintsBody from '@/domain/models/app/tables/table-indexes-constraints.docs.md' with { type: 'file' }
import tableRuleRefusalsBody from '@/domain/models/app/tables/table-rule-refusals.docs.md' with { type: 'file' }
import tableRulesTransitionsBody from '@/domain/models/app/tables/table-rules-transitions.docs.md' with { type: 'file' }
import tableRulesBody from '@/domain/models/app/tables/table-rules.docs.md' with { type: 'file' }
import tableValidationBody from '@/domain/models/app/tables/table-validation.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Tables articles on keys, indexes and validation: what makes a row valid and findable. */
export const keyArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-indexes-constraints',
    title: 'Indexes & Constraints',
    description:
      'Primary keys, unique rules (partial ones included), and CHECK constraints for rules a single field cannot state.',
    keywords: [
      'sovrium',
      'primary key',
      'unique constraint',
      'check constraint',
      'partial unique index',
      'composite key',
      'uuid',
    ],
    order: 2020,
    sidebarLabel: 'Indexes & Constraints',
    body: tableIndexesConstraintsBody,
    documents: [PrimaryKeySchema, CheckConstraintSchema],
    stories: ['US-TABLES-TABLE-INDEXES', 'US-TABLES-UNIQUE-CONSTRAINTS'],
  }),
  defineArticle({
    slug: 'table-derived-indexes',
    title: 'Derived Indexes',
    description:
      'The engine indexes each table from its views, bound data sources, row rules and retention field; describe a read as a view to index it.',
    keywords: ['sovrium', 'indexes', 'derived index', 'slow query', 'performance', 'advise'],
    order: 2021,
    sidebarLabel: 'Derived Indexes',
    body: tableDerivedIndexesBody,
    documents: [],
    stories: [],
  }),
]

/** The Tables articles on what a write must satisfy: field validation and start-up refusals. */
export const validationArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-validation',
    title: 'Validation',
    description:
      'The checks every write passes: field rules such as required, unique, min and max, CHECK constraints across fields, and uniqueness over live records.',
    keywords: [
      'sovrium',
      'validation',
      'required',
      'unique',
      'min',
      'max',
      'precision',
      'check constraint',
      'field validation',
    ],
    order: 2040,
    sidebarLabel: 'Validation',
    body: tableValidationBody,
    documents: [],
    stories: ['US-TABLES-TABLE-VALIDATION'],
  }),
  defineArticle({
    slug: 'table-config-refusals',
    title: 'Configuration Refusals at Start',
    description:
      'The table and field names, reserved words and missing references the config check refuses at start, each stopping the boot and naming its path.',
    keywords: ['sovrium', 'validate', 'reserved name', 'boot error', 'schema validation'],
    order: 2041,
    sidebarLabel: 'Start-up Refusals',
    body: tableConfigRefusalsBody,
    documents: [],
    stories: [],
  }),
]

/** The Tables articles on business rules and sensitive values: locks, transitions, masks and blocks. */
export const ruleArticles: readonly DocArticle[] = [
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
      'workflow',
      'record state',
      'freeze',
    ],
    order: 2055,
    sidebarLabel: 'Rules',
    body: tableRulesBody,
    documents: [BusinessRuleSchema, LockRuleSchema],
    stories: [
      'US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS',
      'US-TABLES-BUSINESS-RULES-LOCK-RULES',
      'US-TABLES-BUSINESS-RULES-TRANSITION-RULES',
      'US-TABLES-BUSINESS-RULES-VALIDATE-RULES',
      'US-TABLES-BUSINESS-RULES-WRITE-PATHS',
    ],
  }),
  defineArticle({
    slug: 'table-rules-transitions',
    title: 'Transition and Validation Rules',
    description:
      'List the moves a status may make, and a condition a record must meet after a write, each refused with your own message.',
    keywords: ['sovrium', 'transition', 'status flow', 'workflow', 'validate rule', 'status'],
    order: 2055.3,
    sidebarLabel: 'Transitions & Validations',
    body: tableRulesTransitionsBody,
    documents: [TransitionRuleSchema, ValidateRuleSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'table-rule-refusals',
    title: 'Rule Refusals and Locks',
    description:
      'What a write that breaks a table rule returns on each road, and the _locks block telling a reader what she may still change.',
    keywords: ['sovrium', 'rule refusal', 'VALIDATION_ERROR', '_locks', 'locked fields'],
    order: 2055.6,
    sidebarLabel: 'Rule Refusals',
    body: tableRuleRefusalsBody,
    documents: [],
    stories: [],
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
    slug: 'table-data-blocking',
    title: 'Blocking Sensitive Values',
    description:
      'Refuse any write holding a card number, IBAN or national id in the fields a block rule reads, on every write road.',
    keywords: ['sovrium', 'block', 'card number', 'iban', 'sensitive data', 'dlp'],
    order: 2057.3,
    sidebarLabel: 'Blocking',
    body: tableDataBlockingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'table-data-masking',
    title: 'Masking Sensitive Values',
    description:
      'Keep a card number, IBAN or national id stored and show it with all but its last four characters hidden outside revealTo.',
    keywords: ['sovrium', 'mask', 'last four digits', 'revealTo', 'card number', 'dlp'],
    order: 2057.6,
    sidebarLabel: 'Masking',
    body: tableDataMaskingBody,
    documents: [],
    stories: [],
  }),
]
