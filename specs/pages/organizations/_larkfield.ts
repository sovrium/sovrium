/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { updateRows, type SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { AppEncoded } from '@/domain/models/app'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'
import type { AddedPerson, ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request } from '@playwright/test'

/**
 * What the specs of the four organisation blocks share: the app that places
 * them, its people, and how a spec finds a block on a page.
 *
 * ## The app
 *
 * Larkfield Jobs, a planner sold to joineries. A page carries the sidebar with
 * the switcher at its head, and `/people`, `/settings` and `/api-keys` one block
 * each. `/desk` carries the three and is open to everyone; `/help` places none.
 * `/` is where a sign-in lands.
 *
 * ## What a spec finds a block by
 *
 * By what its reader finds it by: the host names the type
 * (`data-component-type`), and everything inside is a role and a name taken
 * from the "Words" table of the story. Nothing here asks for a class, a tag or
 * a test id of the block's own, so its drawing stays free.
 */

/** The four blocks. */
export type OrganizationBlock =
  | 'organization-switcher'
  | 'organization-people'
  | 'organization-settings'
  | 'organization-api-keys'

/** A block where it stands on a page, or inside a part of it. */
export const blockOn = (scope: Page | Locator, type: OrganizationBlock): Locator =>
  scope.locator(`[data-component-type="${type}"]`)

const OWNER = 'organization:owner'
const MEMBER = 'organization:member'

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/** A heading of a page, and how a spec knows it is on it. */
const heading = (content: string) => ({ type: 'text', element: 'h1', content })

/** The blocks the page open to everyone carries, beside the switcher. */
const ON_THE_DESK = [
  'organization-people',
  'organization-settings',
  'organization-api-keys',
] as const satisfies readonly OrganizationBlock[]

/** What a spec changes of the app. */
export interface LarkfieldChange {
  /** Who may open an organisation. Default: staff. */
  readonly creation?: 'staff' | 'sign-up' | 'members'
  /** The app in French, each engine word given here replaced. */
  readonly french?: Readonly<Record<string, string>>
  /** Leave the switcher, and the page of a block, out of the app. */
  readonly without?: readonly OrganizationBlock[]
  /** Visitors may start as guests. */
  readonly guests?: boolean
  /** The only domains an address of the app may be of. */
  readonly accepts?: readonly string[]
}

/** A button of the app that asks for the deletion of its reader's account. */
const deletionButton = (label: string, url: string) => ({
  type: 'button' as const,
  props: { label },
  action: { type: 'fetch' as const, url, method: 'POST' as const, body: { confirm: true } },
})

/** The planner, its pages placing the blocks. */
export const larkfield = (change: LarkfieldChange = {}): AppEncoded => {
  const { creation, french, without = [], guests = false, accepts } = change
  const lang = french === undefined ? 'en-GB' : 'fr-FR'
  const places = (type: OrganizationBlock) => !without.includes(type)
  const switcher = places('organization-switcher') ? [{ type: 'organization-switcher' }] : []
  const nav = {
    type: 'sidebar',
    props: { 'data-testid': 'sidebar' },
    children: [
      ...switcher,
      { type: 'link', content: 'Jobs', props: { href: '/jobs' } },
      {
        type: 'link',
        content: 'Settings',
        props: { href: '/settings' },
        visibility: { roles: [OWNER] },
      },
    ],
  }
  const page = (
    name: string,
    access: unknown,
    components: readonly unknown[],
    extra: Readonly<Record<string, unknown>> = {}
  ) => ({
    id: name,
    name,
    path: `/${name}`,
    meta: { lang, title: `Larkfield ${name}`, description: `The ${name} page of the planner` },
    ...(access === undefined ? {} : { access }),
    components: [nav, ...components],
    ...extra,
  })
  const blockPage = (
    name: string,
    role: string,
    type: OrganizationBlock
  ): readonly ReturnType<typeof page>[] =>
    places(type) ? [page(name, { require: [role] }, [{ type }])] : []

  return {
    name: 'larkfield-jobs',
    auth: {
      strategies: [
        { type: 'emailAndPassword' },
        ...(guests ? [{ type: 'anonymous', role: 'guest' }] : []),
      ],
      ...(guests ? { roles: [{ name: 'guest', level: 5 }] } : {}),
      allowSignUp: true,
      ...(accepts === undefined ? {} : { allowedEmailDomains: accepts }),
      apiKeys: true,
      organizations: creation === undefined ? {} : { creation },
    },
    ...(french === undefined
      ? {}
      : {
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            translations: { fr: french },
          },
        }),
    tables: [
      {
        id: 1,
        name: 'jobs',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: SIGNED_IN,
      },
      {
        id: 2,
        name: 'invoices',
        fields: [{ id: 1, name: 'number', type: 'single-line-text' }],
        permissions: { ...SIGNED_IN, read: [OWNER] },
      },
    ],
    pages: [
      {
        ...page('home', undefined, [
          {
            type: 'container',
            props: { 'data-testid': 'phone-header' },
            children: [...switcher],
          },
          heading('Today at Larkfield'),
        ]),
        path: '/',
      },
      page('jobs', 'authenticated', [
        heading('Every job'),
        {
          type: 'list',
          props: { 'data-testid': 'jobs' },
          dataSource: { table: 'jobs' },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ]),
      {
        ...page('job', 'authenticated', [heading('$record.title')], {
          dataSource: { table: 'jobs', mode: 'single', param: 'id' },
        }),
        path: '/jobs/:id',
      },
      page('rates', { require: [OWNER] }, [heading('What we charge')]),
      page('help', undefined, [], { components: [heading('How the planner works')] }),
      // Open to everyone, so that nobody is sent away from it: what a block
      // draws there is what it draws for that reader.
      page('desk', undefined, [
        heading('The front desk'),
        ...ON_THE_DESK.filter(places).map((type) => ({ type })),
      ]),
      page('account', 'authenticated', [
        heading('Your account'),
        // The two doors an app deletes an account by: in some days, or by a mailed link.
        deletionButton('Delete my account', '/api/account/delete'),
        deletionButton('Delete my account now', '/api/auth/delete-user'),
      ]),
      ...blockPage('people', MEMBER, 'organization-people'),
      ...blockPage('settings', OWNER, 'organization-settings'),
      ...blockPage('api-keys', MEMBER, 'organization-api-keys'),
      // Its own pages at the two addresses a person is sent to, so that these
      // specs prove where a block leads and not what the engine draws there.
      page('choose-organization', undefined, [], {
        components: [...switcher, heading('Pick a workshop')],
      }),
      page('open-organization', undefined, [], { components: [heading('Name your workshop')] }),
    ],
  } as unknown as AppEncoded
}

/** An app of one page, `today`, serving organisations or not: for what the config is refused for. */
export const onePage = (auth: object, components: readonly unknown[]): AppEncoded =>
  ({
    name: 'larkfield-jobs',
    auth: { strategies: [{ type: 'emailAndPassword' }], ...auth },
    pages: [{ name: 'today', path: '/', components }],
  }) as unknown as AppEncoded

// ─── Its people ─────────────────────────────────────────────────────────────

/** What a criterion is given: the scene, and the database behind it. */
export interface Desk {
  readonly scene: TenantScene
  readonly executeQuery: ExecuteQueryFn
}

/** Write one engine row's columns, which must exist. */
export const setRow = async (
  { scene, executeQuery }: Desk,
  table: string,
  id: string,
  change: Readonly<Record<string, unknown>>
): Promise<void> => {
  const { sql, params } = updateRows(scene.dialect, table, change, { id })
  expect((await executeQuery(sql, [...params])).rowCount, `${table} ${id}`).toBe(1)
}

/** A person with an account and a name of her own. */
export const person = async (
  desk: Desk,
  label: string,
  name: string,
  options?: AddedPerson
): Promise<ScenePerson> => {
  const added = await desk.scene.addPerson(label, options)
  await setRow(desk, 'auth.user', added.userId, { name })
  // Kept as a view of the scene's own: `request` moves with a restart.
  return Object.create(added, { name: { value: name, enumerable: true } }) as ScenePerson
}

/** One organisation with its people, each of them working in it. */
export const workshop = async (
  { scene }: Desk,
  name: string,
  people: readonly (readonly [ScenePerson, OrganizationRole])[]
): Promise<SceneOrganization> => {
  const organization = await scene.createOrganization(name, people)
  for (const [member] of people) await scene.workIn(member, organization)
  return organization
}

/** Open a page as a person. */
export const openAs = async (
  { scene }: Desk,
  page: Page,
  reader: ScenePerson | undefined,
  path: string
): Promise<void> => {
  await scene.showPageAs(reader)
  const answer = await page.goto(path)
  expect(answer?.status(), `${reader?.name ?? 'a visitor'} opens ${path}`).toBe(200)
}

// ─── What a reader presses ───────────────────────────────────────────────────

/** The dialog open on the page, a question or a form. */
export const dialogOn = (page: Page): Locator =>
  page.locator('[role="dialog"], [role="alertdialog"]')

/** Choose in a field of a dialog that offers a list. */
export const pick = async (page: Page, field: string, option: string): Promise<void> => {
  await dialogOn(page).getByRole('combobox', { name: field }).click()
  await page.getByRole('option', { name: option }).click()
}

/** The lines of a block's table, its heading left out. */
export const linesOf = (block: Locator): Locator =>
  block.getByRole('row').filter({ hasNot: block.page().getByRole('columnheader') })

// ─── What a page asks for ───────────────────────────────────────────────────

/** What the page asked of the server since `recordAsked` was called. */
export interface Asked {
  /** The documents loaded, by path: a `goto` is one of them. */
  readonly documents: () => readonly string[]
  /** The requests sent to the API, by method and path. */
  readonly api: () => readonly string[]
  readonly stop: () => void
}

/** Record what a page asks for from now on. */
export const recordAsked = (page: Page): Asked => {
  const documents: string[] = []
  const api: string[] = []
  const note = (request: Request) => {
    const { pathname } = new URL(request.url())
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(pathname)
    } else if (pathname.startsWith('/api/')) {
      api.push(`${request.method()} ${pathname}`)
    }
  }
  page.on('request', note)
  return {
    documents: () => [...documents],
    api: () => [...api],
    stop: () => page.off('request', note),
  }
}
