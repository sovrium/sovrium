/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolvePageQueryProps } from './query-props-resolver'
import { resolvePageRouteParams } from './route-param-props-resolver'
import type { Page } from '@/domain/models/app/pages'

const asPage = (value: unknown): Page => value as Page

/** A step page whose every address sink opens on the matched segment, beside author-led controls. */
const stepPage = asPage({
  name: 'next-step',
  path: '/next/:step',
  components: [
    {
      type: 'container',
      content:
        '<div><a href="$param.step">Next</a> <a href="/go/$param.step">Go</a> <img src="$param.step"> <img srcset="$param.step 2x, /fallback.png 1x"> <form action="$param.step"><button formaction=\'$param.step\'>Send</button></form></div>',
    },
    { type: 'link', props: { href: '$param.step', title: '$param.step' } },
    { type: 'image', props: { src: '$param.step', srcset: '$param.step 2x' } },
    { type: 'link', props: { href: '/go/$param.step' } },
    { type: 'badge', content: 'Next', href: '$param.step' },
    { type: 'avatar', src: '$param.step', initials: 'NS' },
  ],
})

/** The step page with `step` matched to `value`. */
const drawn = (value: string) =>
  resolvePageRouteParams(stepPage, { step: value }).components as unknown as readonly [
    { content: string },
    { props: Record<string, unknown> },
    { props: Record<string, unknown> },
    { props: Record<string, unknown> },
    Record<string, unknown>,
    Record<string, unknown>,
  ]

describe('a matched segment that begins an address', () => {
  test.each(['javascript:openHours()', 'JaVaScRiPt:openHours()', 'data:text/plain,hours'])(
    '%p leaves every address it begins empty, and the author-led ones filled',
    (value) => {
      const [content, link, image, written, badge, avatar] = drawn(value)
      expect(content.content).toBe(
        `<div><a href="">Next</a> <a href="/go/${value}">Go</a> <img src=""> <img srcset="/fallback.png 1x"> <form action=""><button formaction=''>Send</button></form></div>`
      )
      expect(link.props).toEqual({ title: value })
      expect(image.props).toEqual({})
      expect(written.props).toEqual({ href: `/go/${value}` })
      expect(badge).toEqual({ type: 'badge', content: 'Next' })
      expect(avatar).toEqual({ type: 'avatar', initials: 'NS' })
    }
  )

  test.each(['https://partner.example/welcome', '/welcome'])(
    '%p is written into every address as it reads',
    (value) => {
      const [content, link, image, , badge, avatar] = drawn(value)
      expect(content.content).toContain(`<a href="${value}">Next</a>`)
      expect(content.content).toContain(`<img src="${value}">`)
      expect(content.content).toContain(`<img srcset="${value} 2x, /fallback.png 1x">`)
      expect(content.content).toContain(`<form action="${value}"><button formaction='${value}'>`)
      expect(link.props).toEqual({ href: value, title: value })
      expect(image.props).toEqual({ src: value, srcset: `${value} 2x` })
      expect(badge['href']).toBe(value)
      expect(avatar['src']).toBe(value)
    }
  )

  test('an accepted address is still HTML-escaped inside the tag', () => {
    const [content] = drawn('https://partner.example/a"b')
    expect(content.content).toContain('<a href="https://partner.example/a%22b">Next</a>')
  })

  test('a text the segment only follows is filled as before', () => {
    const page = resolvePageRouteParams(
      asPage({
        name: 'p',
        path: '/p/:step',
        components: [{ type: 'container', content: '<p>Step $param.step</p>' }],
      }),
      { step: 'javascript:x()' }
    )
    expect(page.components?.[0]).toMatchObject({ content: '<p>Step javascript:x()</p>' })
  })
})

/** A page whose link opens on a declared query value, drawn for `choice`. */
const pageFor = (choice: string) =>
  resolvePageQueryProps(
    asPage({
      name: 'links',
      path: '/links',
      query: {
        next: {
          default: '/home',
          enum: ['/home', 'https://partner.example/', 'javascript:go()'],
        },
      },
      components: [
        { type: 'container', content: '<a href="$query.next">Next</a>' },
        { type: 'link', props: { href: '$query.next' } },
      ],
    }),
    { next: choice }
  ).components as unknown as readonly [{ content: string }, { props: Record<string, unknown> }]

describe('a query value that begins an address', () => {
  test('is left out when it names another scheme', () => {
    const [content, link] = pageFor('javascript:go()')
    expect(content.content).toBe('<a href="">Next</a>')
    expect(link.props).toEqual({})
  })

  test('is written when it is a web address', () => {
    const [content, link] = pageFor('https://partner.example/')
    expect(content.content).toBe('<a href="https://partner.example/">Next</a>')
    expect(link.props).toEqual({ href: 'https://partner.example/' })
  })
})

describe('a matched segment that begins a click destination', () => {
  const buttonPage = asPage({
    name: 'next-step',
    path: '/next/:step',
    components: [
      { type: 'button', interactions: { click: { navigate: '$param.step' } } },
      { type: 'button', interactions: { click: { openUrl: '$param.step' } } },
      { type: 'button', interactions: { click: { navigate: '/go/$param.step' } } },
    ],
  })
  const clicksOf = (value: string): readonly unknown[] =>
    (
      resolvePageRouteParams(buttonPage, { step: value }).components as unknown as readonly {
        readonly interactions: { readonly click: unknown }
      }[]
    ).map((button) => button.interactions.click)

  test('leaves out a destination of another scheme, the author-led one filled', () => {
    expect(clicksOf('javascript:go()')).toEqual([{}, {}, { navigate: '/go/javascript:go()' }])
  })

  test('keeps a web address or a path on this site', () => {
    expect(clicksOf('/welcome')).toEqual([
      { navigate: '/welcome' },
      { openUrl: '/welcome' },
      { navigate: '/go//welcome' },
    ])
  })
})
