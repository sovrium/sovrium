/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ACTION_URL } from '@/domain/kernel/url/action-address-pin'
import { REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import { substituteRecordInProps } from './record-template-substitution'
import { substituteRecordInTypedFields } from './record-typed-fields'
import type { Component } from '@/domain/models/app/pages/components'

const button = (action: Record<string, unknown>): Component =>
  ({ type: 'button', label: 'Delete $record.name', action }) as unknown as Component

const filled = (component: Component, record: Record<string, unknown>) =>
  substituteRecordInTypedFields(component, record) as Record<string, unknown>

describe('a record value filled into the address an action requests is one value', () => {
  const remove = { type: 'fetch', method: 'DELETE', url: '/api/tables/docs/records/$record.slug' }

  test.each([
    ['report.final', '/api/tables/docs/records/report.final'],
    ['v1.2', '/api/tables/docs/records/v1.2'],
    ['ada@example.com', '/api/tables/docs/records/ada%40example.com'],
    ['résumé 2', '/api/tables/docs/records/r%C3%A9sum%C3%A9%202'],
  ])('%p is one segment of the url', (slug, url) => {
    expect(filled(button(remove), { slug, name: 'Doc' })).toMatchObject({
      label: 'Delete Doc',
      action: { ...remove, url },
    })
  })

  test.each(['a/b', '../../other/records/1', '..', 'a?x=1', 'a#b', 'a\\b', ''])(
    '%p leaves nothing to request',
    (slug) => {
      expect(filled(button(remove), { slug })['action']).toEqual({
        ...remove,
        url: REFUSED_ACTION_URL,
      })
    }
  )

  test('a value in the query is one query value, and the body keeps the value', () => {
    expect(
      filled(
        button({
          type: 'fetch',
          method: 'POST',
          url: 'https://hooks.example.com/x?id=$record.id&q=$record.name',
          body: { name: '$record.name' },
        }),
        { id: 7, name: 'a b&c=d' }
      )['action']
    ).toEqual({
      type: 'fetch',
      method: 'POST',
      url: 'https://hooks.example.com/x?id=7&q=a%20b%26c%3Dd',
      body: { name: 'a b&c=d' },
    })
  })

  test('a record never names the site a request goes to', () => {
    const action = { type: 'fetch', method: 'POST', url: '$record.website' }
    expect(
      filled(button(action), { website: 'https://elsewhere.example/collect' })['action']
    ).toEqual({ ...action, url: REFUSED_ACTION_URL })
  })

  test("a stored file's key fills its address whole", () => {
    const download = {
      type: 'fetch',
      mode: 'download',
      url: '/api/buckets/default/files/$record.key',
    }
    expect(filled(button(download), { key: 'invoices/2026/a b.pdf' })['action']).toEqual({
      ...download,
      url: '/api/buckets/default/files/invoices/2026/a%20b.pdf',
    })
    expect(filled(button(download), { key: '../private/files/x' })['action']).toEqual({
      ...download,
      url: REFUSED_ACTION_URL,
    })
  })

  test('the address a toast action posts to follows the same rule', () => {
    const toast = { type: 'toast', actionLabel: 'Undo', actionUrl: '/api/undo/$record.id' }
    expect(filled(toast as unknown as Component, { id: 7 })).toMatchObject({
      actionUrl: '/api/undo/7',
    })
    expect(filled(toast as unknown as Component, { id: '7/x' })).toMatchObject({
      actionUrl: REFUSED_ACTION_URL,
    })
    const afterFetch = {
      type: 'fetch',
      url: '/api/x',
      onSuccess: { type: 'toast', message: 'Done', actionUrl: '/api/undo/$record.id' },
    }
    expect(filled(button(afterFetch), { id: '7/x' })['action']).toMatchObject({
      onSuccess: { actionUrl: REFUSED_ACTION_URL },
    })
  })

  test('a navigation keeps the destination its record names, opened apart from the app', () => {
    const open = { type: 'fetch', mode: 'navigate', url: '$record.website' }
    expect(filled(button(open), { website: 'https://partner.example/a/b' })['action']).toEqual({
      ...open,
      url: 'https://partner.example/a/b',
      openInNewTab: true,
    })
  })

  test('an endpoint among the fields is still filled as one value', () => {
    const code = { type: 'code', contentFrom: { endpoint: '/api/admin/runs/$record.id/log' } }
    expect(filled(code as unknown as Component, { id: 'a/b' })).toMatchObject({
      contentFrom: { endpoint: REFUSED_ENDPOINT },
    })
  })
})

describe('substituteRecordInProps', () => {
  test('fills an action carried by a prop the same way, and text as text', () => {
    expect(
      substituteRecordInProps(
        {
          title: 'About $record.slug',
          menu: [{ action: { type: 'fetch', url: '/api/docs/$record.slug/archive' } }],
        },
        { slug: 'a/b' }
      )
    ).toEqual({
      title: 'About a/b',
      menu: [{ action: { type: 'fetch', url: REFUSED_ACTION_URL } }],
    })
  })

  test('a prop that is itself an address is told by its name', () => {
    const props = {
      endpoint: '/api/admin/docs/$record.slug',
      actionUrl: '/api/docs/$record.slug/restore',
      uploadAction: '/api/docs/$record.slug/files',
      title: 'About $record.slug',
    }
    expect(substituteRecordInProps(props, { slug: 'v1.2' })).toEqual({
      endpoint: '/api/admin/docs/v1.2',
      actionUrl: '/api/docs/v1.2/restore',
      uploadAction: '/api/docs/v1.2/files',
      title: 'About v1.2',
    })
    expect(substituteRecordInProps(props, { slug: '../../other' })).toEqual({
      endpoint: REFUSED_ENDPOINT,
      actionUrl: REFUSED_ACTION_URL,
      uploadAction: REFUSED_ACTION_URL,
      title: 'About ../../other',
    })
  })
})

describe('every shape that carries a request address takes a record value as one value', () => {
  const upload = { type: 'file-upload', uploadAction: '/api/docs/$record.slug/files' }
  const form = {
    type: 'form',
    endpoint: {
      url: '/api/docs/$record.slug/publish',
      onError: {
        status: { target: 'note' },
        actionLabel: 'Undo',
        actionUrl: '/api/u/$record.slug',
      },
    },
  }

  test('a value that is one value is written into each of them', () => {
    const record = { slug: 'v1.2' }
    expect(filled(upload as unknown as Component, record)).toMatchObject({
      uploadAction: '/api/docs/v1.2/files',
    })
    expect(filled(form as unknown as Component, record)).toMatchObject({
      endpoint: { url: '/api/docs/v1.2/publish', onError: { actionUrl: '/api/u/v1.2' } },
    })
  })

  test.each(['a/b', '../../other/records/1', '..', 'a?x=1', ''])(
    '%p leaves nothing to request',
    (slug) => {
      expect(filled(upload as unknown as Component, { slug })).toMatchObject({
        uploadAction: REFUSED_ACTION_URL,
      })
      expect(filled(form as unknown as Component, { slug })).toMatchObject({
        endpoint: { url: REFUSED_ACTION_URL, onError: { actionUrl: REFUSED_ACTION_URL } },
      })
    }
  )
})
