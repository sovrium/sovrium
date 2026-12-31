/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentTemplateClassesSchema } from './classes'
import { ComponentTemplateSchema } from './component'

describe('ComponentTemplateClassesSchema', () => {
  test('decodes part and state classes for a template', () => {
    const decoded = Schema.decodeSync(ComponentTemplateClassesSchema)({
      parts: { link: 'h-8 px-2.5' },
      states: { current: { link: 'bg-primary-subtle' } },
    })
    expect(decoded.states?.current?.['link']).toBe('bg-primary-subtle')
  })

  test('a component template accepts classes beside its props', () => {
    const decoded = Schema.decodeSync(ComponentTemplateSchema)({
      name: 'workspace-nav',
      type: 'sidebar',
      classes: { parts: { link: 'h-8 rounded-md' } },
      groups: [{ label: 'Workspace', items: [{ label: 'Pipeline', href: '/' }] }],
    }) as { classes?: { parts?: Record<string, string> } }
    expect(decoded.classes?.parts?.['link']).toBe('h-8 rounded-md')
  })
})
