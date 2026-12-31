/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { credentialsOf, expectAccepted, expectRefused } from '@/specs/helpers/two-organizations'
import {
  heldSourceAutomation,
  startHeldSource,
  type HeldSource,
} from '../data-loading/_held-source'
import {
  blockOn,
  dialogOn,
  larkfield,
  linesOf,
  onePage,
  openAs,
  person,
  pick,
  recordAsked,
  setRow,
  workshop,
  type Desk,
} from './_larkfield'
import type { ApiKeyScope } from '@/domain/models/api/auth/api-keys'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, SceneOrganization } from '@/specs/fixtures/organizations'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the `organization-api-keys` block: the keys that work in the
 * organisation its reader works in, every one for an owner and her own for a
 * member, made and revoked from the page.
 *
 * Source story: docs/user-stories/as-developer/pages/organizations/api-keys.md
 *   → US-PAGES-ORGANIZATIONS-API-KEYS
 * Decision: DEC-2065 (points 1 to 6, 20; Amendment 1, point 7)
 * Wire contract: src/domain/models/api/auth/organization-surfaces/organization-blocks.ts
 *
 * What a key reaches is proved by
 * `specs/authentication/scoped-api-keys.spec.ts` and
 * `specs/tables/permissions/organization-key.spec.ts`; here a key is used only
 * to show that the page made it, limited it or ended it.
 *
 * Each criterion casts its own people, so the regression runs them on one
 * server and boots again for the pages answered in pieces (-016, -017) and for an
 * app in French (-013): three boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const KEYS = 'organization-api-keys'
const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'

// ─── What the criteria share ────────────────────────────────────────────────

const keysOn = (page: Page): Locator => blockOn(page, KEYS)

const lineOf = (page: Page, name: string): Locator =>
  linesOf(keysOn(page)).filter({ hasText: name })

const press = (place: Locator, button: string): Promise<void> =>
  place.getByRole('button', { name: button, exact: true }).click()

interface MintedKey {
  readonly id: string
  readonly key: string
}

/** A key a person made from a program, under a name. */
const mint = async (
  holder: ScenePerson,
  name: string,
  { id }: SceneOrganization,
  scope: Omit<ApiKeyScope, 'organization'> = {}
): Promise<MintedKey> => {
  const made = await holder.request.post('/api/auth/api-key/create', {
    data: { name, scope: { ...scope, organization: id } },
  })
  expect(made.status(), await made.text()).toBe(200)
  const { id: keyId, key } = (await made.json()) as MintedKey
  return { id: keyId, key }
}

/** The keys an account holds, by name, wherever they work. */
const namesHeldBy = async (holder: ScenePerson): Promise<readonly string[]> => {
  const answer = await holder.request.get('/api/auth/api-key/list')
  expect(answer.status(), await answer.text()).toBe(200)
  const { apiKeys } = (await answer.json()) as { readonly apiKeys: readonly { name: string }[] }
  return apiKeys.map(({ name }) => name).toSorted()
}

/** What a request carrying the key is answered. */
const withKey = ({ scene }: Desk, key: string) => {
  const headers = { 'x-api-key': key }
  const jobs = '/api/tables/jobs/records'
  return {
    jobs: async () => (await scene.visitor.get(jobs, { headers })).text(),
    read: async () => (await scene.visitor.get(jobs, { headers })).status(),
    file: async (title: string) =>
      (await scene.visitor.post(jobs, { headers, data: { fields: { title } } })).status(),
  }
}

interface Joinery {
  readonly priya: ScenePerson
  readonly theo: ScenePerson
  readonly larkfield: SceneOrganization
  readonly moorside: SceneOrganization
}

/** Larkfield, owned by Priya, with Theo; and Moorside, of the two as well. Both work in Larkfield. */
const joinery = async (desk: Desk, label: string): Promise<Joinery> => {
  const priya = await person(desk, `priya-${label}`, 'Priya Nair')
  const theo = await person(desk, `theo-${label}`, 'Theo Marsh')
  const people = [
    [priya, 'owner'],
    [theo, 'member'],
  ] as const
  const moorside = await workshop(desk, MOORSIDE, people)
  return { priya, theo, larkfield: await workshop(desk, LARKFIELD, people), moorside }
}

/** The new key, as the dialog shows it once: in its text or in a field to copy from. */
const keyShown = async (page: Page): Promise<string> => {
  const dialog = dialogOn(page)
  const read = () =>
    dialog.evaluate((node) =>
      [
        (node as HTMLElement).innerText,
        ...[...node.querySelectorAll('input, textarea')].map(
          (field) => (field as HTMLInputElement).value
        ),
      ]
        .join('\n')
        .match(/[\w-]{32,}/)
        ?.at(0)
    )
  await expect.poll(read, { message: 'the dialog shows the new key' }).toBeDefined()
  return (await read()) ?? ''
}

/** Make a key from the page; answers it. */
const makeKey = async (page: Page, name: string, mayDo?: string): Promise<string> => {
  await press(keysOn(page), 'Create a key')
  await dialogOn(page).getByRole('textbox', { name: 'Name' }).fill(name)
  if (mayDo !== undefined) await pick(page, 'May do', mayDo)
  await press(dialogOn(page), 'Create the key')
  return keyShown(page)
}

/** Everything the page holds, what its fields hold included. */
const pageHolds = async (page: Page): Promise<string> => {
  const values = await page.evaluate(() =>
    [...document.querySelectorAll('input, textarea')].map(
      (field) => (field as HTMLInputElement).value
    )
  )
  return `${await page.content()}\n${values.join('\n')}`
}

const closeDialog = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape')
  await expect(dialogOn(page)).toHaveCount(0)
}

// ─── The list ───────────────────────────────────────────────────────────────

/** -001 */
const expectEveryKeyListed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization, moorside } = await joinery(desk, 'list')
  const night = await mint(theo, 'Night report', organization, { access: 'read' })
  const phone = await mint(priya, 'Phone export', organization)
  const elsewhere = await mint(theo, 'Moorside stock count', moorside)
  await setRow(desk, 'auth.api_key', night.id, { created_at: new Date('2025-03-14T12:00:00Z') })
  expect(await withKey(desk, phone.key).read()).toBe(200)

  await openAs(desk, page, priya, '/api-keys')

  const block = keysOn(page)
  await expect(block).toContainText(`Every key that works in ${LARKFIELD}, whoever holds it.`)
  for (const column of ['Name', 'Held by', 'May do', 'Created', 'Last used']) {
    await expect(block.getByRole('columnheader', { name: column })).toBeVisible()
  }
  await expect(linesOf(block)).toHaveCount(2)
  await expect(lineOf(page, 'Night report')).toContainText('Theo Marsh')
  await expect(lineOf(page, 'Night report')).toContainText('Read only')
  await expect(lineOf(page, 'Night report').getByRole('cell').nth(3)).toHaveText(/14.*2025/)
  await expect(lineOf(page, 'Night report').getByRole('cell').nth(4)).toHaveText('Never')
  await expect(lineOf(page, 'Phone export')).toContainText('Priya Nair')
  await expect(lineOf(page, 'Phone export').getByRole('cell').nth(4)).not.toHaveText('Never')
  const html = await page.content()
  expect(html).not.toContain('Moorside stock count')
  for (const { key } of [night, phone, elsewhere]) expect(html).not.toContain(key)
}

/** -002 */
const expectHerOwnListed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization, moorside } = await joinery(desk, 'mine')
  await mint(theo, 'Night report', organization)
  await mint(priya, 'Phone export', organization)
  await mint(theo, 'Moorside stock count', moorside)

  await openAs(desk, page, theo, '/api-keys')

  const block = keysOn(page)
  await expect(block).toContainText(`Your API keys in ${LARKFIELD}`)
  await expect(block).toContainText(
    'A key works only in the organisation it was made in. Change organisation to see your other keys.'
  )
  await expect(linesOf(block)).toHaveCount(1)
  await expect(lineOf(page, 'Night report')).toBeVisible()
  await expect(block.getByRole('columnheader', { name: 'Held by' })).toHaveCount(0)
  const html = await page.content()
  expect(html).not.toContain('Phone export')
  expect(html).not.toContain('Moorside stock count')
}

/** -003 */
const expectLimitsSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'limits')
  const job = await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, organization)
  await mint(theo, 'Night report', organization, { access: 'read' })
  await mint(theo, 'Staircase tracker', organization, {
    records: { table: 'jobs', ids: [String(job)] },
  })
  await mint(theo, 'Phone export', organization)
  await mint(theo, 'Assistant', organization, { surfaces: ['mcp'] })
  await mint(theo, 'Stock mirror', organization, { access: 'read', surfaces: ['api'] })

  await openAs(desk, page, priya, '/api-keys')
  await expect(lineOf(page, 'Assistant')).toContainText('Everything they can do, through MCP only')
  await expect(lineOf(page, 'Stock mirror')).toContainText('Read only, through the API only')
  await expect(lineOf(page, 'Phone export')).not.toContainText('through')
  await expect(lineOf(page, 'Night report')).toContainText('Read only')
  await expect(lineOf(page, 'Staircase tracker')).toContainText('jobs')
  await expect(lineOf(page, 'Staircase tracker')).not.toContainText('Everything')
  await expect(lineOf(page, 'Phone export')).toContainText('Everything they can do')

  await openAs(desk, page, theo, '/api-keys')
  await expect(lineOf(page, 'Night report')).toContainText('Read only')
  await expect(lineOf(page, 'Phone export')).toContainText('Everything you can do')
}

/** -009 */
const expectUnnamedByAddress = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'unnamed')
  const unnamed = await person(desk, 'nobody-unnamed', '')
  await desk.scene.addMember(organization, unnamed, 'member')
  await mint(unnamed, 'Till sync', organization)

  await openAs(desk, page, priya, '/api-keys')

  await expect(lineOf(page, 'Till sync').getByRole('cell').nth(1)).toContainText(unnamed.email)
}

/** -011 */
const expectNothingDrawn = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, larkfield: organization } = await joinery(desk, 'nobody')
  const ruth = await person(desk, 'ruth-nobody', 'Ruth Adeyemi', { appRole: 'admin' })
  await mint(theo, 'Night report', organization)

  await openAs(desk, page, theo, '/desk')
  await expect(lineOf(page, 'Night report')).toBeVisible()

  const expectNoKeys = async (reader: string) => {
    await expect(page.getByRole('heading', { name: 'The front desk' }), reader).toBeVisible()
    await expect(keysOn(page), reader).toHaveCount(0)
    expect(await page.content(), reader).not.toContain('Night report')
  }
  await openAs(desk, page, undefined, '/desk')
  await expectNoKeys('a visitor')

  await openAs(desk, page, ruth, '/desk')
  await expectNoKeys('staff working in none')

  await desk.scene.showPageAs(undefined)
  const started = await page.request.post('/api/auth/sign-in/anonymous')
  expect(started.status(), await started.text()).toBe(200)
  await page.goto('/desk')
  await expectNoKeys('a guest')
}

/** What the four blocks say of the two workshops, by the name of each fact. */
const wordsOfTheBlocks = (colleague: ScenePerson) => ({
  'the switcher': 'data-component-type="organization-switcher"',
  'the people': 'data-component-type="organization-people"',
  'the settings': 'data-component-type="organization-settings"',
  'the API keys': 'data-component-type="organization-api-keys"',
  'the organisation she works in': LARKFIELD,
  'her other organisation': MOORSIDE,
  'the address of a colleague': colleague.email,
  'the name of a colleague': colleague.name,
  'the key of a colleague': 'Till sync',
  'a key of her own': 'Phone export',
})

/** Which of those facts an answer says. */
const saidOf =
  (facts: Readonly<Record<string, string>>) =>
  (html: string): readonly string[] =>
    Object.entries(facts).flatMap(([fact, words]) => (html.includes(words) ? [fact] : []))

/** -015 */
const expectNothingForAKey = async (desk: Desk): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'opened')
  await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, organization)
  const phone = await mint(priya, 'Phone export', organization)
  const night = await mint(priya, 'Night report', organization, { access: 'read' })
  const old = await mint(priya, 'Old scanner', organization)
  // A key as it was kept from before the app served organisations: it names none of her two.
  await setRow(desk, 'auth.api_key', old.id, { organization_id: null, scope: null })
  await mint(theo, 'Till sync', organization)

  const facts = { ...wordsOfTheBlocks(theo), 'her other key': 'Night report' }
  const all = Object.keys(facts)
  const saidIn = saidOf(facts)

  // Signed in, she reads them all there; so does the answer her navigation is sent.
  const part = { 'X-Sovrium-Partial': 'content' }
  const hers = await priya.request.get('/desk')
  expect(hers.status()).toBe(200)
  expect(saidIn(await hers.text()), 'signed in').toEqual(all)
  const herPart = await priya.request.get('/desk', { headers: part })
  expect(herPart.headers()['x-sovrium-partial'], 'the part of the page alone').toBeDefined()
  expect(saidIn(await herPart.text()), 'signed in, by a navigation').toContain('the people')

  // Either key opens the same page, whole and as a navigation asks for it, and
  // the old one opens a page that needs no organisation.
  const asked = [
    ['an unlimited key', phone.key, '/desk', {}, 'The front desk'],
    ['a read-only key', night.key, '/desk', {}, 'The front desk'],
    ['a key, by a navigation', phone.key, '/desk', part, 'The front desk'],
    ['a key naming none of her two', old.key, '/', {}, 'Today at Larkfield'],
    ['a key, on the records', phone.key, '/jobs', {}, 'Oak staircase'],
    ['a read-only key, on the records', night.key, '/jobs', {}, 'Oak staircase'],
  ] as const
  const said: Record<string, readonly string[]> = {}
  for (const [which, key, path, headers, content] of asked) {
    const answer = await desk.scene.visitor.get(path, { headers: { ...headers, 'x-api-key': key } })
    expect(answer.status(), which).toBe(200)
    const html = await answer.text()
    // The rest of the page and its records answer the key.
    expect(html, which).toContain(content)
    said[which] = saidIn(html)
  }
  // What the settings block downloads answers her, and neither key.
  const whole = `/api/organizations/${organization.id}/export`
  for (const { key } of [phone, night]) {
    const answer = await desk.scene.visitor.get(whole, { headers: { 'x-api-key': key } })
    expect(answer.status(), 'the download, by a key').toBe(404)
  }
  expect((await priya.request.get(whole)).status(), 'the download, signed in').toBe(200)

  // Asked again by herself after her keys, the page still says all of it.
  const again = await priya.request.get('/desk')
  expect(saidIn(await again.text()), 'signed in, after her keys').toEqual(all)

  expect(said, 'what a page opened with a key says of her organisations').toEqual(
    Object.fromEntries(asked.map(([which]) => [which, []]))
  )
}

/** The four blocks, as a page places them. */
const FOUR_BLOCKS = [
  { type: 'organization-switcher' },
  { type: 'organization-people' },
  { type: 'organization-settings' },
  { type: 'organization-api-keys' },
] as const

const DELIVERIES = 'Next week: 3 deliveries'

/** A page of the planner, open to everyone, and nothing around its components. */
const opened = (name: string, components: readonly unknown[], extra: object = {}) => ({
  id: name,
  name,
  path: `/${name}`,
  meta: { lang: 'en-GB', title: `Larkfield ${name}`, description: `The ${name} page` },
  components: [{ type: 'text', element: 'h1', content: `Larkfield ${name}` }, ...components],
  ...extra,
})

/** The list of the jobs, `inEach` standing in every one of them. */
const jobsWith = (inEach: readonly unknown[]) => ({
  type: 'list',
  dataSource: { table: 'jobs' },
  children: [{ type: 'text', content: '$record.title' }, ...inEach],
})

/**
 * The planner with pages answered in pieces: two whose blocks stand in what is
 * read again after a write to the jobs, in a tab and in each job, and two that
 * wait for the deliveries, which `source` holds back.
 */
const inPieces = (source: string): AppEncoded => {
  const app = larkfield()
  const deliveries = {
    type: 'list',
    dataSource: {
      system: { endpoint: '/api/automations/deliveries-read/webhook', rowsKey: 'rows' },
    },
    children: [{ type: 'text', content: '$record.label' }],
  }
  return {
    ...app,
    automations: [heldSourceAutomation('deliveries-read', source)],
    pages: [
      ...app.pages!,
      opened(
        'bench',
        [
          {
            type: 'tabs',
            defaultTab: '$query.tab',
            panels: [
              { id: 'work', label: 'Work' },
              { id: 'notes', label: 'Notes' },
            ],
            children: [
              { type: 'container', children: [jobsWith([]), ...FOUR_BLOCKS] },
              { type: 'text', content: 'Nothing noted' },
            ],
          },
        ],
        { query: { tab: { default: 'work', enum: ['work', 'notes'] } } }
      ),
      opened('cards', [jobsWith(FOUR_BLOCKS)]),
      opened('van', [{ type: 'container', children: [deliveries, ...FOUR_BLOCKS] }]),
      opened('yard', [...FOUR_BLOCKS, deliveries]),
    ],
  } as unknown as AppEncoded
}

/** Larkfield with a job, a key of Theo's, and Priya with hers. */
const benchOf = async (desk: Desk, label: string) => {
  const { priya, theo, larkfield: organization } = await joinery(desk, label)
  await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, organization)
  const phone = await mint(priya, 'Phone export', organization)
  await mint(theo, 'Till sync', organization)
  const facts = wordsOfTheBlocks(theo)
  return { priya, phone, all: Object.keys(facts), saidIn: saidOf(facts) }
}

/** -016. The app is `inPieces`. */
const expectNothingReadAgainForAKey = async (desk: Desk): Promise<void> => {
  const { priya, phone, all, saidIn } = await benchOf(desk, 'again')
  const filed = await priya.request.post('/api/tables/jobs/records', {
    data: { fields: { title: 'Ash stool' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)

  const readers = [
    ['signed in', priya.request, {}, all],
    ['a key', desk.scene.visitor, { 'x-api-key': phone.key }, []],
  ] as const
  for (const path of ['/bench', '/cards']) {
    for (const [who, request, credential, said] of readers) {
      const whole = await (await request.get(path, { headers: credential })).text()
      const regions = [...whole.matchAll(/data-sovrium-region="([^"]+)"/g)].map(([, id]) => id)
      expect(regions, `${path}, ${who}: what the page may read again`).not.toEqual([])
      const asks = {
        'by the table written': { 'X-Sovrium-Tables': 'jobs' },
        'by its own name': { 'X-Sovrium-Regions': [...new Set(regions)].join(',') },
      }
      for (const [how, ask] of Object.entries(asks)) {
        const label = `${path}, ${who}, ${how}`
        const headers = { ...credential, 'X-Sovrium-Partial': 'regions', ...ask }
        const answer = await request.get(path, { headers })
        expect(answer.status(), label).toBe(200)
        expect(answer.headers()['x-sovrium-partial'], label).toBe('regions')
        const html = await answer.text()
        expect(html, label).toContain('Oak staircase')
        expect(html, label).toContain('Ash stool')
        expect(saidIn(html), label).toEqual(said)
      }
    }
  }
}

/** A page as it arrives: what is there while `source` is held, and all of it. */
const arriving = async (
  source: HeldSource,
  address: URL,
  headers: Readonly<Record<string, string>>
) => {
  const heading = `Larkfield ${address.pathname.slice(1)}`
  source.hold()
  const before = source.arrivals()
  const answer = await fetch(address, { headers })
  const reader = answer.body!.getReader()
  const decoder = new TextDecoder()
  let html = ''
  const more = async (): Promise<boolean> => {
    const { done, value } = await reader.read()
    if (!done) html += decoder.decode(value, { stream: true })
    return !done
  }
  while (!html.includes(heading) && (await more()));
  await expect.poll(() => source.arrivals() > before, { message: 'the source is read' }).toBe(true)
  const first = html
  source.release()
  while (await more());
  return { status: answer.status, part: answer.headers.get('x-sovrium-partial'), first, html }
}

/** -017. The app is `inPieces`, its deliveries held by `source`. */
const expectNothingArrivingForAKey = async (desk: Desk, source: HeldSource): Promise<void> => {
  const { priya, phone, all, saidIn } = await benchOf(desk, 'pieces')
  const readers = [
    ['signed in', await credentialsOf(priya), all],
    ['a key', { 'x-api-key': phone.key }, []],
  ] as const
  const asks = [
    ['the page', {}, null],
    ['a navigation', { 'X-Sovrium-Partial': 'content' }, 'parts'],
  ] as const
  for (const path of ['/van', '/yard']) {
    for (const [who, credential, said] of readers) {
      for (const [how, ask, part] of asks) {
        const label = `${path}, ${who}, ${how}`
        const sent = await arriving(source, new URL(path, desk.scene.server.url), {
          ...credential,
          ...ask,
        })
        expect(sent.status, label).toBe(200)
        expect(sent.part, label).toBe(part)
        expect(sent.first.includes(DELIVERIES), `${label}: sent before the deliveries`).toBe(false)
        expect(sent.html.includes(DELIVERIES), `${label}: the deliveries came after`).toBe(true)
        expect(saidIn(sent.html), label).toEqual(said)
      }
    }
  }
}

/** Run a criterion over a source of deliveries it may hold, closed whatever happens. */
const withDeliveries = async (run: (source: HeldSource) => Promise<void>): Promise<void> => {
  const source = await startHeldSource([{ label: DELIVERIES }])
  try {
    await run(source)
  } finally {
    source.release()
    await source.close()
  }
}

// ─── Making a key ───────────────────────────────────────────────────────────

/** -004 */
const expectMadeHere = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, larkfield: organization, moorside } = await joinery(desk, 'make')
  await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, organization)
  await desk.scene.seedRecord('jobs', { title: 'Walnut dresser' }, moorside)
  await openAs(desk, page, theo, '/api-keys')
  await expect(keysOn(page)).toContainText('No key yet')
  await expect(keysOn(page)).toContainText(`Create a key to connect another tool to ${LARKFIELD}.`)
  const asked = recordAsked(page)

  await press(keysOn(page), 'Create a key')
  await expect(dialogOn(page)).toContainText(`Create an API key for ${LARKFIELD}`)
  await expect(dialogOn(page)).toContainText(
    `The key acts as you, in ${LARKFIELD} only. You see it once, right after you create it.`
  )
  await expect(dialogOn(page)).not.toContainText(MOORSIDE)
  await expect(dialogOn(page).getByRole('combobox', { name: 'May do' })).toContainText(
    'Everything you can do'
  )
  const name = dialogOn(page).getByRole('textbox', { name: 'Name' })
  await press(dialogOn(page), 'Create the key')
  await expect(dialogOn(page)).toContainText('Give the key a name, so you know later what uses it.')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  expect(await namesHeldBy(theo), 'without a name').toEqual([])

  await name.fill('Phone export')
  await press(dialogOn(page), 'Create the key')
  const key = await keyShown(page)
  await expect(dialogOn(page)).toContainText(
    'This is the only time you see it, and it works for one year.'
  )
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await press(dialogOn(page), 'Copy')
  await expect(dialogOn(page).getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText()), 'copied').toBe(key)

  const seen = await withKey(desk, key).jobs()
  expect(seen).toContain('Oak staircase')
  expect(seen).not.toContain('Walnut dresser')
  await closeDialog(page)
  await expect(lineOf(page, 'Phone export')).toContainText('Everything you can do')
  await expect(keysOn(page)).not.toContainText('No key yet')
  asked.stop()
  expect(asked.documents()).toEqual([])
}

/** -005 */
const expectLimitHeld = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, larkfield: organization, moorside } = await joinery(desk, 'held')
  await desk.scene.seedRecord('jobs', { title: 'Walnut dresser' }, moorside)
  await openAs(desk, page, theo, '/api-keys')

  const reader = withKey(desk, await makeKey(page, 'Wall display', 'Read only'))
  await closeDialog(page)
  const writer = withKey(desk, await makeKey(page, 'Phone export', 'Everything you can do'))
  await closeDialog(page)

  expect(await writer.file('Elm coffee table')).toBe(201)
  expect(await reader.jobs()).toContain('Elm coffee table')
  expect(await reader.file('Not by this key')).toBe(404)
  expect(await writer.jobs()).not.toContain('Walnut dresser')
  const filed = await desk.scene.rows('jobs', { organization_id: organization.id })
  expect(filed.map(({ title }) => title)).toEqual(['Elm coffee table'])
}

/** -006 */
const expectShownOnce = async (desk: Desk, page: Page): Promise<void> => {
  const { theo } = await joinery(desk, 'once')
  await openAs(desk, page, theo, '/api-keys')
  const key = await makeKey(page, 'Phone export')
  expect(await pageHolds(page)).toContain(key)

  // A browser that refuses the copy, as one does for a page without HTTPS.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('refused')) },
    })
  })
  await press(dialogOn(page), 'Copy')
  await expect(dialogOn(page)).toContainText(
    'It could not be copied. Select the key and copy it yourself.'
  )
  expect(await keyShown(page), 'still there to copy by hand').toBe(key)

  await closeDialog(page)
  expect(await pageHolds(page), 'once the dialog is closed').not.toContain(key)
  await press(keysOn(page), 'Create a key')
  await expect(dialogOn(page).getByRole('textbox', { name: 'Name' })).toHaveValue('')
  expect(await pageHolds(page), 'in the dialog opened again').not.toContain(key)
  await page.reload()
  await expect(lineOf(page, 'Phone export')).toBeVisible()
  expect(await pageHolds(page), 'after a new load').not.toContain(key)
}

/** -010 */
const expectStalePageMakesNone = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, moorside } = await joinery(desk, 'stale')
  await openAs(desk, page, theo, '/api-keys')
  await press(keysOn(page), 'Create a key')
  await dialogOn(page).getByRole('textbox', { name: 'Name' }).fill('Phone export')
  // From another tab, he works in the other.
  await desk.scene.underTest.chooseOrganization(theo, moorside)

  await press(dialogOn(page), 'Create the key')

  await expect(page.getByText(`You now work in ${MOORSIDE}`).first()).toBeVisible()
  expect(await namesHeldBy(theo)).toEqual([])
}

// ─── Revoking ───────────────────────────────────────────────────────────────

/** -007 */
const expectRevokedByAnOwner = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'revoke')
  const night = await mint(theo, 'Night report', organization)
  const till = await mint(theo, 'Till sync', organization)
  await openAs(desk, page, priya, '/api-keys')
  const asked = recordAsked(page)
  const revoke = lineOf(page, 'Night report').getByRole('button', { name: /^Revoke/ })

  await revoke.click()
  await expect(dialogOn(page)).toContainText('Revoke Night report?')
  await expect(dialogOn(page)).toContainText(
    'Theo Marsh holds this key. Whatever uses it stops working at once, and it cannot be brought back.'
  )
  await press(dialogOn(page), 'Keep it')
  await expect(dialogOn(page)).toHaveCount(0)
  expect(await withKey(desk, night.key).read(), 'kept').toBe(200)

  await revoke.click()
  await press(dialogOn(page), 'Revoke the key')
  await expect(lineOf(page, 'Night report')).toHaveCount(0)
  await expect(lineOf(page, 'Till sync')).toBeVisible()
  expect(await withKey(desk, night.key).read(), 'revoked').toBe(401)
  expect(await withKey(desk, till.key).read(), 'the other one').toBe(200)
  asked.stop()
  expect(asked.documents()).toEqual([])
}

/** -008 */
const expectRevokedByItsHolder = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, larkfield: organization } = await joinery(desk, 'own')
  const night = await mint(theo, 'Night report', organization)
  const till = await mint(theo, 'Till sync', organization)
  await openAs(desk, page, theo, '/api-keys')

  await lineOf(page, 'Night report')
    .getByRole('button', { name: /^Revoke/ })
    .click()
  await expect(dialogOn(page)).toContainText('Revoke Night report?')
  await press(dialogOn(page), 'Revoke the key')

  await expect(lineOf(page, 'Night report')).toHaveCount(0)
  await expect(lineOf(page, 'Till sync')).toBeVisible()
  expect(await withKey(desk, night.key).read()).toBe(401)
  expect(await withKey(desk, till.key).read()).toBe(200)
}

// ─── The config, languages and budgets ──────────────────────────────────────

/** -012 */
const expectConfigJudged = async (): Promise<void> => {
  const block = { type: KEYS }
  await expectRefused(
    onePage({ organizations: {} }, [block]),
    ['"today"', KEYS, 'auth.apiKeys'],
    'the block without API keys'
  )
  await expectAccepted(onePage({ organizations: {}, apiKeys: true }, [block]), 'with them')
}

/** English of the block that no French sentence holds. */
const ENGLISH = [
  'API keys',
  'Every key',
  'Name',
  'Held by',
  'May do',
  'Created',
  'Last used',
  'Never',
  'Read only',
  'Everything',
  'Create',
  'Revoke ',
  'holds this key',
  'Keep it',
]

const expectNoEnglish = async (place: Locator, where: string): Promise<void> => {
  const text = await place.innerText()
  expect(text.length, `${where} says something`).toBeGreaterThan(10)
  for (const word of ENGLISH) expect(text, `${where} still says "${word}"`).not.toContain(word)
}

/** -013. The app is in French. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'french')
  const night = await mint(theo, 'Rapport de nuit', organization, { access: 'read' })
  await setRow(desk, 'auth.api_key', night.id, { created_at: new Date('2025-03-14T12:00:00Z') })
  await openAs(desk, page, priya, '/api-keys')
  const block = keysOn(page)

  await expect(lineOf(page, 'Rapport de nuit')).toContainText('Lecture seule')
  await expect(lineOf(page, 'Rapport de nuit')).toContainText(/14.*mars.*2025/)
  await expectNoEnglish(block, 'the block')
  await press(block, 'Créer une clé')
  await expectNoEnglish(dialogOn(page), 'the form')
  await closeDialog(page)
  await lineOf(page, 'Rapport de nuit')
    .getByRole('button', { name: /^Révoquer/ })
    .click()
  await expect(dialogOn(page)).toContainText('Theo Marsh')
  await expectNoEnglish(dialogOn(page), 'the question')
}

/** -014 */
const expectNoLoadPerAct = async (desk: Desk, page: Page): Promise<void> => {
  const { theo } = await joinery(desk, 'budget')
  const asked = recordAsked(page)
  await openAs(desk, page, theo, '/api-keys')
  await expect(keysOn(page).getByRole('button', { name: 'Create a key' })).toBeEnabled()
  await settleWidgetReads(page)
  expect(asked.api()).toEqual([])

  await makeKey(page, 'Phone export')
  await closeDialog(page)
  await lineOf(page, 'Phone export')
    .getByRole('button', { name: /^Revoke/ })
    .click()
  await press(dialogOn(page), 'Revoke the key')
  await expect(lineOf(page, 'Phone export')).toHaveCount(0)
  asked.stop()
  expect(asked.documents()).toEqual(['/api-keys'])
}

// ─── The specs ──────────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-PAGES-ORGANIZATIONS-API-KEYS: The API keys of an organisation, on a page', () => {
  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-001: an owner reads every key that works in it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a key of the owner and one of a member in a workshop, and one of his in another
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner opens the page
      // THEN: she reads the first two with holder, limit and dates, never the third nor a key itself
      await expectEveryKeyListed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-002: a member reads her own keys of this organisation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member with a key in each of two workshops, and a key of the owner
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he opens the page in the first
      // THEN: he reads his key of the first alone, and where his others are
      await expectHerOwnListed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-003: what a key may do is said in words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a key that reads only, one held to a job and one without a limit
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner, then their holder, open the page
      // THEN: each reads "Read only", the table, and everything he, or you, can do
      await expectLimitsSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-004: a key is made for the organisation of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member of two workshops with a job in each
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he makes a key from the page of the first, after a try without a name, and copies it
      // THEN: no other is offered, the button says that it is copied, the key reads the job of the first,
      // and the list shows it without a load
      await expectMadeHere({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-005: a read only key changes nothing, one without a limit does what she may',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member of two workshops
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he makes a key that reads only and one without a limit, and each files a job
      // THEN: the first is refused, the second files it here and reads nothing of the other workshop
      await expectLimitHeld({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-006: opened again, the page shows nothing of the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a key just made, on the page
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the copy is refused, then she closes the dialog, opens it again and loads the page anew
      // THEN: the dialog says so and still shows the key; once closed, the key is nowhere on the page
      await expectShownOnce({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-007: an owner revokes the key of somebody else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: two keys of a member that work
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner revokes one, keeping it the first time
      // THEN: the question names its holder, the key is refused at once, and the other works
      await expectRevokedByAnOwner({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-008: a member revokes her own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member with two keys that work
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he revokes one and confirms
      // THEN: it is refused at once, its line goes, and the other works
      await expectRevokedByItsHolder({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-009: a holder without a name is listed by address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a key of a member whose account has no name
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner opens the page
      // THEN: its line says her address where the others say a name
      await expectUnnamedByAddress({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-010: a page left open on another organisation makes no key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the form open in one workshop, and its reader at work in the other since
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he creates the key
      // THEN: the page says where he works now, and he holds no key
      await expectStalePageMakesNone({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-011: a visitor, a guest and an administrator are drawn nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a page open to everyone that carries the block
      const scene = await startTenantApp(larkfield({ guests: true }), SQLITE)
      // WHEN: a visitor, a guest and an administrator working in no organisation open it
      // THEN: nothing is drawn, where a member reads his key
      await expectNothingDrawn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-012: validate refuses the block in an app without auth.apiKeys',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an app without `auth.apiKeys`, and one with
      // WHEN: each places the block
      // THEN: the first is refused naming the page and the key to add, and the second is accepted
      await expectConfigJudged()
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-013: the block speaks French in a French app',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app in French and a key that reads only
      const scene = await startTenantApp(larkfield({ french: {} }), SQLITE)
      // WHEN: an owner reads the list, opens the form and asks to revoke
      // THEN: every word and the date are French
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-014: it asks for nothing until its reader acts, and no act loads the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member on the page of his keys
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: it has loaded, and he makes a key, then revokes it
      // THEN: loading asked nothing more, and the page was loaded once in all
      await expectNoLoadPerAct({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-015: a page opened with an API key draws none of the four blocks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an owner of two workshops holding an unlimited key, a read-only one and an old
      // one naming neither, and pages that place the switcher and the three other blocks
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: a program opens the pages with each key, whole or as a navigation asks for them
      // THEN: no organisation is named, nor its people, settings or keys, which she reads
      // signed in before and after; the rest of the page and its records still answer
      await expectNothingForAKey({ scene, executeQuery })
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-016: what a page reads again after a write holds none of the four blocks for an API key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery }) => {
      await withDeliveries(async (source) => {
        // GIVEN: pages whose blocks stand in a tab with the jobs, and in each job
        const scene = await startTenantApp(inPieces(source.url), SQLITE)
        // WHEN: a job is filed, and the part of the page that lists them is asked for again,
        // by the table or by the name of the part, with a key and by its holder signed in
        // THEN: the jobs are there for both, and the four blocks for her alone
        await expectNothingReadAgainForAKey({ scene, executeQuery })
      })
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-017: a page sent as it is drawn holds none of the four blocks for an API key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery }) => {
      await withDeliveries(async (source) => {
        // GIVEN: pages waiting for a slow source, the blocks in the section that waits or beside it
        const scene = await startTenantApp(inPieces(source.url), SQLITE)
        // WHEN: each is opened, whole and by a navigation, with a key and by its holder signed in
        // THEN: its first part comes before the source answers, the rest after, and the four
        // blocks are in what she is sent, never in what the key is
        await expectNothingArrivingForAKey({ scene, executeQuery }, source)
      })
    }
  )
})

// ─── The regression ─────────────────────────────────────────────────────────

eachDialect('Regression', (dialect) => {
  test(
    'APP-PAGES-ORGANIZATION-API-KEYS-REGRESSION: a member makes keys, and an owner ends one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      test.setTimeout(480_000)
      const scene = await startTenantApp(larkfield({ guests: true }), {
        databaseEngine: dialect,
        people: [],
        env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
      })
      const desk = { scene, executeQuery }

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-001: every key', async () => {
        await expectEveryKeyListed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-002: her own', async () => {
        await expectHerOwnListed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-003: what each may do', async () => {
        await expectLimitsSaid(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-009: a holder without a name', async () => {
        await expectUnnamedByAddress(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-011: to nobody outside', async () => {
        await expectNothingDrawn(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-015: opened with a key', async () => {
        await expectNothingForAKey(desk)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-004: made here', async () => {
        await expectMadeHere(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-005: the limit held', async () => {
        await expectLimitHeld(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-006: shown once', async () => {
        await expectShownOnce(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-010: a page left open', async () => {
        await expectStalePageMakesNone(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-007: revoked by an owner', async () => {
        await expectRevokedByAnOwner(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-008: revoked by its holder', async () => {
        await expectRevokedByItsHolder(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-014: what it asks', async () => {
        await expectNoLoadPerAct(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-012: the config', async () => {
        await expectConfigJudged()
      })

      await withDeliveries(async (source) => {
        await scene.restart({ app: inPieces(source.url) })

        await test.step('APP-PAGES-ORGANIZATION-API-KEYS-016: read again, with a key', async () => {
          await expectNothingReadAgainForAKey(desk)
        })

        await test.step('APP-PAGES-ORGANIZATION-API-KEYS-017: sent as it is drawn, with a key', async () => {
          await expectNothingArrivingForAKey(desk, source)
        })
      })

      await test.step('APP-PAGES-ORGANIZATION-API-KEYS-013: in French', async () => {
        await scene.restart({ app: larkfield({ french: {} }) })
        await expectFrench(desk, page)
      })
    }
  )
})
