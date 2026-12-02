/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema, SchemaGetter } from 'effect'
import { TableIdSchema } from '@/domain/kernel/identity/branded-ids'
import { AiAccessSchema } from '@/domain/models/app/auth/ai-access'
import {
  validateBusinessRuleChains,
  validateBusinessRules,
} from '@/domain/models/app/tables/business-rule-validation'
import { validateCalendarFeed } from '@/domain/models/app/tables/calendar-feed-validation'
import { validateFormulaLanguage } from '@/domain/models/app/tables/formula-reach-validation'
import { validateNoLookupCycle } from '@/domain/models/app/tables/lookup-cycle-validation'
import { validateRetention } from '@/domain/models/app/tables/retention-validation'
import { validateRowRuleChains } from '@/domain/models/app/tables/row-rule-chain-validation'
import { validateRowRuleTypes } from '@/domain/models/app/tables/row-rule-types-validation'
import { validateDistinctDerivedTableNames } from '@/domain/models/app/tables/table-derived-name-validation'
import {
  validateAllRollupFields,
  validateRelationshipFieldReference,
} from '@/domain/models/app/tables/table-field-validation'
import { validateCompositeForeignKeys } from '@/domain/models/app/tables/table-foreign-keys-validation'
import { validateTablePermissions } from '@/domain/models/app/tables/table-permission-fields-validation'
import { validatePrimaryKey } from '@/domain/models/app/tables/table-primary-key-validation'
import {
  autoGenerateTableIds,
  detectCircularPermissionInheritance,
  detectCircularRelationships,
} from '@/domain/models/app/tables/table-transforms-service'
import { validateUniqueConstraints } from '@/domain/models/app/tables/table-unique-validation'
import {
  validatePublicViews,
  validateViews,
} from '@/domain/models/app/tables/table-views-validation'
import { validateWebhooks } from '@/domain/models/app/tables/table-webhooks-validation'
import { validateQueryViews } from '@/domain/models/app/tables/views/query-view-validation'
import { validateViewColors } from '@/domain/models/app/tables/views/view-colors-validation'
import {
  validateWriteOnlyFields,
  validateWriteOnlyReads,
} from '@/domain/models/app/tables/write-only-validation'
import { TableCalendarFeedSchema } from './calendar-feed'
import { TableCellColorsSchema } from './cell-colors'
import { CommentsConfigSchema } from './comments'
import { CheckConstraintsSchema } from './constraints'
import { TableDataProtectionSchema } from './data-protection'
import { TableDateDependenciesSchema } from './date-dependencies'
import { FieldsSchema } from './fields'
import { ForeignKeySchema } from './foreign-keys'
import { TableImportSchema } from './import'
import { NameSchema } from './name'
import { TablePermissionsSchema } from './permissions'
import { PrimaryKeySchema } from './primary-key'
import { TableReadTrackingSchema } from './read-tracking'
import { TableRetentionSchema } from './retention'
import { RowLevelPermissionsSchema } from './row-level-permissions'
import { TableRulesSchema } from './rules'
import { TableSourceSchema } from './source'
import { TableReaderFields } from './table-display-name'
import { TableUniqueSchema } from './table-unique'
import { RecordTemplatesSchema } from './templates'
import { ViewSchema } from './views'
import { WebhookSchema } from './webhooks'

/**
 * Table Schema
 *
 * Defines a single database table entity with its structure, fields, and constraints.
 * Each table represents a distinct entity (e.g., users, products, orders) with fields
 * that define the data schema. Tables support primary keys and unique constraints;
 * the engine derives their indexes from how the app reads them.
 *
 * @example
 * ```typescript
 * const userTable = {
 *   id: 1,
 *   name: 'users',
 *   fields: [
 *     { id: 1, name: 'email', type: 'email', required: true },
 *     { id: 2, name: 'name', type: 'single-line-text', required: true }
 *   ],
 *   primaryKey: { fields: ['id'] },
 *   unique: [{ fields: ['email'] }]
 * }
 * ```
 */

/**
 * The decoded table, before the table-level filter runs. The validators below
 * read it typed, so a renamed or reshaped option fails here at compile time
 * instead of being read through a hand-written cast.
 */
type TableShape = typeof TableStruct.Type

type ValidationError = { readonly message: string; readonly path: ReadonlyArray<string> }

const validateStructure = (
  table: TableShape,
  fieldNames: ReadonlySet<string>
): ValidationError | undefined => {
  if (table.primaryKey) {
    const primaryKeyError = validatePrimaryKey(table.primaryKey, fieldNames)
    if (primaryKeyError) return primaryKeyError
  }

  const { unique } = table
  if (unique && unique.length > 0) {
    const uniqueError = validateUniqueConstraints(unique, fieldNames)
    if (uniqueError) return uniqueError
  }

  return undefined
}

const validateAccessAndViews = (
  table: TableShape,
  fieldNames: ReadonlySet<string>
): ValidationError | undefined => {
  const { fields, views } = table
  if (table.permissions) {
    const permissionsError = validateTablePermissions(table.permissions, fields, fieldNames)
    if (permissionsError) return permissionsError
  }

  const rowRuleError =
    validateRowRuleTypes(table.rowLevelPermissions, fields) ?? validateBusinessRules(table)
  if (rowRuleError) return rowRuleError
  return views && views.length > 0 ? validateViewDeclarations(table, views, fieldNames) : undefined
}

/** A table's views: written as a query, then their fields and filters, public shape and colours. */
const validateViewDeclarations = (
  table: TableShape,
  views: NonNullable<TableShape['views']>,
  fieldNames: ReadonlySet<string>
): ValidationError | undefined =>
  validateQueryViews(table.name, views) ??
  validateViews(views, table.fields, fieldNames) ??
  validatePublicViews(views) ??
  validateViewColors(table.name, views, table.fields)

const validateTableSchema = (table: TableShape): ValidationError | true => {
  const { fields } = table
  const fieldNames = new Set(fields.map((field) => field.name))

  // A formula keeps to its own record and its language, then what a write-only
  // field refuses
  const formulaError = validateFormulaLanguage(table) ?? validateWriteOnlyFields(table)
  if (formulaError) return formulaError

  // Validate structural constraints (primaryKey, unique)
  const structureError = validateStructure(table, fieldNames)
  if (structureError) return structureError

  // Validate access control and views (permissions, views)
  const accessError = validateAccessAndViews(table, fieldNames)
  if (accessError) return accessError

  // Validate webhook name uniqueness and payload field references
  const webhookError = validateWebhooks(table.webhooks, fieldNames)
  if (webhookError) return webhookError

  return validateRetention(table) ?? validateCalendarFeed(table) ?? true
}

const TableStruct = Schema.Struct({
  id: Schema.optional(TableIdSchema),
  name: NameSchema,
  ...TableReaderFields,
  fields: FieldsSchema,
  primaryKey: Schema.optional(PrimaryKeySchema),

  /**
   * Table-level unique constraints.
   *
   * Each entry produces a unique constraint over the listed fields. Single-
   * field entries fold into the same per-field unique constraint emitted by
   * `field.unique = true`; multi-field entries are realised as a unique
   * btree index. Schema-author syntax mirrors WordPress / Webflow CMS
   * conventions:
   *
   * ```yaml
   * tables:
   *   - name: posts
   *     fields:
   *       - { name: slug, type: single-line-text }
   *     unique:
   *       - fields: [slug]
   * ```
   *
   * Used by the pages access publishing requirement (slug-management) — collection
   * pages rely on slug uniqueness to address records by URL segment.
   * Internally, the schema initializer normalizes a plain one-field entry into
   * field-level `unique: true`; every other entry becomes an engine-internal
   * unique index the index generator and index sync read.
   */
  unique: Schema.optional(TableUniqueSchema),
  views: Schema.optional(
    Schema.Array(ViewSchema).annotate({
      description:
        'Saved ways of looking at the table (a filtered, sorted, grouped subset, or a SQL view) that the API and the operator console can be asked for by name.',
    })
  ),

  /**
   * Composite foreign key constraints.
   *
   * Used for multi-column foreign keys where multiple fields together reference
   * a composite primary key in another table. Single-column foreign keys are
   * automatically created from relationship fields.
   *
   * @example Composite foreign key
   * ```typescript
   * foreignKeys: [{
   *   name: 'fk_permissions_tenant_user',
   *   fields: ['tenant_id', 'user_id'],
   *   referencedTable: 'tenant_users',
   *   referencedFields: ['tenant_id', 'user_id']
   * }]
   * ```
   *
   * @see ForeignKeySchema for full configuration options
   */
  foreignKeys: Schema.optional(
    Schema.Array(ForeignKeySchema).annotate({
      description:
        'Links spanning several fields at once, pointing at a composite key in another table. A link on a single field is declared with a relationship field instead.',
    })
  ),

  /**
   * Custom CHECK constraints for complex business rules.
   *
   * Used to enforce conditional validation at the database level beyond
   * simple field-level constraints. Useful for cross-field validation,
   * conditional requirements, and complex business logic.
   *
   * @example Conditional requirement
   * ```typescript
   * constraints: [{
   *   name: 'chk_active_members_have_email',
   *   check: '(is_active = false) OR (email IS NOT NULL)'
   * }]
   * ```
   *
   * @example Range validation
   * ```typescript
   * constraints: [{
   *   name: 'chk_end_after_start',
   *   check: 'end_date > start_date'
   * }]
   * ```
   *
   * @see CheckConstraintsSchema for full configuration options
   */
  constraints: Schema.optional(CheckConstraintsSchema),

  /** Who may read and write the table and each field — see `table-permissions.docs.md`. */
  permissions: Schema.optional(TablePermissionsSchema),

  /**
   * Server-side `when` predicates per operation, scoping the rows a permitted role
   * reaches; a row out of reach answers 404 — see `table-permissions.docs.md`.
   */
  rowLevelPermissions: Schema.optional(RowLevelPermissionsSchema),

  /**
   * Rules on sensitive values typed into the table: refuse a write holding a
   * card number, an IBAN or a national id, or keep it masked to the roles that
   * may not read it whole — see {@link TableDataProtectionSchema}.
   */
  dataProtection: Schema.optional(TableDataProtectionSchema),

  /**
   * What a record write must keep, whoever makes it: locks, transitions and
   * validations, refused with 400 and the rule's message — see {@link TableRulesSchema}
   * and `table-rules.docs.md`. Permissions say WHO may write; rules say WHAT.
   */
  rules: Schema.optional(TableRulesSchema),

  /**
   * Allow destructive operations (column drops, table drops) without confirmation.
   *
   * When set to true, migrations are allowed to drop columns that exist in the database
   * but are not present in the schema. This can result in data loss.
   *
   * When false or undefined, migrations will throw an error if a column needs to be dropped,
   * requiring explicit confirmation to proceed with data loss operations.
   *
   * @default false
   *
   * @example Allow column drops
   * ```typescript
   * {
   *   name: 'users',
   *   fields: [{ id: 1, name: 'email', type: 'email' }],
   *   allowDestructive: true // Allows dropping columns not in schema
   * }
   * ```
   */
  allowDestructive: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Lets a migration drop a column that exists in the database but no longer in the config, which permanently deletes the data it held. Left off, such a migration stops with an error instead.',
      defaultNote: 'false',
    })
  ),

  /**
   * Outgoing webhooks fired on record CRUD events (optional).
   *
   * Syntactic sugar over automations — each webhook expands to a record trigger
   * + webhook.send action internally. Webhook names must be unique within the table.
   */
  webhooks: Schema.optional(
    Schema.Array(WebhookSchema).pipe(
      Schema.annotate({
        title: 'Table Webhooks',
        description: 'Outgoing webhooks triggered on record create/update/delete events',
      })
    )
  ),

  /** How a CSV import into this table behaves — see {@link TableImportSchema}. */
  import: Schema.optional(TableImportSchema),

  /** How long the rows of this table are kept — see {@link TableRetentionSchema}. */
  retention: Schema.optional(TableRetentionSchema),
  /** The rows of this table as a calendar people subscribe to — see {@link TableCalendarFeedSchema}. */
  calendarFeed: Schema.optional(TableCalendarFeedSchema),
  cellColors: Schema.optional(TableCellColorsSchema),
  templates: Schema.optional(RecordTemplatesSchema),
  source: Schema.optional(TableSourceSchema),
  dateDependencies: Schema.optional(TableDateDependenciesSchema),
  readTracking: Schema.optional(TableReadTrackingSchema),

  /**
   * Comment system configuration for this table.
   *
   * Controls comment features like guest commenting and moderation.
   * Separate from permissions.comment (which controls who can comment).
   */
  comments: Schema.optional(CommentsConfigSchema),

  /**
   * AI/MCP exposure configuration.
   *
   * Declares this table as eligible for exposure via Sovrium's MCP server
   * (Model Context Protocol) so AI assistants like Claude can list, read,
   * create, update, or delete records (subject to RBAC). Whether the operator
   * actually mounts the MCP server is controlled separately via the
   * `MCP_ENABLED` environment variable — this flag is the schema author's
   * declaration of intent.
   *
   * The connecting MCP token's role still gates which operations execute:
   * a `viewer` token can only read/list even when `aiAccess.operations`
   * permits create/update/delete.
   *
   * @example AI-callable contacts table with hand-written description
   * ```typescript
   * aiAccess: {
   *   enabled: true,
   *   operations: ['read', 'list', 'create', 'update'],
   *   description: 'Customer contacts. Use this when the user asks about people or deals. Email is unique.',
   *   fieldExposure: 'permissioned',
   * }
   * ```
   *
   * @see AiAccessSchema for full configuration options
   */
  aiAccess: Schema.optional(AiAccessSchema),
})

export const TableSchema = TableStruct.pipe(
  Schema.annotate({
    identifier: 'Table',
    title: 'Table',
    description:
      'A database table that defines the structure of an entity in your application. Contains fields, constraints and unique rules to organize and validate data.',
    examples: [
      {
        id: 1,
        name: 'users',
        fields: [
          { id: 1, name: 'email', type: 'email' as const, required: true },
          { id: 2, name: 'name', type: 'single-line-text' as const, required: true },
        ],
      },
      {
        id: 2,
        name: 'products',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'price',
            type: 'currency' as const,
            required: true,
            currency: 'USD',
          },
          { id: 3, name: 'description', type: 'long-text' as const, required: false },
        ],
        primaryKey: { type: 'composite', fields: ['id'] },
      },
    ],
  }),
  Schema.check(
    // EFFECT 4: a filter's object-form issue is `{ path, issue }`, where v3 took
    // `{ path, message }` (`Schema.d.ts:5131` `FilterIssue`). Handing v4 the v3
    // shape does not fail a type-check into a graceful degradation — the issue
    // normalises with `issue: undefined` and the FORMATTER throws
    // `TypeError: undefined is not an object (evaluating 'issue._tag')`, so a
    // table with (say) a formula referencing a missing field crashed
    // `sovrium validate` instead of being told what was wrong with it.
    //
    // `validateTableSchema` keeps its own `{ message, path }` return: it is a
    // domain result read by its own unit tests, and adapting at the seam keeps
    // the Effect vocabulary out of the domain helpers.
    Schema.makeFilter((table: TableShape) => {
      const result = validateTableSchema(table)
      return result === true ? true : { path: result.path, issue: result.message }
    })
  )
)

export type Table = Schema.Schema.Type<typeof TableSchema>

// Re-export all table model schemas and types for convenient imports
export * from './constraints'
export * from './fields/field-name'
export * from './fields/field-types'
export * from './fields'
export * from './foreign-keys'
export * from './id'
export * from './name'
export * from './permissions'
export * from './primary-key'
export * from './row-level-permissions'
export * from './table-unique'
export * from './views'

/**
 * Data Tables
 *
 * Collection of database tables that define the data structure of your application.
 * Each table represents an entity (e.g., users, products, orders) with fields that
 * define the schema. Tables support relationships, constraints, and various
 * field types. Tables are the foundation of your application's data model and
 * determine what information can be stored and how it relates.
 *
 * Table IDs can be:
 * - Explicit numeric IDs (e.g., 1, 2, 3)
 * - UUID strings (e.g., '550e8400-e29b-41d4-a716-446655440000')
 * - Simple string identifiers (e.g., 'products', 'users')
 * - Auto-generated (omit the id field and it will be assigned automatically)
 *
 * @example
 * ```typescript
 * const tables = [
 *   {
 *     id: 1,
 *     name: 'users',
 *     fields: [
 *       { id: 1, name: 'email', type: 'email', required: true },
 *       { id: 2, name: 'name', type: 'text', required: true }
 *     ]
 *   }
 * ]
 * ```
 */
export const TablesSchema = Schema.Array(TableSchema).pipe(
  Schema.annotate({
    identifier: 'DataTables',
    title: 'Data Tables',
    description:
      'Collection of database tables that define the data structure of your application. Each table represents an entity (e.g., users, products, orders) with fields that define the schema. Tables support relationships, constraints, and various field types. Tables are the foundation of your application data model and determine what information can be stored and how it relates.',
    examples: [
      [
        {
          id: 1,
          name: 'users',
          fields: [
            { id: 1, name: 'email', type: 'email' as const, required: true },
            { id: 2, name: 'name', type: 'single-line-text' as const, required: true },
          ],
        },
      ],
    ],
  }),
  // EFFECT 4: `Schema.transform(to, {strict, decode, encode})` is replaced by
  // `Schema.decodeTo(to, { decode, encode })` with each side wrapped in a
  // `SchemaGetter.transform` — `decodeTo` takes GETTERS, not the `Transformation`
  // that `SchemaTransformation.transform` builds; the two are not interchangeable
  // and the migration reference names only the latter.
  // (migration/v3-to-v4.md:14284). Both are data-last and the decode direction
  // is unchanged (From["Type"] -> To["Encoded"]); `strict` no longer exists.
  Schema.decodeTo(
    // The description is repeated on the DECODED array: `decodeTo` returns a new node,
    // and `app.tables` resolves to this one — without it `sovrium docs` could name
    // the top-level property and not explain it.
    Schema.Array(TableSchema.pipe(Schema.annotate({ identifier: 'TableWithRequiredId' }))).pipe(
      Schema.annotate({
        description:
          'The database tables this app defines. Each one is an entity (users, products, orders) whose fields set what can be stored, and whose relationships, unique rules and permissions set how it may be read and written.',
      })
    ),
    {
      decode: SchemaGetter.transform(
        (tables) =>
          autoGenerateTableIds(tables as ReadonlyArray<Record<string, unknown>>) as ReadonlyArray<
            Schema.Schema.Type<typeof TableSchema>
          >
      ),
      // v3 spelled the identity encode `(x) => x` under `strict: true`. v4 has
      // no `strict` on the transform; the equivalent escape hatch is
      // `passthrough({ strict: false })` — the two sides differ only in whether
      // `id` is required, and the auto-generation above is precisely what makes
      // that true, so the identity is sound in both directions.
      encode: SchemaGetter.passthrough({ strict: false }),
    }
  ),
  Schema.check(
    Schema.makeFilter((tables) => {
      const ids = tables.map((table) => table.id)
      const uniqueIds = new Set(ids)
      return ids.length === uniqueIds.size || 'Table IDs must be unique within the schema'
    })
  ),
  Schema.check(
    Schema.makeFilter((tables) => {
      const names = tables.map((table) => table.name)
      const uniqueNames = new Set(names)
      return names.length === uniqueNames.size || 'Table names must be unique within the schema'
    })
  ),
  Schema.check(Schema.makeFilter((tables) => validateDistinctDerivedTableNames(tables) ?? true)),
  Schema.check(Schema.makeFilter((tables) => validateWriteOnlyReads(tables) ?? true)),
  Schema.check(
    Schema.makeFilter((tables) => {
      const circularTables = detectCircularRelationships(tables)
      if (circularTables.length > 0) {
        return `Circular relationship dependency detected: ${circularTables.join(' -> ')} - cannot resolve table creation order`
      }
      return true
    })
  ),
  Schema.check(
    Schema.makeFilter((tables) => {
      const circularPermissions = detectCircularPermissionInheritance(tables)
      if (circularPermissions.length > 0) {
        return `Circular permission inheritance detected: ${circularPermissions.join(' -> ')} - inheritance cycle not allowed`
      }
      return true
    })
  ),
  Schema.check(
    Schema.makeFilter(
      // Composite keys name their columns and table as plain strings; each must
      // exist in the config (see `table-foreign-keys-validation.ts`).
      (tables) => validateCompositeForeignKeys(tables) ?? true
    )
  ),
  Schema.check(
    Schema.makeFilter((tables) => {
      // Validate that inherited tables exist
      const tableNames = new Set(tables.map((table) => table.name))
      const invalidInheritance = tables
        .filter((table) => table.permissions?.inherit !== undefined)
        .find((table) => !tableNames.has(table.permissions!.inherit!))

      if (invalidInheritance) {
        return `Table "${invalidInheritance.name}" inherits from table "${invalidInheritance.permissions!.inherit}" which does not exist`
      }
      return true
    })
  ),
  Schema.check(
    Schema.makeFilter((tables) => {
      // Create tablesByName map once for all field validations
      const tablesByName = new Map(tables.map((table) => [table.name, table]))

      // Validate relationship fields reference existing tables
      const invalidRelationship = tables
        .flatMap((table) =>
          table.fields
            .filter((field) => field.type === 'relationship')
            .map((relationshipField) => {
              const { relatedTable } = relationshipField as { relatedTable?: string }

              if (relatedTable && !tablesByName.has(relatedTable)) {
                return {
                  table: table.name,
                  field: relationshipField.name,
                  relatedTable,
                }
              }

              return undefined
            })
            .filter((error) => error !== undefined)
        )
        .at(0)

      if (invalidRelationship) {
        return `Relationship field "${invalidRelationship.table}.${invalidRelationship.field}": relatedTable "${invalidRelationship.relatedTable}" does not exist`
      }

      // Validate lookup fields reference existing relationship fields (either in same table or reverse relationship)
      const invalidLookup = tables
        .flatMap((table) =>
          table.fields
            .filter((field) => field.type === 'lookup')
            .map((lookupField) => {
              const { relationshipField, relatedField } = lookupField as {
                relationshipField: string
                relatedField: string
              }

              // Check if relationshipField exists in the same table (forward lookup)
              const fieldInSameTable = table.fields.find((f) => f.name === relationshipField)
              if (fieldInSameTable) {
                // Use shared validation helper for forward lookup
                return validateRelationshipFieldReference({
                  table,
                  fieldName: lookupField.name,
                  relationshipField,
                  relatedField,
                  tablesByName,
                })
              }

              // Check if relationshipField exists in other tables (reverse lookup)
              const reverseRelationship = [...tablesByName.values()]
                .flatMap((otherTable) =>
                  otherTable.fields
                    .filter(
                      (field) =>
                        field.type === 'relationship' &&
                        field.name === relationshipField &&
                        (field as { relatedTable?: string }).relatedTable === table.name
                    )
                    .map(() => ({ found: true, relatedTable: otherTable }))
                )
                .at(0)

              if (!reverseRelationship) {
                return {
                  table: table.name,
                  field: lookupField.name,
                  error: `relationshipField "${relationshipField}" not found`,
                }
              }

              // For reverse lookup, check if relatedField exists in the table that has the relationship
              if (reverseRelationship.relatedTable) {
                const relatedFieldExists = reverseRelationship.relatedTable.fields.some(
                  (f) => f.name === relatedField
                )
                if (!relatedFieldExists) {
                  return {
                    table: table.name,
                    field: lookupField.name,
                    error: `relatedField "${relatedField}" not found in related table "${reverseRelationship.relatedTable.name}"`,
                  }
                }
              }

              return undefined
            })
            .filter((error) => error !== undefined)
        )
        .at(0)

      if (invalidLookup) {
        return `Lookup field "${invalidLookup.table}.${invalidLookup.field}" ${invalidLookup.error}`
      }

      // Validate rollup fields reference existing relationship fields and related fields
      const invalidRollup = validateAllRollupFields(tables, tablesByName)

      if (invalidRollup) {
        return `Rollup field "${invalidRollup.table}.${invalidRollup.field}" ${invalidRollup.error}`
      }

      return true
    })
  ),
  // After the references resolve: two tables whose lookups read each other
  // cannot both be computed, and the database would refuse it at start-up.
  Schema.check(Schema.makeFilter((tables) => validateNoLookupCycle(tables))),
  Schema.check(
    Schema.makeFilter(
      (tables) => validateRowRuleChains(tables) ?? validateBusinessRuleChains(tables) ?? true
    )
  )
)

export type Tables = Schema.Schema.Type<typeof TablesSchema>

// Re-export Table and TableSchema for convenience
