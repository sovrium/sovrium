/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collapseExpiredCodePage } from './two-factor-expired-page'

const codeForm = (factor: string) => ({
  type: 'form',
  action: { type: 'auth', method: 'verifyTwoFactor', factor },
})

/** The `auth-two-factor` block's anatomy, as installed. */
const block = [
  {
    type: 'container',
    element: 'section',
    children: [
      {
        type: 'container',
        children: [
          { type: 'flex', children: [{ type: 'text', element: 'span', content: 'App' }] },
          {
            type: 'flex',
            children: [
              { type: 'text', element: 'h1', content: 'Enter your code' },
              { type: 'text', element: 'p', content: 'Open your authenticator app.' },
            ],
          },
          codeForm('totp'),
          {
            type: 'button',
            props: { 'aria-controls': 'recovery' },
            interactions: { click: { toggleElement: '#recovery' } },
          },
          { type: 'container', props: { id: 'recovery' }, children: [codeForm('backupCode')] },
          {
            type: 'flex',
            children: [{ type: 'link', props: { href: '/sign-in' }, content: 'Back to sign in' }],
          },
        ],
      },
    ],
  },
]

const card = (tree: readonly unknown[]): readonly unknown[] =>
  ((tree[0] as { children: { children: unknown[] }[] }).children[0] ?? { children: [] }).children

describe('collapseExpiredCodePage', () => {
  test('keeps the mark, the heading and the first code form, and nothing else of the card', () => {
    const collapsed = card(collapseExpiredCodePage(block, '/sign-in'))
    expect(collapsed).toEqual([
      { type: 'flex', children: [{ type: 'text', element: 'span', content: 'App' }] },
      { type: 'flex', children: [{ type: 'text', element: 'h1', content: 'Enter your code' }] },
      codeForm('totp'),
    ])
  })

  test('leaves a link to another page in place', () => {
    const collapsed = card(collapseExpiredCodePage(block, '/login'))
    expect(JSON.stringify(collapsed)).toContain('Back to sign in')
    expect(JSON.stringify(collapsed)).not.toContain('backupCode')
    expect(JSON.stringify(collapsed)).not.toContain('aria-controls')
  })

  test('collapses forms at the top level of a page without touching what precedes the region', () => {
    const page = [
      { type: 'text', element: 'h1', content: 'Enter your code' },
      codeForm('totp'),
      codeForm('backupCode'),
    ]
    expect(collapseExpiredCodePage(page, '/sign-in')).toEqual([page[0], page[1]])
  })

  test("leaves the page's own header and footer alone when the code form sits at its top level", () => {
    const header = {
      type: 'container',
      element: 'header',
      children: [
        { type: 'text', element: 'p', content: 'Acme' },
        { type: 'link', props: { href: '/sign-in' }, content: 'Sign in' },
      ],
    }
    const footer = {
      type: 'container',
      element: 'footer',
      children: [{ type: 'link', props: { href: '/sign-in' }, content: 'Account' }],
    }
    const page = [
      header,
      { type: 'text', element: 'p', content: 'About Acme' },
      { type: 'text', element: 'h1', content: 'Enter your code' },
      codeForm('totp'),
      footer,
    ]
    expect(collapseExpiredCodePage(page, '/sign-in')).toEqual(page)
  })

  test('drops only the sentence right before the code form and the back link after it', () => {
    const page = [
      { type: 'text', element: 'p', content: 'Welcome back' },
      { type: 'text', element: 'p', content: 'Type your code.' },
      codeForm('totp'),
      { type: 'link', props: { href: '/sign-in' }, content: 'Back to sign in' },
    ]
    expect(collapseExpiredCodePage(page, '/sign-in')).toEqual([page[0], page[2]])
  })

  test('returns a page without a code form as it was', () => {
    const page = [{ type: 'text', element: 'p', content: 'Hello' }]
    expect(collapseExpiredCodePage(page, '/sign-in')).toBe(page)
  })

  // The section around a removed code form leaves with it.
  test('drops the recovery toggle and its whole section when the section holds more than the form', () => {
    const page = [
      { type: 'text', element: 'h1', content: 'Enter your code' },
      codeForm('totp'),
      {
        type: 'button',
        props: { 'aria-controls': 'recovery' },
        interactions: { click: { toggleElement: '#recovery' } },
      },
      {
        type: 'container',
        props: { id: 'recovery' },
        children: [
          { type: 'text', content: 'Each recovery code works once.' },
          codeForm('backupCode'),
        ],
      },
    ]
    expect(collapseExpiredCodePage(page, '/sign-in')).toEqual([page[0], page[1]])
  })
})
