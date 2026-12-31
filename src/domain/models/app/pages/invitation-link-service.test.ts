/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildInvitationLink,
  invitationLinkTarget,
  mountedInvitationPages,
} from './invitation-link-service'

describe('invitationLinkTarget', () => {
  test('keeps the built-in page for an app declaring none', () => {
    expect(invitationLinkTarget(undefined)).toEqual({ path: '/accept-invitation', param: 'token' })
    expect(invitationLinkTarget([{ path: '/' }])).toEqual({
      path: '/accept-invitation',
      param: 'token',
    })
  })

  test('opens the first page declaring an invitation, under its key', () => {
    expect(
      invitationLinkTarget([
        { path: '/' },
        { path: '/join', invitation: { param: 'invite' } },
        { path: '/other', invitation: {} },
      ])
    ).toEqual({ path: '/join', param: 'invite' })
    expect(invitationLinkTarget([{ path: '/join', invitation: {} }])).toEqual({
      path: '/join',
      param: 'token',
    })
  })

  test('skips a page whose path a link cannot fill', () => {
    expect(
      invitationLinkTarget([
        { path: '/teams/:team/join', invitation: {} },
        { path: '/join', invitation: {} },
      ])
    ).toEqual({ path: '/join', param: 'token' })
  })
})

describe('buildInvitationLink', () => {
  test('joins the origin, the base, the path and the token', () => {
    expect(
      buildInvitationLink('https://atelier.example/', 'abc_DEF-1', {
        path: '/join',
        param: 'invite',
      })
    ).toBe('https://atelier.example/join?invite=abc_DEF-1')
    expect(
      buildInvitationLink(
        'https://atelier.example',
        't',
        { path: '/join', param: 'token' },
        '/app/'
      )
    ).toBe('https://atelier.example/app/join?token=t')
  })
})

describe('mountedInvitationPages', () => {
  const consoleMount = {
    basePath: '/_admin',
    presetApp: {
      pages: [
        { path: '/login' },
        { path: '/accept-invitation', invitation: {} },
        { path: '/invite/:code', invitation: { param: 'code' } },
      ],
    },
  }

  test('addresses a mounted app invitation page from the server root', () => {
    expect(mountedInvitationPages([consoleMount])).toEqual([
      { path: '/_admin/accept-invitation', invitation: {} },
    ])
  })

  test('is the fallback after the app own invitation page, before the built-in one', () => {
    const mounted = mountedInvitationPages([consoleMount])
    expect(invitationLinkTarget([{ path: '/home' }, ...mounted])).toEqual({
      path: '/_admin/accept-invitation',
      param: 'token',
    })
    expect(invitationLinkTarget([{ path: '/join', invitation: {} }, ...mounted]).path).toBe('/join')
    expect(invitationLinkTarget(mountedInvitationPages([])).path).toBe('/accept-invitation')
  })
})
