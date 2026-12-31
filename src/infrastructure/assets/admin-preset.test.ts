/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PLATFORM_SSO_PROVIDER_ID } from '@/domain/models/process-env/platform-sso'
import { prunePlatformSsoEntryPoints, resolveAdminPresetApp } from './admin-preset'
import { ADMIN_PRESET_LANGUAGES } from './embedded-admin-preset.generated'
import type { App } from '@/domain/models/app'

describe('embedded admin preset', () => {
  test('the committed preset decodes, and its languages constant is the decoded one', () => {
    // The server reads ADMIN_PRESET_LANGUAGES at start instead of decoding the
    // preset; this holds the constant to what the decode actually yields.
    const { translations: _translations, ...declared } = resolveAdminPresetApp().languages ?? {
      translations: undefined,
    }
    expect(ADMIN_PRESET_LANGUAGES).toEqual(declared as typeof ADMIN_PRESET_LANGUAGES)
  })
})

describe('platform sign-in prune', () => {
  const slots = (value: unknown): readonly unknown[] => {
    if (typeof value !== 'object' || value === null) return []
    const node = value as { props?: Record<string, unknown>; children?: unknown[] }
    return [node.props?.['data-slot'], ...(node.children ?? []).flatMap(slots)]
  }

  test('without Sovrium Cloud sign-in, the login card carries no button group and no separator', () => {
    expect(Object.keys(process.env).some((key) => key.startsWith('SOVRIUM_PLATFORM_SSO'))).toBe(
      false
    )
    const login = resolveAdminPresetApp().pages?.find((page) => page.path === '/login')
    const found = (login?.components ?? []).flatMap(slots)
    expect(found).not.toContain('field-separator')
    expect(JSON.stringify(login)).not.toContain('sovrium-cloud')
  })
})

const ssoButton = { type: 'button', action: { type: 'auth', provider: PLATFORM_SSO_PROVIDER_ID } }
const separator = { type: 'flex', props: { 'data-slot': 'field-separator' } }
const emailForm = { type: 'form', props: { id: 'admin-login-form' } }
const field = (children: readonly unknown[]) => ({
  type: 'flex',
  props: { 'data-slot': 'field' },
  children,
})
const pruned = (children: readonly unknown[]): readonly unknown[] => {
  const app = {
    name: 'x',
    pages: [{ name: 'p', path: '/p', components: [{ type: 'section', children }] }],
  }
  const out = prunePlatformSsoEntryPoints(app as unknown as App)
  return (out.pages?.[0]?.components?.[0] as { children: readonly unknown[] }).children
}

describe('platform sign-in prune — what it never drops', () => {
  test('the group the prune empties goes with its separator; the email form stays', () => {
    expect(pruned([field([ssoButton]), separator, emailForm])).toEqual([emailForm])
  })

  test('a field group authored empty, and the separator after it, are left alone', () => {
    expect(pruned([field([]), separator, emailForm])).toEqual([field([]), separator, emailForm])
  })

  test('a group the prune leaves a child in keeps that child and its separator', () => {
    const other = { type: 'button', props: { 'data-testid': 'other' } }
    expect(pruned([field([ssoButton, other]), separator, emailForm])).toEqual([
      field([other]),
      separator,
      emailForm,
    ])
  })
})
