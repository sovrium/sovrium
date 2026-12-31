/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import { resolvePageAppVars } from './app-vars-resolver'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const app = { name: 'acme' } as App

/** The endpoint and the text of a single list after the `$app` pass. */
const resolvedFor = (endpoint: string, path: string) => {
  const page = {
    name: 'home',
    path: '/',
    components: [{ type: 'list', content: 'At $app.path', dataSource: { system: { endpoint } } }],
  } as unknown as Page
  const resolved = resolvePageAppVars(page, app, 'https://acme.example', {
    basePath: '/_admin',
    path,
  })
  const [node] = resolved.components as unknown as {
    readonly content: string
    readonly dataSource: { readonly system: { readonly endpoint: string } }
  }[]
  return { endpoint: node!.dataSource.system.endpoint, content: node!.content }
}

describe('the $app pass in an endpoint', () => {
  test('the base path and the origin are written as the address prefix they are', () => {
    expect(resolvedFor('$app.basePath/api/admin/roles', '/x').endpoint).toBe(
      '/_admin/api/admin/roles'
    )
    expect(resolvedFor('$app.origin/api/admin/roles', '/x').endpoint).toBe(
      'https://acme.example/api/admin/roles'
    )
  })

  test('the address the visitor typed is one query value in an endpoint', () => {
    expect(resolvedFor('/api/search?q=$app.path', '/a b&c=1').endpoint).toBe(
      '/api/search?q=%2Fa%20b%26c%3D1'
    )
  })

  test('the address the visitor typed is never path structure in an endpoint', () => {
    expect(resolvedFor('/api/pages$app.path', '/admin').endpoint).toBe(REFUSED_ENDPOINT)
  })

  test('outside an endpoint the address the visitor typed is text, as before', () => {
    expect(resolvedFor('/api/admin/roles', '/a/b').content).toBe('At /a/b')
  })
})
