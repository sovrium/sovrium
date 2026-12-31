/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeRolesOf, projectCodeRoles } from './design-system-code-roles-service'
import type { DesignSystemDocument } from '@/domain/models/api/admin/design-system'
import type { Design } from '@/domain/models/app/design'

const designOf = (tokens: Record<string, string> | undefined) =>
  ({ code: tokens === undefined ? {} : { tokens } }) as unknown as Design

const documentOf = (code: unknown) => ({ code }) as unknown as DesignSystemDocument

describe('projectCodeRoles', () => {
  test('is absent with no design, no code key or no coloured role', () => {
    expect(projectCodeRoles(undefined)).toBeUndefined()
    expect(projectCodeRoles({} as Design)).toBeUndefined()
    expect(projectCodeRoles(designOf(undefined))).toBeUndefined()
    expect(projectCodeRoles(designOf({}))).toBeUndefined()
  })

  test('aliases each coloured role to its colour token, in role order', () => {
    const code = projectCodeRoles(designOf({ tag: 'iris', comment: 'lichen' }))
    expect(code).toEqual({
      comment: { $type: 'color', $value: '{color.lichen}' },
      tag: { $type: 'color', $value: '{color.iris}' },
    })
    expect(Object.keys(code ?? {})).toEqual(['comment', 'tag'])
  })

  test('names the token the colour group publishes it under', () => {
    expect(projectCodeRoles(designOf({ keyword: 'error' }))?.keyword?.$value).toBe(
      '{color.destructive}'
    )
  })
})

describe('codeRolesOf', () => {
  test('reads each aliased role back with its token', () => {
    const document = documentOf({
      keyword: { $type: 'color', $value: '{color.clay}' },
      comment: { $type: 'color', $value: '{color.lichen}' },
    })
    expect(codeRolesOf(document)).toEqual([
      { role: 'comment', token: 'lichen' },
      { role: 'keyword', token: 'clay' },
    ])
  })

  test('is empty without a code group, and skips a value that is not an alias', () => {
    expect(codeRolesOf(documentOf(undefined))).toEqual([])
    expect(codeRolesOf(documentOf({ keyword: { $type: 'color', $value: '#9a3b1f' } }))).toEqual([])
  })
})
