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
import {
  migrationHintForRemovedOnSuccessKey,
  REMOVED_ON_SUCCESS_KEYS,
} from './action-success-removed-keys'
import type { SchemaIssue } from 'effect'

/** The sentence, exactly as an author reads it. */
const REFETCH =
  '`onSuccess.refetch` has been removed: every write now refreshes every element of the page that reads what it changed, and an element fed by a `system` endpoint is read again after any write of the page. Delete the `refetch` line; to read the whole page again, use `reload: true`.'

describe('migrationHintForRemovedOnSuccessKey', () => {
  test('refetch is refused under every onSuccess that offered it', () => {
    expect(REMOVED_ON_SUCCESS_KEYS).toEqual(['refetch'])
    for (const path of [
      'pages[0].components[1].action.onSuccess',
      'pages[0].components[2].endpoint.onSuccess',
      'pages[0].components[3].onSuccess',
      'pages[0].components[0].children[1].action.onSuccess',
    ]) {
      expect(migrationHintForRemovedOnSuccessKey(path, 'refetch')).toBe(REFETCH)
    }
  })

  test('says nothing of the key outside an onSuccess, or of another key', () => {
    expect(
      migrationHintForRemovedOnSuccessKey('pages[0].components[1].action.onError', 'refetch')
    ).toBeUndefined()
    expect(
      migrationHintForRemovedOnSuccessKey('pages[0].components[1].action.onSuccess', 'toast')
    ).toBeUndefined()
  })
})

describe('through the excess-property reporter', () => {
  test('an empty refetch list is refused by the removal, before any rule on its shape', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      {
        name: 'app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Add',
                action: {
                  type: 'fetch',
                  url: '/api/x',
                  onSuccess: { type: 'toast', message: 'Added', refetch: [] },
                },
              },
            ],
          },
        ],
      },
      { onExcessProperty: 'error', reportInput: true }
    )
    if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
    const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
    const finding = collectExcessPropertyFindings(issue)[0]
    expect(finding?.key).toBe('refetch')
    expect(finding?.migration).toBe(REFETCH)
  })
})
