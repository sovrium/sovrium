/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pagesLinkingTo } from './backlinks-index-service'
import { prunePagesByRequirements } from './page-requires'
import type { App, Page } from '@/domain/models/app'

const link = (href: string) => ({ type: 'link', props: { href }, content: href })

const page = (name: string, path: string, components: readonly unknown[] = [], extra = {}): Page =>
  ({ name, path, components, ...extra }) as unknown as Page

const app = (pages: readonly Page[], extra: Record<string, unknown> = {}): App =>
  ({ name: 'wiki', pages, ...extra }) as unknown as App

/** The names of the pages linking to the page named `name` at `params`. */
const linkersOf = (subject: App, name: string, params: Record<string, string> = {}) => {
  const target = (subject.pages ?? []).find((candidate) => candidate.name === name)
  if (target === undefined) throw new Error(`no page ${name}`)
  return pagesLinkingTo(subject, target, params).map((linker) => linker.name)
}

describe('pagesLinkingTo: what an href counts as', () => {
  test('drops the query, the fragment and a trailing slash', () => {
    const wiki = app([
      page('a', '/a', [link('/wiki/rituals?from=onboarding#weekly')]),
      page('b', '/b', [link('/wiki/rituals/')]),
      page('c', '/c', [link('/')]),
      page('home', '/'),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual(['a', 'b'])
    expect(linkersOf(wiki, 'home')).toEqual(['c'])
  })

  test('refuses another site, a protocol-relative address, a variable and a bare fragment', () => {
    const wiki = app([
      page('a', '/a', [
        link('https://example.com/wiki/rituals'),
        link('//example.com/wiki/rituals'),
        link('/wiki/$record.slug'),
        link('/wiki/{{slug}}'),
        link('#weekly'),
      ]),
      page('control', '/control', [link('/wiki/rituals')]),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual(['control'])
  })
})

describe('pagesLinkingTo: pages never offered as linking pages', () => {
  const excluded: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['a page-level dataSource', { dataSource: { table: 'notes', mode: 'single' } }],
    ['a collection', { collection: { table: 'notes' } }],
    ['a Markdown source', { source: './notes.md' }],
    ['inline Markdown', { markdown: '# Notes' }],
    ['a content directory', { contentDir: { directory: './notes' } }],
    ['a redirect to its first row', { redirectToFirst: { hrefTemplate: '/notes/{slug}' } }],
  ]
  for (const [what, extra] of excluded) {
    test(`leaves out a page with ${what}, beside a plain page that counts`, () => {
      const wiki = app([
        page('excluded', '/notes', [link('/wiki/rituals')], extra),
        page('plain', '/plain', [link('/wiki/rituals')]),
        page('rituals', '/wiki/rituals'),
      ])
      expect(linkersOf(wiki, 'rituals')).toEqual(['plain'])
    })
  }

  test('leaves out a page whose address holds a wildcard, beside a plain page that counts', () => {
    const wiki = app([
      page('files', '/files/*', [link('/wiki/rituals')]),
      page('plain', '/plain', [link('/wiki/rituals')]),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual(['plain'])
  })
})

describe('pagesLinkingTo', () => {
  test('lists each linking page once, in declared order', () => {
    const wiki = app([
      page('home', '/', [link('/wiki/rituals')]),
      page('onboarding', '/wiki/onboarding', [
        link('/wiki/rituals'),
        link('/wiki/rituals?from=onboarding#weekly'),
      ]),
      page('rituals', '/wiki/rituals'),
      page('later', '/wiki/later', [{ type: 'badge', href: '/wiki/rituals', content: 'r' }]),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual(['home', 'onboarding', 'later'])
  })

  test('finds a link inside a component template the page places, and in breakpoint children', () => {
    const wiki = app(
      [
        page('glossary', '/wiki/glossary', [{ component: 'wiki-footer' }]),
        page('nested', '/wiki/nested', [{ type: 'container', children: [{ $ref: 'outer' }] }]),
        page('mobile', '/wiki/mobile', [
          { type: 'container', responsive: { sm: { children: [link('/wiki/rituals')] } } },
        ]),
        page('rituals', '/wiki/rituals'),
      ],
      {
        components: [
          { name: 'wiki-footer', type: 'container', children: [link('/wiki/rituals')] },
          { name: 'outer', type: 'container', children: [{ component: 'wiki-footer' }] },
        ],
      }
    )
    expect(linkersOf(wiki, 'rituals')).toEqual(['glossary', 'nested', 'mobile'])
  })

  test('leaves out a self-link, another site and navigation chrome', () => {
    const wiki = app([
      page('home', '/', [
        {
          type: 'sidebar',
          groups: [{ label: 'Wiki', items: [{ label: 'Tools', href: '/wiki/tools' }] }],
        },
        link('https://example.com/wiki/tools'),
      ]),
      page('tools', '/wiki/tools', [link('/wiki/tools#top')]),
    ])
    expect(linkersOf(wiki, 'tools')).toEqual([])
  })

  test('never lists a page whose own address has a parameter, nor one behind a password', () => {
    const wiki = app([
      page('person', '/people/:name', [link('/wiki/rituals')]),
      page('press', '/press', [link('/wiki/rituals')], {
        access: { require: 'all', password: '$env.PRESS_PASSWORD' },
      }),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual([])
  })

  test('on a page with a parameter, lists only the pages linking to that address', () => {
    const projects = app([
      page('kickoff', '/notes/kickoff', [link('/projects/42')]),
      page('retro', '/notes/retro', [link('/projects/7')]),
      page('project', '/projects/:id'),
    ])
    expect(linkersOf(projects, 'project', { id: '42' })).toEqual(['kickoff'])
    expect(linkersOf(projects, 'project', { id: '7' })).toEqual(['retro'])
    expect(linkersOf(projects, 'project', { id: '99' })).toEqual([])
  })

  test('resolves a link written under a language prefix', () => {
    const wiki = app(
      [
        page('onboarding', '/wiki/onboarding', [link('/fr/wiki/rituals')]),
        page('rituals', '/wiki/rituals'),
      ],
      { languages: { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] } }
    )
    expect(linkersOf(wiki, 'rituals')).toEqual(['onboarding'])
  })

  test('a page the served app drops for an unmet requirement links nowhere', () => {
    const wiki = prunePagesByRequirements(
      app([
        page('ai-notes', '/notes/ai', [link('/wiki/rituals')], { requires: ['auth'] }),
        page('rituals', '/wiki/rituals'),
      ])
    )
    expect(linkersOf(wiki, 'rituals')).toEqual([])
  })

  test('is built once per app and rebuilt for a new one', () => {
    const first = app([
      page('home', '/', [link('/wiki/rituals')]),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(first, 'rituals')).toEqual(['home'])
    const reloaded = app([page('home', '/'), page('rituals', '/wiki/rituals')])
    expect(linkersOf(reloaded, 'rituals')).toEqual([])
    expect(linkersOf(first, 'rituals')).toEqual(['home'])
  })

  test("reads a link in a card's footer and in an item's media", () => {
    const wiki = app([
      page('footer', '/a', [
        { type: 'card', footer: [{ type: 'container', children: [link('/wiki/rituals')] }] },
      ]),
      page('media', '/b', [{ type: 'item', media: link('/wiki/rituals') }]),
      page('rituals', '/wiki/rituals'),
    ])
    expect(linkersOf(wiki, 'rituals')).toEqual(['footer', 'media'])
  })
})
