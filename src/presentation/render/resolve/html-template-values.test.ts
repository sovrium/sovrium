/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ACTION_URL } from '@/domain/kernel/url/action-address-pin'
import { isOwnApiReadAddress } from '@/domain/kernel/url/own-api-read-address'
import { substituteTemplatesDeep, type ValueEncoder } from './html-template-values'
import { resolvePageQueryProps } from './query-props-resolver'
import { resolvePageRouteParams, substituteRouteParams } from './route-param-props-resolver'
import type { Page } from '@/domain/models/app/pages'

const HOSTILE = '<img src=x onerror=alert(1)>'
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt;'

const asPage = (value: unknown): Page => value as Page

/** A fill that writes one fixed value in place of `$v`. */
const fillWith =
  (value: string) =>
  (str: string, encode: ValueEncoder | undefined): string =>
    str.replaceAll('$v', () => (encode === undefined ? value : encode(value)))

describe('substituteTemplatesDeep', () => {
  test('escapes a value written into an HTML template, keeping the author markup', () => {
    const out = substituteTemplatesDeep(
      { type: 'container', content: '<h1>Tag $v</h1>' },
      fillWith(HOSTILE)
    )
    expect(out).toEqual({ type: 'container', content: `<h1>Tag ${ESCAPED}</h1>` })
  })

  test('writes a value into a text template verbatim', () => {
    const out = substituteTemplatesDeep({ type: 'text', content: 'Tag $v' }, fillWith('a < b'))
    expect(out).toEqual({ type: 'text', content: 'Tag a < b' })
  })

  test('pins a text template to text when the value would make it read as markup', () => {
    const out = substituteTemplatesDeep(
      { type: 'container', props: { id: 'x' }, content: '$v' },
      fillWith(HOSTILE)
    )
    expect(out).toEqual({
      type: 'container',
      props: { id: 'x', 'data-content-plain-text': true },
      content: HOSTILE,
    })
  })

  test('fills content an earlier pass pinned to text verbatim, never as entities', () => {
    const out = substituteTemplatesDeep(
      {
        type: 'container',
        props: { 'data-content-plain-text': true },
        content: '<unassigned> at $v',
      },
      fillWith('a & b')
    )
    expect(out).toMatchObject({ content: '<unassigned> at a & b' })
  })

  test('decides per string, at any depth', () => {
    const out = substituteTemplatesDeep(
      [{ type: 'tabs', children: [{ type: 'container', content: '<h2>$v</h2>' }, 'plain $v'] }],
      fillWith('<b>')
    )
    expect(out).toEqual([
      {
        type: 'tabs',
        children: [{ type: 'container', content: '<h2>&lt;b&gt;</h2>' }, 'plain <b>'],
      },
    ])
  })
})

describe('substituteTemplatesDeep with a template other than the string', () => {
  // A `$t:` key filled from its translation: the translation decides.
  const dictionary: Readonly<Record<string, string>> = {
    '$t:html': '<p>Sent by $v</p>',
    '$t:text': '$v sent this',
  }
  const templateOf = (str: string) => dictionary[str] ?? str
  const fillTranslated = (str: string, encode: ValueEncoder | undefined) =>
    fillWith(HOSTILE)(templateOf(str), encode)

  test('escapes the values of a key whose translation is markup, and keeps the markup', () => {
    const out = substituteTemplatesDeep(
      { type: 'container', content: '$t:html' },
      fillTranslated,
      templateOf
    )
    expect(out).toEqual({ type: 'container', content: `<p>Sent by ${ESCAPED}</p>` })
  })

  test('fills the values of a key whose translation is text verbatim, and pins it', () => {
    const out = substituteTemplatesDeep(
      { type: 'text', content: '$t:text' },
      fillTranslated,
      templateOf
    )
    expect(out).toEqual({
      type: 'text',
      props: { 'data-content-plain-text': true },
      content: `${HOSTILE} sent this`,
    })
  })
})

describe('the $param and $query passes', () => {
  test('a route segment is escaped inside HTML content', () => {
    const page = resolvePageRouteParams(
      asPage({
        name: 'tag',
        path: '/tags/:slug',
        components: [{ type: 'container', content: '<h1>Posts tagged $param.slug</h1>' }],
      }),
      { slug: HOSTILE }
    )
    expect(page.components?.[0]).toMatchObject({ content: `<h1>Posts tagged ${ESCAPED}</h1>` })
  })

  test('the head substitution keeps text semantics: no encoder, no entities', () => {
    expect(substituteRouteParams('Posts tagged $param.slug', { slug: HOSTILE })).toBe(
      `Posts tagged ${HOSTILE}`
    )
  })

  test('a query value is escaped inside HTML content', () => {
    const page = resolvePageQueryProps(
      asPage({
        name: 'tickets',
        path: '/tickets',
        query: { status: { default: 'open', enum: ['open', '<unassigned>'] } },
        components: [{ type: 'container', content: '<p>Showing $query.status</p>' }],
      }),
      { status: '<unassigned>' }
    )
    expect(page.components?.[0]).toMatchObject({ content: '<p>Showing &lt;unassigned&gt;</p>' })
  })
})

/** The endpoint of the page's first component's system source. */
const boundEndpoint = (page: Page): string =>
  (page.components?.[0] as { dataSource: { system: { endpoint: string } } }).dataSource.system
    .endpoint

describe('a value filled into an endpoint is one value', () => {
  test('an endpoint takes each value as one encoded segment; text keeps the value as written', () => {
    const out = substituteTemplatesDeep(
      {
        type: 'list',
        content: 'Group $v',
        dataSource: { system: { endpoint: '/api/tables/$v/records?name=$v' } },
      },
      fillWith('a b&c')
    )
    expect(out).toEqual({
      type: 'list',
      content: 'Group a b&c',
      dataSource: { system: { endpoint: '/api/tables/a%20b%26c/records?name=a%20b%26c' } },
    })
  })

  test('a value carrying a slash or a ? is refused in the path and encoded in the query', () => {
    const refused = substituteTemplatesDeep(
      { dataSource: { system: { endpoint: '/api/tables/$v/records' } } },
      fillWith('a/b?c')
    ) as { dataSource: { system: { endpoint: string } } }
    expect(isOwnApiReadAddress(refused.dataSource.system.endpoint)).toBe(false)
    const encoded = substituteTemplatesDeep(
      { dataSource: { system: { endpoint: '/api/tables/t/records?name=$v' } } },
      fillWith('a/b?c')
    ) as { dataSource: { system: { endpoint: string } } }
    expect(encoded.dataSource.system.endpoint).toBe('/api/tables/t/records?name=a%2Fb%3Fc')
  })

  test('a route segment never adds a path segment or a query parameter to an endpoint', () => {
    ;['x&y=1', 'enduser@example.com', 'v1.2', 'my group'].forEach((value) => {
      const page = resolvePageRouteParams(
        asPage({
          name: 'items',
          path: '/items/:group',
          components: [
            {
              type: 'list',
              dataSource: { system: { endpoint: '/api/tables/$param.group/records' } },
            },
          ],
        }),
        { group: value }
      )
      expect(boundEndpoint(page)).toBe(`/api/tables/${encodeURIComponent(value)}/records`)
    })
  })

  test('a route segment that cannot be one segment leaves the endpoint refused', () => {
    const page = resolvePageRouteParams(
      asPage({
        name: 'items',
        path: '/items/:group',
        components: [
          {
            type: 'list',
            dataSource: { system: { endpoint: '/api/tables/$param.group/records' } },
          },
        ],
      }),
      { group: '..' }
    )
    expect(isOwnApiReadAddress(boundEndpoint(page))).toBe(false)
    ;['a/../../admin', 'x?y=1', 'x#y'].forEach((group) => {
      const filled = resolvePageRouteParams(
        asPage({
          name: 'items',
          path: '/items/:group',
          components: [
            {
              type: 'list',
              dataSource: { system: { endpoint: '/api/tables/$param.group/records' } },
            },
          ],
        }),
        { group }
      )
      expect(isOwnApiReadAddress(boundEndpoint(filled))).toBe(false)
    })
  })

  test('a declared query value is one query value in an endpoint', () => {
    const page = resolvePageQueryProps(
      asPage({
        name: 'tickets',
        path: '/tickets',
        query: { status: { default: 'open', enum: ['open', 'a&b=c'] } },
        components: [
          {
            type: 'list',
            dataSource: { system: { endpoint: '/api/tickets?status=$query.status' } },
          },
        ],
      }),
      { status: 'a&b=c' }
    )
    expect(boundEndpoint(page)).toBe('/api/tickets?status=a%26b%3Dc')
  })
})

const deleteButton = (url: string) => ({
  type: 'button',
  action: {
    type: 'fetch',
    method: 'DELETE',
    url,
    onSuccess: { type: 'toast', message: 'Removed from $param.table', actionUrl: url },
  },
})
const actionOf = (page: Page) =>
  (
    page.components?.[0] as unknown as {
      action: { url: string; onSuccess: { message: string; actionUrl: string } }
    }
  ).action

const exportPage = (url: string, status: string) =>
  resolvePageQueryProps(
    asPage({
      name: 'export',
      path: '/export',
      query: {
        status: { default: 'open', enum: ['open', 'a&b=c', 'https://elsewhere.example'] },
      },
      components: [{ type: 'button', action: { type: 'fetch', mode: 'download', url } }],
    }),
    { status }
  )
const urlOf = (resolved: Page) =>
  (resolved.components?.[0] as unknown as { action: { url: string } }).action.url

describe('a value filled into the address an action requests is one value', () => {
  test('a route segment is one segment of a fetch url and of a toast action url', () => {
    ;['docs', 'v1.2', 'my table', 'ada@example.com'].forEach((table) => {
      const action = actionOf(
        resolvePageRouteParams(
          asPage({
            name: 'records',
            path: '/records/:table',
            components: [deleteButton('/api/tables/$param.table/records/$record.id')],
          }),
          { table }
        )
      )
      const expected = `/api/tables/${encodeURIComponent(table)}/records/$record.id`
      expect(action.url).toBe(expected)
      expect(action.onSuccess.actionUrl).toBe(expected)
      expect(action.onSuccess.message).toBe(`Removed from ${table}`)
    })
  })

  test('a route segment that cannot be one segment leaves nothing to request', () => {
    ;['a/b', '..', 'docs/records/1?x=', 'a\\b', 'a#b'].forEach((table) => {
      const action = actionOf(
        resolvePageRouteParams(
          asPage({
            name: 'records',
            path: '/records/:table',
            components: [deleteButton('/api/tables/$param.table/records/$record.id')],
          }),
          { table }
        )
      )
      expect(action.url).toBe(REFUSED_ACTION_URL)
      expect(action.onSuccess.actionUrl).toBe(REFUSED_ACTION_URL)
    })
  })

  test('a declared query value is one query value, and never a site', () => {
    expect(urlOf(exportPage('/api/export?status=$query.status', 'a&b=c'))).toBe(
      '/api/export?status=a%26b%3Dc'
    )
    expect(urlOf(exportPage('$query.status/api/export', 'https://elsewhere.example'))).toBe(
      REFUSED_ACTION_URL
    )
  })

  test('a navigation, and a url that is no action, keep the value as written', () => {
    const out = substituteTemplatesDeep(
      {
        type: 'button',
        action: { type: 'fetch', mode: 'navigate', url: '/files/$v' },
        props: { url: '/files/$v' },
      },
      fillWith('a/b')
    )
    expect(out).toEqual({
      type: 'button',
      action: { type: 'fetch', mode: 'navigate', url: '/files/a/b' },
      props: { url: '/files/a/b' },
    })
  })

  test('a value the server owns is written into the address as it is', () => {
    const out = substituteTemplatesDeep(
      { type: 'fetch', url: '$v/api/hooks/sync' },
      fillWith('https://app.example'),
      undefined,
      { endpoints: 'as-written' }
    )
    expect(out).toEqual({ type: 'fetch', url: 'https://app.example/api/hooks/sync' })
  })
})

/** A bucket page whose every request address names the route's bucket. */
const bucketPage = (bucket: string) =>
  resolvePageRouteParams(
    asPage({
      name: 'bucket',
      path: '/buckets/:bucket',
      components: [
        { type: 'file-upload', uploadAction: '/api/admin/buckets/$param.bucket/files' },
        {
          type: 'form',
          endpoint: { url: '/api/admin/buckets/$param.bucket/rename', method: 'POST' },
        },
        {
          type: 'file-upload',
          props: { uploadAction: '/api/admin/buckets/$param.bucket/files' },
        },
        { type: 'toast', props: { actionUrl: '/api/admin/buckets/$param.bucket/restore' } },
      ],
    }),
    { bucket }
  ).components as unknown as readonly [
    { uploadAction: string },
    { endpoint: { url: string } },
    { props: { uploadAction: string } },
    { props: { actionUrl: string } },
  ]

describe('every shape that carries a request address takes a route segment as one value', () => {
  test('a segment that is one value is written into each of them', () => {
    const [upload, form, propUpload, toast] = bucketPage('my files')
    expect(upload.uploadAction).toBe('/api/admin/buckets/my%20files/files')
    expect(form.endpoint.url).toBe('/api/admin/buckets/my%20files/rename')
    expect(propUpload.props.uploadAction).toBe('/api/admin/buckets/my%20files/files')
    expect(toast.props.actionUrl).toBe('/api/admin/buckets/my%20files/restore')
  })

  test.each(['a/b', '..', 'a?x=1', 'a#b', 'a\\b'])('%p leaves nothing to request', (bucket) => {
    const [upload, form, propUpload, toast] = bucketPage(bucket)
    expect(upload.uploadAction).toBe(REFUSED_ACTION_URL)
    expect(form.endpoint.url).toBe(REFUSED_ACTION_URL)
    expect(propUpload.props.uploadAction).toBe(REFUSED_ACTION_URL)
    expect(toast.props.actionUrl).toBe(REFUSED_ACTION_URL)
  })
})
