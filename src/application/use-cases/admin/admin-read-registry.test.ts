/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMIN_READ_OPERATIONS,
  adminReadToolNames,
  enumerateAdminReadOperations,
  listAdminReadTools,
  resolveAdminReadOperation,
  servedAdminReads,
} from './admin-read-registry'

const AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }
const CRM = { name: 'crm', auth: AUTH }

const distinct = (values: ReadonlyArray<string>): boolean => new Set(values).size === values.length

/** The top-level keys of a struct schema; none for an absent one. */
const fieldsOf = (schema: unknown): ReadonlyArray<string> =>
  Object.keys(
    (schema as { readonly fields?: Record<string, unknown> } | undefined)?.fields ?? {}
  ).toSorted()

describe('admin read-operation registry', () => {
  test('compiles the four automation reads first under `{app}_admin_`, in offer order', () => {
    expect([...adminReadToolNames(CRM)].slice(0, 4)).toEqual([
      'crm_admin_automation_runs_list',
      'crm_admin_automation_run_read',
      'crm_admin_automations_overview',
      'crm_admin_automations_catalog',
    ])
  })

  test('no two entries share an id, a route or a tool', () => {
    const summaries = enumerateAdminReadOperations()
    expect(distinct(summaries.map((entry) => entry.id))).toBe(true)
    expect(distinct(summaries.map((entry) => `${entry.method} ${entry.path}`))).toBe(true)
    expect(distinct(summaries.map((entry) => entry.toolSuffix))).toBe(true)
  })

  test('every entry is an admin GET whose path params appear in its path', () => {
    ADMIN_READ_OPERATIONS.forEach((operation) => {
      expect(operation.method).toBe('get')
      expect(operation.path.startsWith('/api/admin/')).toBe(true)
      operation.pathParams.forEach((name) => expect(operation.path).toContain(`:${name}`))
      expect(operation.parameterNames).toEqual([...operation.pathParams, ...operation.queryParams])
    })
  })

  test('the query allow-list is exactly the published query parameters, and so for path params', () => {
    ADMIN_READ_OPERATIONS.forEach((operation) => {
      const published =
        operation.openapi.querySchema === undefined
          ? (operation.openapi.queryParameters ?? []).map((parameter) => String(parameter['name']))
          : fieldsOf(operation.openapi.querySchema)
      expect(published.toSorted(), operation.id).toEqual(operation.queryParams.toSorted())
      expect(fieldsOf(operation.openapi.paramsSchema), operation.id).toEqual(
        operation.pathParams.toSorted()
      )
    })
  })

  test('enumerates the registry as plain data a parity gate can diff', () => {
    expect(enumerateAdminReadOperations()).toContainEqual({
      id: 'automations.runs.read',
      method: 'get',
      path: '/api/admin/automations/runs/:runId',
      toolSuffix: 'automation_run_read',
      auditAction: 'automation.runs.detail.queried',
    })
    expect(
      enumerateAdminReadOperations().find((entry) => entry.id === 'automations.catalog')
        ?.auditAction
    ).toBeUndefined()
  })

  test('lists each tool with the description tools/list advertises', () => {
    expect(listAdminReadTools(CRM).map((tool) => tool.description)).toEqual(
      servedAdminReads(CRM).map((operation) => operation.tool.description)
    )
  })

  test('an entry of something an app does not declare is no read of that app', () => {
    const tool = 'crm_admin_customer_organizations_list'
    expect(adminReadToolNames(CRM).has(tool)).toBe(false)
    expect(resolveAdminReadOperation(CRM, tool)).toBeUndefined()
    expect(ADMIN_READ_OPERATIONS.length - servedAdminReads(CRM).length).toBe(2)

    const serving = { ...CRM, auth: { ...AUTH, organizations: {} } }
    expect(resolveAdminReadOperation(serving, tool)?.path).toBe('/api/admin/organizations')
    expect(servedAdminReads(serving)).toEqual(ADMIN_READ_OPERATIONS)
  })

  test('resolves an exact name and nothing that merely carries the infix', () => {
    expect(resolveAdminReadOperation(CRM, 'crm_admin_automation_run_read')?.id).toBe(
      'automations.runs.read'
    )
    expect(resolveAdminReadOperation(CRM, 'crm_admin_notes_list')).toBeUndefined()
    expect(resolveAdminReadOperation(CRM, 'other_admin_automation_run_read')).toBeUndefined()
  })
})
