/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { collectExcessPropertyFindings } from '@/domain/models/app/app-excess-property-report'
import { migrationHintForRemovedFormKey, REMOVED_FORM_KEYS } from './removed-keys'
import type { SchemaIssue } from 'effect'

/** The `forms[]` key each removed key's message must name. */
const DESTINATION: Readonly<Record<string, RegExp>> = {
  wizard: /`layout: multi-step` and `steps\[\]`/,
  fieldGroups: /`forms\[\]\.fieldGroups`/,
  visibleWhen: /`forms\[\]\.fields\[\]\.visibleWhen`/,
  requiredWhen: /`forms\[\]\.fields\[\]\.requiredWhen`/,
  disabledWhen: /`forms\[\]\.fields\[\]\.visibleWhen`/,
  accept: /`forms\[\]\.fields\[\]\.accept`/,
  dropZone: /`forms\[\]\.fields\[\]\.dropZone`/,
  maxFiles: /`forms\[\]\.fields\[\]\.maxFiles`/,
}

const decodeWithComponent = (component: Record<string, unknown>) =>
  Schema.decodeUnknownResult(AppSchema as never)(
    {
      name: 'app',
      tables: [
        { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
      ],
      pages: [{ name: 'home', path: '/', components: [component] }],
    },
    { onExcessProperty: 'error' }
  )

const migrationsOf = (component: Record<string, unknown>): readonly (string | undefined)[] => {
  const result = Schema.decodeUnknownResult(AppSchema as never)(
    {
      name: 'app',
      tables: [
        { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
      ],
      pages: [{ name: 'home', path: '/', components: [component] }],
    },
    { onExcessProperty: 'error', reportInput: true }
  )
  if (Result.isSuccess(result)) return []
  const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
  return collectExcessPropertyFindings(issue).map((finding) => finding.migration)
}

describe('migrationHintForRemovedFormKey', () => {
  test.each([...REMOVED_FORM_KEYS.form])(
    'a removed `%s` on a form names its forms[] home and formRef',
    (key) => {
      const hint = migrationHintForRemovedFormKey('pages[0].components[0]', 'form', key)
      expect(hint).toContain(`\`${key}\``)
      expect(hint ?? '').toMatch(DESTINATION[key] ?? /forms\[\]/)
      expect(hint).toContain('`formRef`')
    }
  )

  test.each([...REMOVED_FORM_KEYS.field])(
    'a removed `fields[].%s` names its forms[] home and formRef',
    (key) => {
      const hint = migrationHintForRemovedFormKey(
        'pages[0].components[0].fields[1]',
        undefined,
        key
      )
      expect(hint).toContain(`\`${key}\``)
      expect(hint ?? '').toMatch(DESTINATION[key] ?? /forms\[\]/)
      expect(hint).toContain('`formRef`')
    }
  )

  test('reaches a form nested in a container', () => {
    expect(
      migrationHintForRemovedFormKey(
        'pages[0].components[0].children[2].fields[0]',
        undefined,
        'maxFiles'
      )
    ).toBeDefined()
  })

  test('says nothing about the same key on a top-level forms[] field, where it is valid', () => {
    expect(
      migrationHintForRemovedFormKey('forms[0].fields[1]', undefined, 'visibleWhen')
    ).toBeUndefined()
  })

  test('says nothing about the same key on another component type', () => {
    expect(
      migrationHintForRemovedFormKey('pages[0].components[0]', 'table', 'fieldGroups')
    ).toBeUndefined()
  })

  test('says nothing about a key that was never removed', () => {
    expect(
      migrationHintForRemovedFormKey('pages[0].components[0]', 'form', 'layut')
    ).toBeUndefined()
    expect(
      migrationHintForRemovedFormKey('pages[0].components[0].fields[0]', undefined, 'lable')
    ).toBeUndefined()
  })

  test('the removed keys are really gone from the schema, and the report carries the message', () => {
    // A key both listed here and still accepted would advertise a migration
    // nobody needs to make; a refused key whose report lacks the message would
    // leave the author with a bare "unknown property".
    const base = { type: 'form', dataSource: { table: 'tasks', mode: 'single' } }
    expect(Result.isSuccess(decodeWithComponent(base))).toBe(true)
    for (const key of REMOVED_FORM_KEYS.form) {
      const migrations = migrationsOf({ ...base, [key]: { steps: [] } })
      expect(migrations.some((m) => m?.includes(`\`${key}\``))).toBe(true)
    }
    for (const key of REMOVED_FORM_KEYS.field) {
      const migrations = migrationsOf({ ...base, fields: [{ field: 'title', [key]: true }] })
      expect(migrations.some((m) => m?.includes(`\`${key}\``))).toBe(true)
    }
  })
})
