/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RECORD_TEXT_KEY } from '@/domain/models/app/pages/substitute-record-vars'
import {
  resolveSessionTemplate,
  restoreInertTemplateValue,
} from '@/presentation/design/session-template'
import {
  buildRecordTemplatePatch,
  fillProseField,
  substituteRecordInInputData,
  substituteRecordInProps,
  withDescriptionFieldValues,
} from './record-template-substitution'
import { substituteRecordInTypedFields } from './record-typed-fields'
import type { Component } from '@/domain/models/app/pages/components'

const record = {
  name: 'Acme',
  due: '2025-03-14',
  [RECORD_TEXT_KEY]: { due: 'Mar 14, 2025' },
}

/** What a reader is asked to type for a filled text, once the browser resolved it. */
const typedFrom = (filled: unknown): string =>
  restoreInertTemplateValue(resolveSessionTemplate(String(filled), { email: 'reader@example.com' }))

describe('fillProseField confirm', () => {
  test('fills every string of the object form, its labels included', () => {
    const filled = fillProseField(
      'confirm',
      {
        title: 'Delete $record.name?',
        message: 'Due $record.due',
        confirmLabel: 'Delete $record.name',
        cancelLabel: 'Keep $record.name',
        input: { label: 'Type $record.due', matchValue: '$record.due' },
      },
      record
    )
    expect(filled).toEqual({
      title: 'Delete Acme?',
      message: 'Due Mar 14, 2025',
      confirmLabel: 'Delete Acme',
      cancelLabel: 'Keep Acme',
      input: { label: 'Type 2025-03-14', matchValue: '2025-03-14' },
    })
  })

  test('makes a record value in the phrase inert, the author tokens around it intact', () => {
    const filled = fillProseField(
      'confirm',
      {
        message: 'Sure?',
        input: { label: 'Type it', matchValue: '$record.name$session.email' },
      },
      { name: '[$session.email]\\' }
    ) as { readonly input: { readonly matchValue: string } }
    const { matchValue } = filled.input
    expect(matchValue.endsWith('$session.email')).toBe(true)
    expect(restoreInertTemplateValue(resolveSessionTemplate(matchValue, { email: 'a@b.c' }))).toBe(
      '[$session.email]\\a@b.c'
    )
  })

  test('a field holding an object prints its token, never [object Object]', () => {
    const filled = fillProseField(
      'confirm',
      {
        title: 'Delete $record.meta?',
        confirmLabel: 'Delete $record.meta',
        input: { label: 'Type $record.name', matchValue: '$record.meta' },
      },
      { name: 'Acme', meta: { a: 1 } }
    )
    expect(JSON.stringify(filled)).not.toContain('[object Object]')
    expect(filled).toMatchObject({
      title: 'Delete $record.meta?',
      confirmLabel: 'Delete $record.meta',
    })
    // A filled confirmText is carried inert, and reads as printed once restored.
    const confirmText = buildRecordTemplatePatch(
      { confirmText: 'Type $record.meta' },
      { meta: [{ a: 1 }] }
    ).confirmText
    expect(confirmText).not.toContain('$record')
    expect(restoreInertTemplateValue(confirmText ?? '')).toBe('Type $record.meta')
  })

  test('a filled confirmText is never resolved against the reader session', () => {
    const { confirmText } = buildRecordTemplatePatch(
      { confirmText: '$record.name' },
      { name: '$session.user.email' }
    )
    const typed = restoreInertTemplateValue(
      resolveSessionTemplate(confirmText ?? '', { email: 'reader@example.com' })
    )
    expect(typed).toBe('$session.user.email')
  })

  test('a confirmText filled by a single-record binding or a row template is inert too', () => {
    const sneaky = { name: '$session.user.email' }
    expect(typedFrom(fillProseField('confirmText', 'Type $record.name', sneaky))).toBe(
      'Type $session.user.email'
    )
    expect(
      typedFrom(substituteRecordInProps({ confirmText: '$record.name' }, sneaky)['confirmText'])
    ).toBe('$session.user.email')
  })

  test('leaves every other key to the stored-value walk', () => {
    expect(fillProseField('href', '/x/$record.name', record)).toBeUndefined()
  })
})

/** A minimal `$record.<field>` filler, the substitutor a caller injects. */
const fill = (value: string, row: Readonly<Record<string, unknown>>): string =>
  value.replaceAll(/\$record\.(\w+)/g, (_m, field: string) => String(row[field] ?? ''))

describe('substituteRecordInInputData', () => {
  test('fills a token inside a nested object and inside a list, as at the top level', () => {
    const filled = substituteRecordInInputData(
      {
        owner: '$record.name',
        grant: { label: 'For $record.name', ids: ['$record.id', 'fixed'] },
        count: 3,
      },
      { id: 7, name: 'Acme' },
      fill
    )
    expect(filled).toEqual({
      owner: 'Acme',
      grant: { label: 'For Acme', ids: ['7', 'fixed'] },
      count: 3,
    })
  })
})

describe('fillProseField currentLabel', () => {
  test('prints a linked record by its display label, not its stored id', () => {
    const linked = { project: 3, _display: { project: 'Atlas' } }
    expect(fillProseField('currentLabel', 'In $record.project', linked)).toBe('In Atlas')
    expect(fillProseField('currentLabel', '#$record.project.raw', linked)).toBe('#3')
  })
})

describe('substituteRecordInProps address properties', () => {
  const member = {
    slug: 'eve',
    website: 'data:text/html,<p>Opening hours</p>',
    portrait: 'https://eve.example/portrait.avif',
    page: '/studio/eve',
  }

  test('writes a record value that begins an address only when it is a web address or a site path', () => {
    const props = substituteRecordInProps(
      { href: '$record.website', src: '$record.portrait', srcDark: '$record.page' },
      member
    )
    expect(props).toEqual({ src: 'https://eve.example/portrait.avif', srcDark: '/studio/eve' })
  })

  test('leaves out every address property a record value would open as an inline document', () => {
    const keys = ['href', 'src', 'srcDark', 'srcset', 'poster', 'action', 'formAction', 'cite']
    const props = substituteRecordInProps(
      Object.fromEntries(keys.map((key) => [key, '$record.website'])),
      member
    )
    expect(props).toEqual({})
  })

  test('fills a value after the author text, and a property that holds no address, as before', () => {
    const props = substituteRecordInProps(
      { href: '/members/$record.slug', title: '$record.website' },
      member
    )
    expect(props).toEqual({ href: '/members/eve', title: member.website })
  })

  test('holds each candidate of an image candidate list on its own, keeping its descriptor', () => {
    const props = substituteRecordInProps(
      {
        srcSet: '$record.portrait 1x, $record.website 2x, /img/$record.slug.avif 3x',
        srcset: '$record.website 1x',
      },
      member
    )
    expect(props).toEqual({ srcSet: 'https://eve.example/portrait.avif 1x, /img/eve.avif 3x' })
  })
})

describe('substituteRecordInTypedFields address fields', () => {
  const record = {
    website: 'data:text/html,<p>Opening hours</p>',
    elsewhere: '//elsewhere.example/x',
    portrait: 'https://eve.example/portrait.avif',
    slug: 'eve',
  }

  test('clears an address field the record begins when the check refuses it, at any depth', () => {
    const badge = { type: 'badge', content: 'b', href: '$record.website' } as unknown as Component
    const message = {
      type: 'message',
      avatar: { src: '$record.elsewhere', initials: 'EV' },
    } as unknown as Component
    expect(substituteRecordInTypedFields(badge, record)).toMatchObject({ href: undefined })
    expect(substituteRecordInTypedFields(message, record)).toEqual({
      type: 'message',
      avatar: { initials: 'EV' },
    })
  })

  test('writes a web address, and a value after the author text, as before', () => {
    const attachment = {
      type: 'attachment',
      name: 'Portrait',
      src: '$record.portrait',
      href: '/files/$record.slug',
    } as unknown as Component
    expect(substituteRecordInTypedFields(attachment, record)).toMatchObject({
      src: 'https://eve.example/portrait.avif',
      href: '/files/eve',
    })
  })
})

const list = (item: object) => ({ type: 'description-list', items: [item] })

describe('withDescriptionFieldValues', () => {
  const system = { id: 'o1', plan: null, record: { id: '7', table: 'customers', title: 'Acme' } }

  test('fills a link from a nested object and leaves a detail written empty unmarked', () => {
    const action = {
      label: '$record.record.title',
      href: '/$record.record.table/$record.record.id',
    }
    expect(
      withDescriptionFieldValues(list({ term: 'Record', detail: '', action }), system, undefined)
    ).toEqual([{ term: 'Record', detail: '', action: { label: 'Acme', href: '/customers/7' } }])
  })

  test('marks a detail the record left empty, which keeps its dash beside an action', () => {
    const item = {
      term: 'Plan',
      detail: '$record.plan',
      action: { label: 'Change', href: '/plan' },
    }
    expect(withDescriptionFieldValues(list(item), system, undefined)).toEqual([
      { ...item, detail: '', _detailFilled: true },
    ])
  })
})

describe('a fetch button on a page bound to one record', () => {
  const quote = {
    id: 'q 7',
    name: 'Oak & Son',
    due: '2025-03-14',
    lines: [{ item: 'Oak' }],
    [RECORD_TEXT_KEY]: { due: 'Mar 14, 2025' },
  }
  const button = {
    type: 'button',
    action: {
      type: 'fetch',
      url: '/api/quotes/$record.id/send?to=$record.name',
      method: 'POST',
      filename: '$record.name.pdf',
      body: { name: '$record.name', when: { due: '$record.due' }, copies: 2 },
      onSuccess: {
        type: 'toast',
        message: '$record.name sent to $response.email',
        actionUrl: '/api/quotes/$record.id/undo',
      },
      onError: { status: { target: 'refusal', message: '$response.message' } },
    },
  }

  test('fills its address one value at a time, its body, its file name and its outcomes', () => {
    expect(buildRecordTemplatePatch(button, quote)['action']).toEqual({
      type: 'fetch',
      url: '/api/quotes/q%207/send?to=Oak%20%26%20Son',
      method: 'POST',
      filename: 'Oak & Son.pdf',
      // The stored value, never the one a reader is shown.
      body: { name: 'Oak & Son', when: { due: '2025-03-14' }, copies: 2 },
      onSuccess: {
        type: 'toast',
        message: 'Oak & Son sent to $response.email',
        actionUrl: '/api/quotes/q%207/undo',
      },
      onError: { status: { target: 'refusal', message: '$response.message' } },
    })
  })

  test('fills it as a row fills its own', () => {
    expect(buildRecordTemplatePatch(button, quote)['action']).toEqual(
      (
        substituteRecordInTypedFields(button as unknown as Component, quote) as {
          readonly action: unknown
        }
      ).action
    )
  })

  test('sends an escaped token as the token, and a field the reader has not as nothing', () => {
    const body = {
      note: String.raw`\$record.name`,
      secret: '$record.margin',
      lines: '$record.lines',
    }
    const action = { type: 'fetch', url: '/api/notes', body }
    expect(buildRecordTemplatePatch({ type: 'button', action }, quote)['action']).toEqual({
      ...action,
      body: { note: '$record.name', secret: '', lines: '$record.lines' },
    })
  })

  test('leaves the pick of a button picker for the browser', () => {
    const action = { type: 'fetch', url: '/api/quotes/$record.id', body: { due: '$record.due' } }
    const picker = { type: 'button', editSelect: { field: 'due' }, action }
    expect(buildRecordTemplatePatch(picker, quote)['action']).toEqual({
      type: 'fetch',
      url: '/api/quotes/q%207',
      body: { due: '$record.due' },
    })
  })

  test('requests nothing when a value would not stay one value of the address', () => {
    const action = { type: 'fetch', url: '/api/quotes/$record.id' }
    const filled = buildRecordTemplatePatch({ type: 'button', action }, { id: '7/../../admin' })
    expect(filled['action']).toEqual({ type: 'fetch', url: 'refused:' })
  })

  test('fills the path of a navigate button from any field, each value one value', () => {
    const order = { id: 1, client: 3, reference: 'HP 7/24', note: null, site: 'javascript:x' }
    const filled = (path: string) =>
      buildRecordTemplatePatch({ type: 'button', action: { type: 'navigate', path } }, order)[
        'action'
      ]
    expect(filled('/clients/$record.client')).toMatchObject({ path: '/clients/3' })
    expect(filled('/parcels?order=$record.reference')).toMatchObject({
      path: '/parcels?order=HP%207%2F24',
    })
    // Empty, or not hers to read: nowhere to lead, and the button says so.
    expect(filled('/notes/$record.note')).toMatchObject({ _destination: null, _empty: true })
    expect(filled('/margins/$record.margin')).toMatchObject({ _destination: null, _empty: true })
    // Empty in the query, the page still opens; a refused value is not an empty one.
    expect(filled('/notes?of=$record.note')).toMatchObject({ path: '/notes?of=' })
    expect(filled('$record.site')).toEqual({ type: 'navigate', path: '', _destination: null })
  })

  test('never lets a record name the site the request goes to', () => {
    const action = { type: 'fetch', url: '$record.name' }
    const filled = buildRecordTemplatePatch({ type: 'button', action }, { name: 'https://x.test' })
    expect(JSON.stringify(filled['action'])).not.toContain('https://x.test')
  })
})
