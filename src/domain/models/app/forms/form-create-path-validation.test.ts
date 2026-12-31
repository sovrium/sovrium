/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import {
  collectFormCreatePathViolations,
  validateFormCreatePaths,
} from './form-create-path-validation'

const createAction = { type: 'crud', operation: 'create', table: 'tasks' }

describe('collectFormCreatePathViolations', () => {
  test('refuses a page form carrying a crud create action and names formRef', () => {
    const [message] = collectFormCreatePathViolations({
      pages: [{ name: 'tasks', components: [{ type: 'form', action: createAction }] }],
    })
    expect(message).toContain("pages[0] 'tasks'")
    expect(message).toContain('operation: create')
    expect(message).toContain('`forms[]`')
    expect(message).toContain('`formRef`')
  })

  test('reaches a form inside a dialog, a breakpoint, a layout and a shared template', () => {
    const nested = { type: 'form', action: createAction }
    const violations = collectFormCreatePathViolations({
      pages: [
        {
          name: 'home',
          components: [{ type: 'dialog', children: [nested] }],
          layout: { sidebar: { children: [nested] } },
        },
        {
          name: 'narrow',
          components: [{ type: 'container', responsive: { sm: { children: [nested] } } }],
        },
      ],
      components: [{ name: 'add-task', type: 'form', action: createAction }],
    })
    expect(violations).toHaveLength(4)
    expect(violations[3]).toContain("components[0] 'add-task'")
  })

  test('keeps the edit form, the endpoint form, the auth form and every other component', () => {
    expect(
      collectFormCreatePathViolations({
        pages: [
          {
            name: 'task',
            components: [
              {
                type: 'form',
                dataSource: { table: 'tasks', mode: 'single' },
                action: { type: 'crud', operation: 'update', table: 'tasks' },
              },
              { type: 'form', endpoint: { url: '/api/x' } },
              { type: 'form', action: { type: 'auth', method: 'login' } },
              // `create` stays legal on a component that is not a form
              { type: 'button', action: createAction },
              { type: 'event-calendar', calendarInteraction: { onDateClick: createAction } },
            ],
          },
        ],
      })
    ).toEqual([])
  })

  test('refuses inlinePrefill on a form declared in place, keeps it on a formRef embed', () => {
    const prefill = { prefill: { project_id: '$parent.id' } }
    const violations = collectFormCreatePathViolations({
      pages: [
        {
          name: 'project',
          components: [
            { type: 'form', formRef: 'new-task', inlinePrefill: prefill },
            {
              type: 'form',
              dataSource: { table: 'tasks', mode: 'single' },
              inlinePrefill: prefill,
            },
          ],
        },
      ],
    })
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('`inlinePrefill` applies only to a form placed with `formRef`')
  })

  test('validateFormCreatePaths returns the first refusal, or undefined', () => {
    expect(validateFormCreatePaths({})).toBeUndefined()
    expect(
      validateFormCreatePaths({
        pages: [{ name: 'a', components: [{ type: 'form', action: createAction }] }],
      })
    ).toContain('operation: create')
  })
})

const app = (component: Record<string, unknown>) => ({
  name: 'app',
  tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
  pages: [{ name: 'home', path: '/', components: [component] }],
})

describe('through AppSchema', () => {
  test('a page form with a crud create action does not decode', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      app({ type: 'form', dataSource: { table: 'tasks' }, action: createAction })
    )
    expect(Result.isFailure(result)).toBe(true)
    expect(String(Result.isFailure(result) ? result.failure : '')).toContain('formRef')
  })

  test('a page form editing a record still decodes', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      app({
        type: 'form',
        dataSource: { table: 'tasks', mode: 'single' },
        action: { type: 'crud', operation: 'update', table: 'tasks' },
      })
    )
    expect(Result.isSuccess(result)).toBe(true)
  })
})
