/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asEngineBuiltPage } from '@/domain/models/app/pages/engine-built-page-service'
import { resolveOrganizationPageStep, type OrganizationPageRequest } from './organization-page-step'
import type { OrganizationPagesAnswer } from '@/application/ports/services/organization-pages-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

const jobs = { name: 'jobs', path: '/jobs', access: ['organization:member'] } as unknown as Page
const signIn = asEngineBuiltPage({ name: 'login', path: '/login' } as unknown as Page, 'sign-in')
const choose = asEngineBuiltPage(
  { name: 'choose', path: '/choose-organization', access: 'authenticated' } as unknown as Page,
  'choose-organization'
)
const open = asEngineBuiltPage(
  { name: 'open', path: '/open-organization', access: 'authenticated' } as unknown as Page,
  'open-organization'
)

const app = {
  name: 'atelier',
  auth: { strategies: [], organizations: {} },
  pages: [jobs, signIn, choose, open],
} as unknown as App

const ada: SessionInfo = { userId: 'u-ada', role: 'member', standing: { kind: 'none' } }
const guest: SessionInfo = { ...ada, userId: 'u-guest', guestAccount: true }
const herKey: SessionInfo = { ...ada, byKey: true }

/** The step for `session` on `page`, and how many times her organisations were read. */
const stepFor = async (
  page: Page,
  session: SessionInfo | undefined,
  asked: {
    readonly app?: App
    readonly path?: string
    readonly callbackURL?: string
    readonly memberships?: OrganizationPagesAnswer['memberships']
    readonly opening?: OrganizationPagesAnswer['opening']
  } = {}
) => {
  const { callbackURL, path = String(page.path), memberships = [], opening = 'refused' } = asked
  const readers: string[] = []
  const read: OrganizationPageRequest['read'] = async ({ userId }) => {
    readers.push(userId)
    return { memberships, closedName: undefined, opening }
  }
  const step = await resolveOrganizationPageStep({
    app: asked.app ?? app,
    page,
    session,
    read,
    askedAddress: path,
    requestQuery: callbackURL === undefined ? undefined : { callbackURL },
    detectedLanguage: undefined,
    urlLanguage: undefined,
  })
  return { step, reads: readers.length }
}

/** Where a visitor on the choosing page comes back to, its address leading to `callbackURL`. */
const backTo = async (callbackURL: string, path?: string) => {
  const { step } = await stepFor(choose, undefined, { callbackURL, path })
  return 'backTo' in step ? step.backTo : undefined
}

/** What an administrator without her passkey reads on the opening page, in the order it stands. */
const PASSKEY_WORDS = [
  'Sign in with your passkey',
  'atelier asks its administrators for a passkey, and this session was opened without one.',
  'No passkey yet? Add one from your account first.',
  'Sign out, then sign in as ',
  'Are you here as an administrator? Sign out, then sign in with your passkey.',
] as const

/** `served`, asking its administrators for a passkey. */
const askingPasskey = (served: App) =>
  ({ ...served, auth: { ...served.auth, passkeys: { requireForAdmin: true } } }) as unknown as App

/** The title of the opening page for `session`, and which of the passkey words it says. */
const readOnOpening = async (
  session: Partial<SessionInfo>,
  asked: Parameters<typeof stepFor>[2] = {}
) => {
  const reader = { ...ada, email: 'ruth@example.com', emailVerified: true, ...session }
  const { step } = await stepFor(open, reader, { app: askingPasskey(app), ...asked })
  if (!('page' in step)) return step
  const nodes = JSON.stringify(step.page.components)
  const said = PASSKEY_WORDS.filter((words) => nodes.includes(words))
  const inOrder: readonly string[] = said.toSorted((a, b) => nodes.indexOf(a) - nodes.indexOf(b))
  return { title: step.page.meta?.title, said: inOrder }
}

/** The app, opened at sign-up, the grade its workshops require written by `write`. */
const opening = (write: readonly string[]) =>
  ({
    ...app,
    auth: { strategies: [], organizations: { creation: 'sign-up', table: 'workshops' } },
    tables: [
      {
        name: 'workshops',
        fields: [{ name: 'grade', type: 'single-line-text', required: true }],
        permissions: { fields: [{ field: 'grade', write }] },
      },
    ],
  }) as unknown as App

/** The title of the opening page for a person who has not confirmed her address. */
const titleFor = async (write: readonly string[]) => {
  const nia = { ...ada, email: 'nia@example.com', emailVerified: false }
  const { step } = await stepFor(open, nia, { app: opening(write) })
  return 'page' in step ? step.page.meta?.title : undefined
}

describe('resolveOrganizationPageStep', () => {
  test('sends a person who works in none, once her organisations are read', async () => {
    expect(await stepFor(jobs, ada)).toEqual({
      step: { redirect: '/open-organization?callbackURL=%2Fjobs' },
      reads: 1,
    })
  })

  test('leaves a guest on the page she asked for, and reads nothing', async () => {
    expect(await stepFor(jobs, guest)).toEqual({ step: { page: jobs }, reads: 0 })
    expect(await stepFor(signIn, guest)).toEqual({ step: { page: signIn }, reads: 0 })
  })

  test('has a visitor, a guest and an API key sign in first on the two pages, and reads nothing', async () => {
    const working = { ...herKey, standing: { kind: 'one', id: 'o-1', role: 'owner' } } as const
    for (const reader of [undefined, guest, herKey, working]) {
      expect(await stepFor(choose, reader)).toEqual({
        step: { page: choose, backTo: '/choose-organization' },
        reads: 0,
      })
      expect(await stepFor(open, reader)).toEqual({
        step: { page: open, backTo: '/open-organization' },
        reads: 0,
      })
    }
  })

  test('brings her back to the page with the way back it carried, judged', async () => {
    expect(await backTo('/jobs?view=week')).toBe(
      '/choose-organization?callbackURL=%2Fjobs%3Fview%3Dweek'
    )
    expect(await backTo('/jobs', '/choose-organization?closed=x')).toBe(
      '/choose-organization?callbackURL=%2Fjobs'
    )
    expect(await backTo('https://elsewhere.example/jobs')).toBe('/choose-organization')
    expect(await backTo('/open-organization')).toBe('/choose-organization')
  })

  test('answers an API key as its holder on any other page, one the app draws at their address included', async () => {
    expect(await stepFor(jobs, herKey)).toEqual(await stepFor(jobs, ada))
    const own = { name: 'own', path: '/choose-organization', access: 'authenticated' }
    const drawnByTheApp = own as unknown as Page
    expect(await stepFor(drawnByTheApp, herKey)).toEqual({
      step: { page: drawnByTheApp },
      reads: 0,
    })
  })

  test('marks an organisation she may choose with the letters its switcher draws', async () => {
    const name = 'The Whitlock and Daughters Heritage Joinery Company of North Yorkshire'
    const { step } = await stepFor(choose, ada, {
      memberships: [{ id: 'o-1', name, role: 'owner' }],
    })
    expect(JSON.stringify(step)).toContain('"initials":"TW"')
  })

  test('leaves a visitor to the access rule of any other page', async () => {
    expect(await stepFor(jobs, undefined)).toEqual({ step: { page: jobs }, reads: 0 })
  })

  test('asks for a confirmed address only when nothing else keeps her from opening one', async () => {
    expect(await titleFor(['admin'])).toBe('You do not belong to an organisation yet')
    expect(await titleFor(['admin', 'organization:owner'])).not.toBe(
      'You do not belong to an organisation yet'
    )
  })

  test('tells an administrator without her passkey to sign in with it, instead of whom to ask', async () => {
    const [title, intro, none, how] = PASSKEY_WORDS
    const told = { title, said: [title, intro, none, how] }
    expect(await readOnOpening({ role: 'admin' })).toEqual(told)
    // Signing up opens one there, but its record needs a value staff alone may give.
    const staffCompletes = askingPasskey(opening(['admin']))
    for (const emailVerified of [true, false]) {
      expect(
        await readOnOpening({ role: 'admin', emailVerified }, { app: staffCompletes })
      ).toEqual(told)
    }
  })

  test('says it beside the form, and beside the address to confirm', async () => {
    const [, , , , beside] = PASSKEY_WORDS
    expect(await readOnOpening({ role: 'admin' }, { opening: 'allowed' })).toEqual({
      title: 'Open your organisation',
      said: [beside],
    })
    const confirming = { app: askingPasskey(opening(['admin', 'organization:owner'])) }
    expect(await readOnOpening({ role: 'admin', emailVerified: false }, confirming)).toEqual({
      title: 'Confirm your address first',
      said: [beside],
    })
  })

  test('says nothing of a passkey to anybody else', async () => {
    const asking = { title: 'You do not belong to an organisation yet', said: [] }
    expect(await readOnOpening({ role: 'member' })).toEqual(asking)
    expect(await readOnOpening({ role: 'admin', signInMethod: 'passkey' })).toEqual(asking)
    expect(await readOnOpening({ role: 'admin' }, { app })).toEqual(asking)
    // She belongs to one already, and may open another.
    const memberships = [{ id: 'o-1', name: 'Larkfield', role: 'owner' }] as const
    expect(await readOnOpening({ role: 'admin' }, { memberships, opening: 'allowed' })).toEqual({
      title: 'Open your organisation',
      said: [],
    })
  })
})
