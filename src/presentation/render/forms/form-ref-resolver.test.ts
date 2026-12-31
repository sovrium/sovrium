/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandFormRefs } from './form-ref-resolver'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const app = { name: 'plain-text', forms: [] } as unknown as App

describe('expandFormRefs', () => {
  test('passes a plain-text child through untouched', () => {
    const components = [
      { type: 'paragraph', children: ['Hello ', { type: 'strong', content: 'world' }, 42] },
    ] as unknown as Page['components']
    const expanded = expandFormRefs(components, app) as unknown as readonly {
      readonly children: readonly unknown[]
    }[]
    expect(expanded[0]?.children).toEqual(['Hello ', { type: 'strong', content: 'world' }, 42])
  })

  test('passes plain text inside a responsive override through untouched', () => {
    const components = [
      { type: 'section', responsive: { md: { children: ['Wide text'] } } },
    ] as unknown as Page['components']
    const expanded = expandFormRefs(components, app) as unknown as readonly {
      readonly responsive: { readonly md: { readonly children: readonly unknown[] } }
    }[]
    expect(expanded[0]?.responsive.md.children).toEqual(['Wide text'])
  })
})
