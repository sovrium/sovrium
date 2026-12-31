/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BACKLINK_ENTRIES_KEY, resolvePageBacklinks } from './backlinks-resolver'
import type { App, Page } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const link = (href: string) => ({ type: 'link', props: { href }, content: href })

const page = (name: string, path: string, components: readonly unknown[], extra = {}): Page =>
  ({ name, path, components, ...extra }) as unknown as Page

const rituals = page('rituals', '/wiki/rituals', [
  { type: 'text', content: 'Team rituals' },
  { type: 'container', children: [{ type: 'backlinks' }] },
])

const wiki = {
  name: 'wiki',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    page('home', '/', [
      {
        type: 'sidebar',
        groups: [{ label: 'Wiki', items: [{ label: 'Onboarding', href: '/wiki/onboarding' }] }],
      },
      link('/wiki/rituals'),
    ]),
    page('onboarding', '/wiki/onboarding', [link('/wiki/rituals')], {
      access: 'authenticated',
      meta: { title: 'Onboarding · Acme Wiki' },
    }),
    page('payroll', '/wiki/payroll', [link('/wiki/rituals')], {
      access: ['admin'],
      meta: { title: 'Payroll calendar' },
    }),
    page('glossary', '/wiki/glossary', [link('/wiki/rituals')], { meta: { title: 'Glossary' } }),
    rituals,
  ],
} as unknown as App

const member: SessionInfo = { userId: 'tom', role: 'member' }
const admin: SessionInfo = { userId: 'ines', role: 'admin' }

const resolveFor = (session: SessionInfo | undefined, target: Page = rituals, path = target.path) =>
  resolvePageBacklinks(target, {
    app: wiki,
    session,
    path: path as string,
    basePath: undefined,
    detectedLanguage: undefined,
    urlLanguage: undefined,
  })

/** The entries the resolved page carries, read off its container. */
const entriesOf = (resolved: Page) => {
  const container = (resolved.components ?? [])[1] as { readonly children?: readonly unknown[] }
  const list = container.children?.[0] as Record<string, unknown> | undefined
  return list?.[BACKLINK_ENTRIES_KEY]
}

describe('resolvePageBacklinks', () => {
  test('names each page by its navigation label, else its title, else its name', () => {
    expect(entriesOf(resolveFor(admin))).toEqual([
      { label: 'home', href: '/' },
      { label: 'Onboarding', href: '/wiki/onboarding' },
      { label: 'Payroll calendar', href: '/wiki/payroll' },
      { label: 'Glossary', href: '/wiki/glossary' },
    ])
  })

  test('drops a page the reader may not open, leaving nothing of it in the tree', () => {
    const resolved = resolveFor(member)
    expect(entriesOf(resolved)).toEqual([
      { label: 'home', href: '/' },
      { label: 'Onboarding', href: '/wiki/onboarding' },
      { label: 'Glossary', href: '/wiki/glossary' },
    ])
    const serialized = JSON.stringify(resolved)
    expect(serialized).not.toContain('payroll')
    expect(serialized).not.toContain('Payroll')
  })

  test('a visitor sees only the pages open to everyone', () => {
    const serialized = JSON.stringify(resolveFor(undefined))
    expect(entriesOf(resolveFor(undefined))).toEqual([
      { label: 'home', href: '/' },
      { label: 'Glossary', href: '/wiki/glossary' },
    ])
    expect(serialized).not.toContain('onboarding')
    expect(serialized).not.toContain('payroll')
  })

  test('removes the component when no entry is left, leaving its container empty', () => {
    const lonely = page('lonely', '/wiki/lonely', [{ type: 'backlinks' }, { type: 'text' }])
    const resolved = resolvePageBacklinks(lonely, {
      app: { ...wiki, pages: [...(wiki.pages ?? []), lonely] } as App,
      session: admin,
      path: '/wiki/lonely',
      basePath: undefined,
      detectedLanguage: undefined,
      urlLanguage: undefined,
    })
    expect(resolved.components).toEqual([{ type: 'text' }] as unknown as Page['components'])
  })

  test('returns a page that places no backlinks list by reference', () => {
    const plain = page('plain', '/wiki/plain', [{ type: 'text' }])
    expect(resolveFor(admin, plain)).toBe(plain)
  })

  test('addresses each entry under the language prefix and the mount base of the request', () => {
    const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }
    const resolved = resolvePageBacklinks(rituals, {
      app: { ...wiki, languages } as unknown as App,
      session: undefined,
      path: '/wiki/rituals',
      basePath: '/portal',
      detectedLanguage: undefined,
      urlLanguage: 'fr',
    })
    expect(entriesOf(resolved)).toEqual([
      { label: 'home', href: '/portal/fr/' },
      { label: 'Glossary', href: '/portal/fr/wiki/glossary' },
    ])
  })
})

/** A one-target app: `linkers` each link to `/wiki/target`, which places the list. */
const target = page('target', '/wiki/target', [{ type: 'text' }, { type: 'backlinks' }])
const appWith = (linkers: readonly Page[], extra: Record<string, unknown> = {}): App =>
  ({
    name: 'gates',
    auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'editors' }] },
    forms: [{ id: 1, name: 'admin-contact', access: { require: ['admin'] } }],
    ...extra,
    pages: [...linkers, target],
  }) as unknown as App
const resolveIn = (subject: App, session: SessionInfo | undefined, urlLanguage?: string) =>
  resolvePageBacklinks(target, {
    app: subject,
    session,
    path: '/wiki/target',
    basePath: undefined,
    detectedLanguage: undefined,
    urlLanguage,
  })
const listOf = (resolved: Page) =>
  ((resolved.components ?? [])[1] as Record<string, unknown> | undefined)?.[BACKLINK_ENTRIES_KEY]

describe('resolvePageBacklinks: the route gates each linking page passes', () => {
  test('a list whose linking pages are all refused leaves the same tree as no linking page', () => {
    const restricted = page('payroll', '/wiki/payroll', [link('/wiki/target')], {
      access: ['admin'],
      meta: { title: 'Payroll calendar' },
    })
    const refused = resolveIn(appWith([restricted]), member)
    const none = resolveIn(appWith([]), member)
    expect(JSON.stringify(refused)).toBe(JSON.stringify(none))
    expect(refused.components).toEqual([{ type: 'text' }] as unknown as Page['components'])
  })

  test('a page open to a group is listed for a member of it only', () => {
    const editorial = page('editorial', '/wiki/editorial', [link('/wiki/target')], {
      access: ['group:editors'],
    })
    const subject = appWith([editorial])
    const editor: SessionInfo = { userId: 'e', role: 'member', groups: ['editors'] }
    expect(listOf(resolveIn(subject, editor))).toEqual([
      { label: 'editorial', href: '/wiki/editorial' },
    ])
    expect(listOf(resolveIn(subject, member))).toBeUndefined()
  })

  test('a page embedding a form the reader may not use is left out', () => {
    const contact = page('contact', '/contact', [
      link('/wiki/target'),
      { type: 'form', formRef: 'admin-contact' },
    ])
    const plain = page('plain', '/plain', [link('/wiki/target')])
    const subject = appWith([contact, plain])
    expect(listOf(resolveIn(subject, member))).toEqual([{ label: 'plain', href: '/plain' }])
    expect(listOf(resolveIn(subject, admin))).toEqual([
      { label: 'contact', href: '/contact' },
      { label: 'plain', href: '/plain' },
    ])
  })

  test('a signing page is never listed', () => {
    const sign = page('sign', '/sign', [link('/wiki/target')])
    const plain = page('plain', '/plain', [link('/wiki/target')])
    const subject = appWith([sign, plain], {
      signatures: [{ name: 'nda', surface: { page: 'sign' } }],
    })
    expect(listOf(resolveIn(subject, admin))).toEqual([{ label: 'plain', href: '/plain' }])
  })

  test('judges and names a linking page in the language it is served in, without a URL prefix', () => {
    const languages = {
      default: 'en',
      supported: [{ code: 'en' }, { code: 'fr' }],
      translations: {
        fr: { 'pages.notes': 'Notes du jour' },
        en: { 'pages.notes': 'Daily notes' },
      },
    }
    const french = page('notes', '/notes', [link('/wiki/target')], {
      languages: ['fr'],
      meta: { lang: 'fr', title: '$t:pages.notes' },
    })
    const english = page('agenda', '/agenda', [link('/wiki/target')], {
      languages: ['en'],
      meta: { lang: 'en', title: 'Agenda' },
    })
    const subject = appWith([french, english], { languages })
    expect(listOf(resolveIn(subject, undefined))).toEqual([
      { label: 'Notes du jour', href: '/notes' },
      { label: 'Agenda', href: '/agenda' },
    ])
  })
})
