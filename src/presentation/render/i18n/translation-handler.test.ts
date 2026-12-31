/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  componentField,
  synthesizedComponent,
} from '@/presentation/render/resolve/component-rewrite'
import { resolveComponentTranslationTokens } from './translation-handler'
import type { Languages } from '@/domain/models/app/languages'

const languages = {
  default: 'en',
  supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
  translations: { en: { 'map.name': 'Access map', 'map.empty': 'Nothing to map' } },
} as unknown as Languages

const resolve = (component: object) =>
  resolveComponentTranslationTokens(synthesizedComponent(component), 'en-US', languages)

describe('resolveComponentTranslationTokens', () => {
  test('resolves a schema-level field no per-type lift copies', () => {
    // The whole point: `graph` and `matrix` read `label` / `emptyMessage`
    // straight off the component, so no entry in `TYPE_BUILDERS` can reach
    // them — the props such an entry writes are props their renderers never
    // look at.
    const result = resolve({
      type: 'graph',
      label: '$t:map.name',
      emptyMessage: '$t:map.empty',
    })
    expect(result).toMatchObject({ label: 'Access map', emptyMessage: 'Nothing to map' })
  })

  test('resolves tokens nested inside a schema-level structure', () => {
    const result = resolve({
      type: 'graph',
      columns: [{ kinds: ['person'], label: '$t:map.name' }],
    })
    expect((result as { columns: readonly { label: string }[] }).columns[0]?.label).toBe(
      'Access map'
    )
  })

  test('leaves `content` and `children` alone for the language switcher', () => {
    // NOT an optimisation. `buildTranslationProps` derives
    // `data-translation-key` / `data-translations` from the RAW token in these
    // two, and those attributes are what lets the client-side switcher
    // re-translate without a round trip. Resolving them here deletes the
    // attributes and the switch silently stops updating the text.
    const result = resolve({
      type: 'text',
      content: '$t:map.name',
      children: ['$t:map.empty'],
    })
    expect(componentField(result, 'content')).toBe('$t:map.name')
    expect(result.children).toEqual(['$t:map.empty'])
  })

  test('leaves `props` to the substitutor that has to run before design tokens', () => {
    const result = resolve({
      type: 'text',
      props: { 'aria-label': '$t:map.name' },
    })
    expect(result.props?.['aria-label']).toBe('$t:map.name')
  })

  test('leaves a resolver-attached read result alone', () => {
    // `graphView` holds what an endpoint returned — data, not vocabulary. A
    // token cannot reach it from a config file, and walking it would translate
    // a node label the server sent and re-walk a whole drawing per render.
    const graphView = { kind: 'empty', degraded: ['$t:map.name'] }
    const result = resolve({ type: 'graph', graphView })
    expect((result as unknown as { graphView: typeof graphView }).graphView).toEqual(graphView)
  })

  test('returns the component by identity when the app declares no dictionary', () => {
    const component = synthesizedComponent({ type: 'graph', label: '$t:map.name' })
    expect(resolveComponentTranslationTokens(component, 'en-US', undefined)).toBe(component)
  })

  test('falls back to the app default language when no page language is active', () => {
    const result = resolveComponentTranslationTokens(
      synthesizedComponent({ type: 'graph', label: '$t:map.name' }),
      undefined,
      languages
    )
    expect((result as unknown as { label: string }).label).toBe('Access map')
  })

  test('keeps every key in the order the author wrote it', () => {
    // The rendered attribute order follows the component's key order, so the
    // resolved copy must not move a resolved key behind the ones it skipped.
    const result = resolve({
      label: '$t:map.name',
      type: 'graph',
      props: { id: 'map' },
      emptyMessage: '$t:map.empty',
    })
    expect(Object.keys(result)).toEqual(['label', 'type', 'props', 'emptyMessage'])
  })

  test('leaves a non-token string untouched', () => {
    const result = resolve({
      type: 'graph',
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
    })
    expect(
      (result as unknown as { dataSource: { system: { endpoint: string } } }).dataSource.system
        .endpoint
    ).toBe('/api/admin/organisation/graph')
  })
})
