/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from './app'
import { APP_SEMANTIC_CHECKS, runAppSemanticChecks } from './app-semantic-checks'

describe('APP_SEMANTIC_CHECKS', () => {
  test('runs in the order the refusal messages are reported, each id once', () => {
    const ids = APP_SEMANTIC_CHECKS.map((check) => check.id)
    expect(ids).toEqual([
      'computedFieldForeignKeys',
      'dataTableFieldReferences',
      'tableNameReferences',
      'dataSourceViewReferences',
      'dataSourcePollIntervals',
      'graphTablesSources',
      'recordSearchBoxes',
      'componentFieldReferences',
      'dataVisibilityGates',
      'pageAiActions',
      'pageEmailExports',
      'pagePrints',
      'componentPrintRows',
      'pageCalendarFeeds',
      'rowColorFields',
      'listBodyFields',
      'spreadsheetBindings',
      'calendarColorFields',
      'calendarAllDayFields',
      'drawerRelatedReferences',
      'cardSlotComponents',
      'componentSemantics',
      'aggregateSeries',
      'relativeDateFilters',
      'recordEventLoops',
      'approvalTimeouts',
      'approvalRecordLocks',
      'transferSteps',
      'sshCommandSteps',
      'stepPrograms',
      'computerNotifySteps',
      'computerPlaceTemplates',
      'delayLimits',
      'recordAggregates',
      'assetReferences',
      'documentOutputBuckets',
      'grantActions',
      'componentXorRules',
      'previewOptionPaths',
      'encryptedFields',
      'formAccessGates',
      'gatedFormPlacements',
      'formResults',
      'formQuizzes',
      'formQuizTokens',
      'formQuizReleases',
      'formMessageOverrides',
      'outsideTableSources',
      'outsideTableRoads',
      'readModels',
      'readModelBindings',
      'uniqueIndexNames',
      'engineRelationNames',
      'writeOnlyControlConditions',
      'templateCycles',
      'markupPlacements',
      'linkDestinationOrigins',
      'viewRelativeDates',
      'renamedEngineKeys',
      'administeringDefaultRole',
      'designColorReferences',
      'emptyBulkConfirms',
      'engineDateWriters',
      'organizationReferences',
      'organizationTables',
      'organizationAutomations',
      'organizationCode',
      'organizationBlocks',
      'organizationLanding',
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('runAppSemanticChecks', () => {
  test('refuses nothing on a clean config', () => {
    const raw = { name: 'app' }
    expect(runAppSemanticChecks(Schema.decodeSync(AppSchema)(raw), raw)).toEqual([])
  })

  test('reports a decoded-config rule through the registry', () => {
    const raw = {
      name: 'app',
      tables: [
        {
          id: 1,
          name: 'projects',
          fields: [
            {
              id: 1,
              name: 'tasks',
              type: 'relationship',
              relatedTable: 'tasks',
              relationType: 'one-to-many',
            },
            { id: 2, name: 'task_count', type: 'count', relationshipField: 'tasks' },
          ],
        },
        { id: 2, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
      ],
    }
    const [first] = runAppSemanticChecks(Schema.decodeSync(AppSchema)(raw), raw)
    expect(first).toContain("field 'task_count' cannot resolve the foreign key")
  })
})

const judge = (config: object): readonly string[] =>
  runAppSemanticChecks(Schema.decodeUnknownSync(AppSchema)(config), config)

describe('organisations', () => {
  const cloud = {
    name: 'cloud',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      allowSignUp: true,
      organizations: { creation: 'sign-up', table: 'customers', sharedTables: ['withdrawals'] },
    },
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [
          { id: 1, name: 'legal_name', type: 'single-line-text' },
          { id: 2, name: 'validated', type: 'checkbox' },
        ],
        permissions: {
          read: ['organization:member', 'admin'],
          update: ['organization:owner', 'admin'],
          fields: [{ field: 'validated', write: ['admin'] }],
        },
      },
      {
        id: 2,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'issued_on', type: 'date' },
        ],
        unique: [{ fields: ['number'], across: 'all-organizations' }],
        legalKeep: { years: 10, field: 'issued_on' },
        permissions: { read: ['organization:owner', 'admin'] },
      },
      {
        id: 3,
        name: 'withdrawals',
        fields: [{ id: 1, name: 'email', type: 'email' }],
        permissions: { read: ['admin'] },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'withdraw',
        title: 'Withdraw from a contract',
        submitTo: { table: 'withdrawals' },
        fields: [{ kind: 'table-field', column: 'email' }],
      },
    ],
    automations: [
      {
        name: 'remind-unpaid',
        organizations: 'all',
        trigger: { type: 'cron', expression: '0 6 * * *' },
        actions: [
          { name: 'unpaid', type: 'record', operator: 'list', props: { table: 'invoices' } },
          {
            name: 'mark',
            type: 'record',
            operator: 'create',
            props: {
              table: 'invoices',
              organization: '{{trigger.data.organization}}',
              data: { number: 'F-1' },
            },
          },
        ],
      },
    ],
  }

  test('an app serving organisations decodes with everything it declares', () => {
    expect(judge(cloud)).toEqual([])
    const decoded = Schema.decodeUnknownSync(AppSchema)(cloud)
    expect(decoded.auth?.organizations).toEqual(cloud.auth.organizations as never)
    expect(decoded.automations?.[0]?.organizations).toBe('all')
    expect(decoded.tables?.[1]?.legalKeep).toEqual({ years: 10, field: 'issued_on' })
    expect(decoded.tables?.[1]?.unique?.[0]?.across).toBe('all-organizations')
  })

  test('the same app without the block names each key that needs it', () => {
    const { organizations: _removed, ...auth } = cloud.auth
    const refusals = judge({ ...cloud, auth }).join('\n')
    for (const key of ['organization:owner', 'Remove across', 'organizations: all']) {
      expect(refusals).toContain(key)
    }
  })

  test('an app that never names organisations decodes with none of the keys', () => {
    const plain = {
      name: 'crm',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'contacts',
          fields: [{ id: 1, name: 'email', type: 'email' }],
          unique: [{ fields: ['email'] }],
          permissions: { read: 'all', create: ['member'] },
        },
      ],
      automations: [
        {
          name: 'nightly',
          trigger: { type: 'cron', expression: '0 6 * * *' },
          actions: [
            { name: 'all', type: 'record', operator: 'list', props: { table: 'contacts' } },
          ],
        },
      ],
    }
    expect(judge(plain)).toEqual([])
    const written = JSON.stringify(Schema.decodeUnknownSync(AppSchema)(plain))
    for (const key of ['organization', 'across', 'legalKeep']) expect(written).not.toContain(key)
  })
})
