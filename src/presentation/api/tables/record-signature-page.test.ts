/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  SignaturePads,
  SignaturePadsReadError,
  type PadsAsked,
} from '@/application/ports/services/signature-pads'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { statementDigest } from '@/domain/models/app/signatures/signature-capture-service'
import { statementsShownOn } from './record-signature-page'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Context } from 'hono'

const pad = (statement: string, rest: object = {}) => ({
  ...{ type: 'signature-pad', field: 'client_signature', statement },
  ...rest,
})

const page = (name: string, components: readonly unknown[], rest: object = {}) => ({
  ...{ name, path: `/${name}/:id`, components },
  ...rest,
})

const appWith = (parts: object): App =>
  ({ name: 'quotes', auth: { roles: [{ name: 'office' }] }, ...parts }) as unknown as App

const claude: SessionInfo = { userId: 'claude', role: 'member' }

/** The statements of the pads left in `tree`, as the page would draw them. */
const statementsIn = (tree: unknown): readonly string[] => {
  if (Array.isArray(tree)) return tree.flatMap(statementsIn)
  if (typeof tree !== 'object' || tree === null) return []
  const { type, statement } = tree as { readonly type?: unknown; readonly statement?: string }
  return type === 'signature-pad'
    ? [statement ?? '']
    : Object.values(tree).flatMap((value) => statementsIn(value))
}

/** Who Claude is for one case: his own role, those assigned to him, the pages still locked. */
interface Signer {
  readonly role?: string
  readonly roles?: string[]
  readonly locked?: string[]
  readonly standing?: SessionInfo['standing']
  /** Whose session the router reads; `none` when it cannot be read. */
  readonly reads?: string
  /** The statement he read, when it matters which. */
  readonly read?: string
  /** The page whose reading fails. */
  readonly broken?: string
}

/** What one reading asked of the server: his session, his assignment roles, and the pages read. */
interface Reads {
  readonly session: number
  readonly roles: number
  readonly pages: readonly PadsAsked[]
}

/** The statements Claude may sign from the page he names, and what it took to know. */
const signingFrom = async (
  app: App,
  name: string,
  { role = claude.role, roles = [], locked = [], standing, ...rest }: Signer = {}
): Promise<{ readonly statements: readonly string[] | undefined; readonly reads: Reads }> => {
  const reads = { session: 0, roles: 0, pages: [] as PadsAsked[] }
  const c = { req: { raw: new Request('http://localhost/') } } as unknown as Context
  const doors = {
    getSession: async () => {
      reads.session += 1
      if (rest.reads === 'none') throw new Error('unreadable')
      const userId = rest.reads ?? claude.userId
      return { userId, role, ...(standing === undefined ? {} : { standing }) }
    },
    isPageUnlocked: (_c: Context, _app: App, asked: Page) => !locked.includes(String(asked.path)),
    padReader: () => ({}),
  }
  const signed = {
    ...{ page: name, table: 'quotes', recordId: '100', field: 'client_signature' },
    statementDigest: statementDigest(rest.read ?? 'Nothing he read.'),
  }
  const statements = await Effect.runPromise(
    statementsShownOn(c, app, signed, { doors, userId: 'claude' }).pipe(
      Effect.provideService(SignaturePads, {
        statementsDrawn: (asked) => {
          reads.pages.push(asked)
          return asked.page.path === rest.broken
            ? Effect.fail(new SignaturePadsReadError({ cause: new Error('unreadable') }))
            : Effect.succeed(statementsIn(asked.page.components))
        },
      }),
      Effect.provideService(DataSourceRepository, {
        fetchUserAccessRoles: () => {
          reads.roles += 1
          return Effect.succeed(roles)
        },
      } as unknown as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { statements, reads }
}

const statementsFrom = async (...asked: Parameters<typeof signingFrom>) =>
  (await signingFrom(...asked)).statements

describe('the statements a person may sign from the page she names', () => {
  test('are those the page draws for him on the record he signs', async () => {
    const app = appWith({ pages: [page('approve', [pad('I approve.')])] })
    const { statements, reads } = await signingFrom(app, 'approve', { roles: ['office'] })
    expect(statements).toEqual(['I approve.'])
    expect(reads).toMatchObject({ session: 1, roles: 1 })
    expect(reads.pages[0]?.signed).toMatchObject({ table: 'quotes', recordId: '100' })
    expect(reads.pages[0]?.reader.session?.effectiveRoles).toEqual(['member', 'office'])
  })

  test('are of no page the app does not declare, with nothing read', async () => {
    const app = appWith({ pages: [page('approve', [pad('I approve.')])] })
    expect(await signingFrom(app, 'nowhere')).toEqual({
      statements: undefined,
      reads: { session: 0, roles: 0, pages: [] },
    })
  })

  test('are none when who signs cannot be read, or is another person', async () => {
    const pages = [page('approve', [pad('I approve.')]), page('inside', [], { access: ['member'] })]
    const app = appWith({ pages })
    for (const reads of ['none', 'paul']) {
      expect(await statementsFrom(app, 'approve', { reads })).toEqual([])
      expect(await statementsFrom(app, 'inside', { reads })).toBeUndefined()
    }
  })

  test('are read no further than the one he read, a page that cannot be read giving none', async () => {
    const pages = ['/a/:id', '/b/:id', '/c/:id'].map((path) =>
      page('approve', [pad(`I approve ${path}.`)], { path })
    )
    const asked = { broken: '/a/:id', read: 'I approve /b/:id.' }
    const { statements, reads } = await signingFrom(appWith({ pages }), 'approve', asked)
    expect(statements).toEqual(['I approve /b/:id.'])
    expect(reads.pages.map(({ page: read }) => read.path)).toEqual(['/a/:id', '/b/:id'])
  })

  test('are those of every page of that name she may open, and of no other', async () => {
    const pages = [
      page('approve', [pad('For the office.')], { path: '/office/:id', access: ['office'] }),
      page('approve', [pad('Behind a password.')], { path: '/locked/:id' }),
      page('approve', [pad('I approve.')], { path: '/client/:id' }),
    ]
    const app = appWith({ pages })
    expect(await statementsFrom(app, 'approve', { locked: ['/locked/:id'] })).toEqual([
      'I approve.',
    ])
    expect(await statementsFrom(app, 'approve', { roles: ['office'] })).toEqual([
      'For the office.',
      'Behind a password.',
      'I approve.',
    ])
  })

  test('take in the templates the page places, nested ones and their variables included', async () => {
    const app = appWith({
      components: [
        { name: 'sign-block', type: 'section', children: [{ component: 'sign-pad' }] },
        { name: 'sign-pad', ...pad('I approve this quote.') },
        { name: 'worded', ...pad('$text') },
        { name: 'office-pad', ...pad('For the office.') },
      ],
      pages: [
        page('approve', [
          { type: 'section', children: [{ component: 'sign-block' }] },
          { $ref: 'worded', vars: { text: 'I accept.' } },
        ]),
        page('office', [{ component: 'office-pad' }], { access: ['office'] }),
      ],
    })
    expect(await statementsFrom(app, 'approve')).toEqual(['I approve this quote.', 'I accept.'])
    expect(await statementsFrom(app, 'office')).toBeUndefined()
    expect(await statementsFrom(app, 'office', { roles: ['office'] })).toEqual(['For the office.'])
  })

  test('are none from a signing page of a flow, nor beside a form she may not see', async () => {
    const app = appWith({
      signatures: [{ name: 'contract', surface: { page: 'sign' } }],
      forms: [{ name: 'internal', access: { require: ['office'] } }],
      pages: [
        page('sign', [pad('Through a link.')]),
        page('mixed', [{ type: 'form', formRef: 'internal' }, pad('Beside a form.')]),
      ],
    })
    expect(await statementsFrom(app, 'sign')).toBeUndefined()
    expect(await statementsFrom(app, 'mixed')).toBeUndefined()
    expect(await statementsFrom(app, 'mixed', { role: 'office' })).toEqual(['Beside a form.'])
  })

  test('leave out a pad the page does not draw for her, whichever block hides it', async () => {
    const officeOnly = { visibility: { roles: ['office'] } }
    const app = appWith({
      pages: [
        page('approve', [
          pad('I approve.'),
          pad('For the office.', officeOnly),
          { type: 'section', ...officeOnly, children: [pad('In a block of the office.')] },
          pad('For a visitor.', { visibility: { when: 'unauthenticated' } }),
          pad('For whoever is signed in.', { visibility: { when: 'authenticated' } }),
        ]),
      ],
    })
    expect(await statementsFrom(app, 'approve')).toEqual([
      'I approve.',
      'For whoever is signed in.',
    ])
    expect(await statementsFrom(app, 'approve', { roles: ['office'] })).toEqual([
      'I approve.',
      'For the office.',
      'In a block of the office.',
      'For whoever is signed in.',
    ])
  })

  test('are none from a page he is sent from to choose an organisation', async () => {
    const app = appWith({
      auth: { organizations: {} },
      tables: [{ name: 'quotes', fields: [] }],
      pages: [
        page('approve', [pad('I approve.'), { type: 'list', table: 'quotes' }], {
          access: 'authenticated',
        }),
        page('charter', [pad('I have read it.')], { access: 'authenticated' }),
      ],
    })
    const none = { standing: { kind: 'none' } } as const
    expect(await statementsFrom(app, 'approve', none)).toBeUndefined()
    expect(await statementsFrom(app, 'charter', none)).toEqual(['I have read it.'])
    const one = { standing: { kind: 'one', id: 'quay', role: 'member' } } as const
    expect(await statementsFrom(app, 'approve', one)).toEqual(['I approve.'])
  })

  test('leave the address and the record for the page to judge as it is read', async () => {
    const app = appWith({
      pages: [
        page(
          'approve',
          [
            pad('On the second tab.', { visibility: { query: { name: 'tab', eq: 'sign' } } }),
            pad('Once sent.', { visibility: { record: { field: 'status', eq: 'sent' } } }),
          ],
          { query: { tab: { enum: ['read', 'sign'], default: 'read' } } }
        ),
      ],
    })
    expect(await statementsFrom(app, 'approve')).toEqual(['On the second tab.', 'Once sent.'])
  })
})
