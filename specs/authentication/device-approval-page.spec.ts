/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { openAs, person, setRow, workshop, type Desk } from '@/specs/pages/organizations/_larkfield'
import { expectAcceptedByValidate, fileRecord } from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { APIResponse, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the page that approves a sign-in of the command line
 *
 * Source story: docs/user-stories/as-developer/authentication/device-approval-page.md
 * Schema: src/domain/models/api/auth/device/device-approval.ts
 *
 * What an approval gives, and every refusal of the routes behind it, is proved
 * by `device-authorization.spec.ts`. Here a person reads the page and presses
 * its buttons; the program is played by requests that carry no session.
 *
 * Each criterion casts its own people and asks for its own code, so the
 * regression runs them on one server, and boots again for an app without
 * organisations (-011, -020, -021), one without the option (-015), one with a page of
 * its own (-014) and French (-017): six boots, one of which only makes the
 * database of the app without.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const MACHINE = 'Priya’s MacBook'
const GONE = 'This code no longer works. Start again on the computer.'
const TOO_MANY = 'Too many codes were tried. Wait half an hour, then start again on the computer.'

// ─── The app ────────────────────────────────────────────────────────────────

interface DeskChange {
  readonly organizations?: boolean
  readonly deviceAuthorization?: boolean
  readonly french?: boolean
  /** A page of the app's own at the engine's address. */
  readonly ownPage?: boolean
  /** Where a sign-in lands. */
  readonly landingPath?: string
  /** Where the role `member` is sent on to from there. */
  readonly memberLanding?: string
}

/** An automation a program may ask to start, and the name its people know it by. */
const startable = (name: string, label: string) => ({
  name,
  label,
  trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
  actions: [
    { name: 'answer', type: 'webhook', operator: 'response', props: { status: 200, body: {} } },
  ],
})

/** An app without organisations whose sign-in lands on the page, and whose members land elsewhere. */
const LANDS_THERE = { organizations: false, landingPath: '/device', memberLanding: '/' } as const

const jobsDesk = (change: DeskChange = {}): AppEncoded => {
  const { organizations = true, deviceAuthorization = true, french = false, ownPage } = change
  const { landingPath, memberLanding } = change
  const page = (name: string, path: string, content: string) => ({
    name,
    path,
    meta: { lang: french ? 'fr-FR' : 'en-GB', title: content, description: content },
    components: [{ type: 'text', element: 'h1', content }],
  })
  return {
    name: 'larkfield-jobs',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      allowSignUp: true,
      apiKeys: true,
      ...(deviceAuthorization ? { deviceAuthorization: true } : {}),
      ...(organizations ? { organizations: { sharedTables: ['rate_cards'] } } : {}),
      ...(landingPath === undefined ? {} : { landingPath }),
      ...(memberLanding === undefined
        ? {}
        : { roles: [{ name: 'member', defaultLanding: memberLanding }] }),
    },
    ...(french
      ? {
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
        }
      : {}),
    tables: [
      {
        id: 1,
        name: 'jobs',
        label: 'Workshop jobs',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
      {
        id: 2,
        name: 'rate_cards',
        label: 'Rate cards',
        fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: ['admin'] },
      },
    ],
    automations: [
      startable('send-invoices', 'Send the invoices'),
      startable('close-month', 'Close the month'),
    ],
    pages: [
      page('home', '/', 'Today at Larkfield'),
      ...(ownPage === true ? [page('device', '/device', 'Connect your terminal')] : []),
    ],
  } as unknown as AppEncoded
}

// ─── The program ────────────────────────────────────────────────────────────

interface Grant {
  readonly device_code: string
  readonly user_code: string
}

const CLIENT = { client_id: 'sovrium-cli' }

/** Where a program listening on the person's own computer has the browser return. */
const CALLBACK = 'http://127.0.0.1:53682/callback'

/** A program asks to sign in. */
const askedBy = async (
  { scene }: Desk,
  extra: Readonly<Record<string, unknown>> = {}
): Promise<Grant> => {
  const answer = await scene.visitor.post('/api/auth/device/code', {
    data: { ...CLIENT, ...extra },
  })
  const text = await answer.text()
  expect(answer.status(), text).toBe(200)
  return JSON.parse(text) as Grant
}

/** The program comes for its key. */
const redeem = ({ scene }: Desk, { device_code }: Grant, code?: string): Promise<APIResponse> =>
  scene.visitor.post('/api/auth/device/api-key', {
    data: { ...CLIENT, device_code, ...(code === undefined ? {} : { code }) },
  })

const keyFrom = async (response: APIResponse): Promise<string> => {
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  return (JSON.parse(text) as { readonly key: string }).key
}

/** The titles of the jobs a key reads. */
const jobsReadBy = async ({ scene }: Desk, key: string): Promise<readonly string[]> => {
  const answer = await scene.visitor.get('/api/tables/jobs/records', {
    headers: { 'x-api-key': key },
  })
  const text = await answer.text()
  expect(answer.status(), text).toBe(200)
  const { records } = JSON.parse(text) as {
    readonly records: readonly { readonly fields: { readonly title: string } }[]
  }
  return records.map(({ fields }) => fields.title)
}

const keysOf = async ({ scene }: Desk, { userId }: ScenePerson): Promise<number> =>
  (await scene.rows('auth.api_key', { reference_id: userId })).length

const stateOf = async ({ scene }: Desk, { user_code }: Grant): Promise<unknown> =>
  (await scene.rows('auth.device_code', { user_code }))[0]?.['status']

// ─── The page ───────────────────────────────────────────────────────────────

const pathOf = ({ user_code }: Grant): string =>
  `/device?user_code=${encodeURIComponent(user_code)}`

/** The code in two halves, as the computer shows it. */
const inHalves = ({ user_code }: Grant): string => `${user_code.slice(0, 4)}-${user_code.slice(4)}`

const codeOf = (grant: Grant): string => `Code ${inHalves(grant)}`

const press = (page: Page, name: string): Promise<void> =>
  page.getByRole('button', { name, exact: true }).click()

const choices = (page: Page): Locator => page.getByRole('radio')

interface Cast {
  readonly priya: ScenePerson
  readonly larkfield: SceneOrganization
  readonly moorside: SceneOrganization
}

/** A person of two workshops, a job filed in each. */
const priyaOfTwo = async (desk: Desk, tag: string): Promise<Cast> => {
  const { scene } = desk
  const priya = await person(desk, `priya-${tag}`, 'Priya Nair')
  const moorside = await workshop(desk, MOORSIDE, [[priya, 'member']])
  const larkfield = await workshop(desk, LARKFIELD, [[priya, 'owner']])
  await scene.seedRecord('jobs', { title: 'Oak staircase' }, larkfield)
  await scene.seedRecord('jobs', { title: 'Glazed cabinet' }, moorside)
  return { priya, larkfield, moorside }
}

/** A person of one workshop, a job filed there. */
const owenOfOne = async (desk: Desk, tag: string): Promise<ScenePerson> => {
  const owen = await person(desk, `owen-${tag}`, 'Owen Price')
  await workshop(desk, LARKFIELD, [[owen, 'owner']])
  await fileRecord(owen.request, 'jobs', { title: 'Pine shelving' })
  return owen
}

/** -001 */
const expectRequestNamed = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'named')
  const grant = await askedBy(desk, { redirect_uri: CALLBACK, device_name: MACHINE })

  await openAs(desk, page, owen, pathOf(grant))

  await expect(
    page.getByRole('heading', { name: `Sign in the command line on ${MACHINE}?` })
  ).toBeVisible()
  await expect(page.getByText(codeOf(grant))).toBeVisible()
  await expect(
    page.getByText('Only approve if you just asked for it on that computer.')
  ).toBeVisible()
  await expect(page.getByText('Asked just now')).toBeVisible()
  await expect(page.getByText(`Signed in as ${owen.email}.`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeEnabled()

  // A program that names no machine, a while ago.
  const unnamed = await askedBy(desk)
  const [row] = await desk.scene.rows('auth.device_code', { user_code: unnamed.user_code })
  await setRow(desk, 'auth.device_code', String(row?.['id']), {
    requested_at: new Date(Date.now() - 3 * 60_000 - 5000),
  })
  await openAs(desk, page, owen, pathOf(unnamed))
  await expect(
    page.getByRole('heading', { name: 'Sign in the command line?', exact: true })
  ).toBeVisible()
  await expect(page.getByText('Asked 3 minutes ago')).toBeVisible()
}

/** -002 */
const expectCodeAskedFor = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'typed')
  const grant = await askedBy(desk)
  await openAs(desk, page, owen, '/device')
  await expect(page.getByRole('heading', { name: 'Enter the code' })).toBeVisible()
  await page.getByLabel('Code shown on the computer').fill(grant.user_code)
  await press(page, 'Continue')
  await expect(page.getByText(codeOf(grant))).toBeVisible()

  const spent = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(spent))
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  await keyFrom(await redeem(desk, spent))
  const late = await askedBy(desk)
  const [row] = await desk.scene.rows('auth.device_code', { user_code: late.user_code })
  await setRow(desk, 'auth.device_code', String(row?.['id']), {
    expires_at: new Date(Date.now() - 60_000),
  })

  const said: string[] = []
  for (const code of ['ZZZZ-ZZZZ', spent.user_code, late.user_code]) {
    await openAs(desk, page, owen, `/device?user_code=${encodeURIComponent(code)}`)
    await expect(page.getByText(GONE), code).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve', exact: true }), code).toHaveCount(0)
    await expect(page.getByLabel('Code shown on the computer'), code).toHaveValue('')
    said.push((await page.locator('main').innerText()).replaceAll(code, '{code}'))
  }
  expect(new Set(said).size, 'one same page for the three').toBe(1)

  // A mistake is mended there, the code typed as it is shown.
  const meant = await askedBy(desk)
  await page.getByLabel('Code shown on the computer').fill(inHalves(meant))
  await press(page, 'Continue')
  await expect(page.getByText(codeOf(meant))).toBeVisible()
}

/** -003 */
const expectBackAfterSignIn = async (desk: Desk, page: Page): Promise<void> => {
  const { mintKey } = desk.scene.underTest
  const owen = await owenOfOne(desk, 'signs-in')
  const grant = await askedBy(desk)

  // An API key of hers is asked to sign in too, and answers nothing.
  for (const key of [await mintKey(owen), await mintKey(owen, { access: 'read' })]) {
    for (const path of ['/device', pathOf(grant)]) {
      const asked = await key.request.get(path, { maxRedirects: 0 })
      expect(asked.status(), path).toBe(302)
      expect(asked.headers()['location'], path).toMatch(/\/login\?callbackURL=/)
    }
    for (const act of ['approve', 'deny', 'decide']) {
      const answered = await key.request.post(`/api/auth/device/${act}`, {
        data: { userCode: grant.user_code, ...(act === 'decide' ? { decision: 'approve' } : {}) },
      })
      expect(answered.status(), `${act}: ${await answered.text()}`).toBe(404)
    }
  }
  expect(await stateOf(desk, grant), 'the request still waits').toBe('pending')

  await desk.scene.showPageAs(undefined)
  await page.goto(pathOf(grant))
  const form = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: /^sign in$/i }) })
  await expect(form).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)

  await form.getByLabel('Email', { exact: true }).fill(owen.email)
  await form.getByLabel('Password', { exact: true }).fill(owen.password)
  await form.getByRole('button', { name: /^sign in$/i }).click()

  await expect(page.getByText(codeOf(grant))).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/device')
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
}

/** -004 */
const expectEitherAnswer = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'answers')
  const allowed = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(allowed))
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  const key = await keyFrom(await redeem(desk, allowed))
  expect(await jobsReadBy(desk, key)).toEqual(['Pine shelving'])

  const refused = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(refused))
  await press(page, 'Deny')
  await expect(page.getByText('Nothing was allowed')).toBeVisible()
  const answer = await redeem(desk, refused)
  expect(answer.status()).toBe(400)
  expect(await answer.json()).toMatchObject({ error: 'access_denied' })
  expect(await keysOf(desk, owen), 'the first one alone').toBe(1)
}

/** -005 */
const expectBrowserSentBack = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'returns')
  // The program's own listener, played by the test.
  await page.route(`${CALLBACK}**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Back in the terminal</h1>' })
  )
  const answered = async (button: string) => {
    const grant = await askedBy(desk, { redirect_uri: CALLBACK, device_name: MACHINE })
    await openAs(desk, page, owen, pathOf(grant))
    await press(page, button)
    await expect(page.getByRole('heading', { name: 'Back in the terminal' })).toBeVisible()
    return { grant, returned: new URL(page.url()).searchParams }
  }

  const { grant, returned } = await answered('Approve')
  const key = await keyFrom(await redeem(desk, grant, returned.get('code') ?? ''))
  expect(await jobsReadBy(desk, key)).toEqual(['Pine shelving'])

  const denied = await answered('Deny')
  expect(denied.returned.get('error')).toBe('access_denied')
  expect(denied.returned.get('code')).toBeNull()
  expect(await keysOf(desk, owen)).toBe(1)
  await page.unroute(`${CALLBACK}**`)
}

/** -006 */
const expectWorkshopPicked = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, moorside } = await priyaOfTwo(desk, 'picks')
  const grant = await askedBy(desk)
  await openAs(desk, page, priya, pathOf(grant))
  await expect(page.getByRole('radiogroup', { name: 'It will work in' })).toBeVisible()
  await expect(choices(page)).toHaveCount(2)
  // Neither is ticked for her, the one she works in included.
  for (const choice of await choices(page).all()) await expect(choice).not.toBeChecked()

  const approve = page.getByRole('button', { name: 'Approve', exact: true })
  await expect(approve).toBeDisabled()
  await page.getByRole('radio', { name: MOORSIDE }).check()
  await expect(approve).toBeEnabled()
  await approve.click()

  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  const key = await keyFrom(await redeem(desk, grant))
  expect(await jobsReadBy(desk, key)).toEqual(['Glazed cabinet'])
  const [held] = await desk.scene.rows('auth.api_key', { reference_id: priya.userId })
  expect(JSON.stringify(held)).toContain(moorside.id)
}

/** -007 */
const expectOnlyOneNamed = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'only')
  await openAs(desk, page, owen, pathOf(await askedBy(desk)))
  await expect(page.getByText(`It will work in ${LARKFIELD} only.`)).toBeVisible()
  await expect(choices(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()
}

/** -008 */
const expectNothingToWorkIn = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-none', 'Nia Okafor')
  const grant = await askedBy(desk)
  // The tab has a page behind it, so a browser does not let the page close it.
  await openAs(desk, page, nia, '/')
  await page.goto(pathOf(grant))
  await expect(page.getByText('You do not belong to any organisation yet')).toBeVisible()
  await expect(
    page.getByText('Ask the owner of yours to invite you, then start again on the computer.')
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)

  await press(page, 'Close')
  await expect(page.getByRole('heading', { name: 'Today at Larkfield' })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')
  expect(await stateOf(desk, grant), 'closing answers nothing').toBe('pending')
}

/** -009 */
const expectLimitsRead = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const owen = await person(desk, 'owen-limits', 'Owen Price')
  const larkfield = await workshop(desk, LARKFIELD, [[owen, 'owner']])
  const fileJob = async (title: string) =>
    String(await scene.seedRecord('jobs', { title }, larkfield))
  const ids = [await fileJob('Larch cladding'), await fileJob('Ash handrail')]
  /** The lines of the list, one by one, for a program asking for these limits. */
  const linesFor = async (limits?: object): Promise<readonly string[]> => {
    const grant = await askedBy(desk, limits === undefined ? {} : { key_scope: limits })
    await openAs(desk, page, owen, pathOf(grant))
    const list = page.getByRole('list', { name: 'It will be able to' })
    await expect(list).toBeVisible()
    const lines = await list.getByRole('listitem').allInnerTexts()
    return lines.map((line) => line.replaceAll(/\s+/g, ' ').trim())
  }
  const everything = 'Do everything you can do yourself'
  const nothingElse = 'Nothing else, whatever your role'
  const one = '1 record of Workshop jobs and what is linked to it'
  const two = '2 records of Workshop jobs and what is linked to them'
  // What every workshop shares stays open to a key held to some records.
  const shared = 'Read Rate cards'
  const [first] = ids

  // Without limits, or held to one door only, it does what she can do.
  // Held to less than she can do, the list ends with what it will not do.
  for (const [limits, lines] of [
    [undefined, [everything]],
    [{ surfaces: ['mcp'] }, [everything, 'Only through an AI assistant']],
    [{ surfaces: ['api'] }, [everything, 'Never through an AI assistant']],
    [{ access: 'read' }, ['Read everything you can read', nothingElse]],
    [
      { access: 'read', records: { table: 'jobs', ids: [first] } },
      [`Read ${one}`, shared, nothingElse],
    ],
    [
      { access: 'full', records: { table: 'jobs', ids } },
      [`Read ${two}`, shared, `Change ${two}`, 'Start any automation you can start', nothingElse],
    ],
    [
      { automations: ['send-invoices', 'close-month'] },
      [
        'Read everything you can read',
        'Start “Send the invoices” and “Close the month”',
        nothingElse,
      ],
    ],
    [
      {
        surfaces: ['api'],
        records: { table: 'jobs', ids: [first] },
        automations: ['send-invoices'],
      },
      [
        `Read ${one}`,
        shared,
        'Start “Send the invoices”',
        'Never through an AI assistant',
        nothingElse,
      ],
    ],
  ] as const) {
    expect(await linesFor(limits), JSON.stringify(limits)).toEqual(lines)
  }
}

/** -010 */
const expectKeyNamed = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'key-name')
  const name = '<i>Night</i> cutting list'
  const grant = await askedBy(desk, { key_name: name })
  await openAs(desk, page, owen, pathOf(grant))
  await expect(page.getByText(`Its key will be named “${name}”`)).toBeVisible()
  await expect(page.locator('i', { hasText: 'Night' })).toHaveCount(0)
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  await keyFrom(await redeem(desk, grant))
  const [held] = await desk.scene.rows('auth.api_key', { reference_id: owen.userId })
  expect(held?.['name']).toBe(name)
}

/** -018 */
const expectFirstReaderKeepsIt = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'reads-first')
  const tom = await person(desk, 'tom-reads-second', 'Tom Harrow')
  await workshop(desk, MOORSIDE, [[tom, 'owner']])
  const grant = await askedBy(desk, { device_name: MACHINE, key_name: 'Cutting list' })
  await openAs(desk, page, owen, pathOf(grant))
  await expect(page.getByText(codeOf(grant))).toBeVisible()

  await openAs(desk, page, tom, pathOf(grant))
  await expect(page.getByText(GONE)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toHaveCount(0)
  const read = await page.content()
  for (const hers of [owen.email, owen.name, LARKFIELD, MACHINE, 'Cutting list']) {
    expect(read, 'nothing of the request').not.toContain(hers)
  }
  expect(await stateOf(desk, grant)).toBe('pending')

  await openAs(desk, page, owen, pathOf(grant))
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  expect(await jobsReadBy(desk, await keyFrom(await redeem(desk, grant)))).toEqual([
    'Pine shelving',
  ])
  expect(await keysOf(desk, tom)).toBe(0)
}

/** -019 */
const expectOutOfHerReach = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'out-of-reach')
  const tom = await person(desk, 'tom-out-of-reach', 'Tom Harrow')
  const moorside = await workshop(desk, MOORSIDE, [[tom, 'owner']])
  const id = String(await desk.scene.seedRecord('jobs', { title: 'Glazed cabinet' }, moorside))
  const grant = await askedBy(desk, { key_scope: { records: { table: 'jobs', ids: [id] } } })
  await openAs(desk, page, owen, pathOf(grant))
  await press(page, 'Approve')

  await expect(
    page.getByText('It is limited to something you cannot open, so you cannot approve it.')
  ).toBeVisible()
  expect(await stateOf(desk, grant), 'it still waits').toBe('pending')
  expect(await page.content()).not.toContain('Glazed cabinet')

  await press(page, 'Deny')
  await expect(page.getByText('Nothing was allowed')).toBeVisible()
  expect(await stateOf(desk, grant)).toBe('denied')
  expect(await keysOf(desk, owen)).toBe(0)
}

/**
 * -020, by a person who may approve. Every reader of a spec has one address, so
 * the regression runs it on a server that has counted no try yet.
 */
const expectTriesCounted = async (desk: Desk, page: Page, owen: ScenePerson): Promise<void> => {
  const hers = await askedBy(desk)
  const waiting = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(hers))
  // Her own request is no guess, however often she loads it.
  for (let load = 0; load < 6; load += 1) {
    await page.reload()
    await expect(page.getByText(codeOf(hers)), `load ${load}`).toBeVisible()
  }

  const triedWith = async (code: string) => {
    await page.goto(`/device?user_code=${encodeURIComponent(code)}`)
    return page.locator('main')
  }
  for (const code of ['ZZZZ-ZZZZ', 'YYYY-YYYY', 'XXXX-XXXX', 'WWWW-WWWW', 'VVVV-VVVV']) {
    await expect(await triedWith(code), code).toContainText(GONE)
  }

  // From there a code that waits and one nobody gave read the same.
  for (const code of ['TTTT-TTTT', waiting.user_code]) {
    const main = await triedWith(code)
    await expect(main, code).toContainText(TOO_MANY)
    await expect(main, code).not.toContainText(GONE)
    await expect(page.getByRole('button', { name: 'Approve', exact: true }), code).toHaveCount(0)
  }
  const [row] = await desk.scene.rows('auth.device_code', { user_code: waiting.user_code })
  expect(row?.['user_id'] ?? null, 'nobody has claimed it').toBeNull()

  await page.goto(pathOf(hers))
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
}

/** -011, and -021 where a sign-in lands on the page. In an app without organisations. */
const expectSamePageWithoutThem = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await person(desk, 'owen-plain', 'Owen Price')
  const grant = await askedBy(desk, { key_name: 'Cutting list' })
  await openAs(desk, page, owen, pathOf(grant))
  await expect(page.getByText(codeOf(grant))).toBeVisible()
  await expect(page.getByText('Cutting list')).toBeVisible()
  await expect(page.getByText('It will work in')).toHaveCount(0)
  expect(await page.locator('main').innerText()).not.toMatch(/organi[sz]ation/i)
  await press(page, 'Approve')
  await expect(page.getByText('You can go back to the computer')).toBeVisible()
  await fileRecord(owen.request, 'jobs', { title: 'Fence posts' })
  expect(await jobsReadBy(desk, await keyFrom(await redeem(desk, grant)))).toEqual(['Fence posts'])
}

/** -012 */
const expectOpeningAnswersNothing = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'opens')
  const grant = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(grant))
  await page.reload()
  await expect(page.getByText(codeOf(grant))).toBeVisible()
  expect(await stateOf(desk, grant)).toBe('pending')
  // An address may carry more than a code: it answers nothing either.
  await page.goto(`${pathOf(grant)}&decision=approve&action=approve`)
  await expect(page.getByText(codeOf(grant))).toBeVisible()
  expect(await stateOf(desk, grant)).toBe('pending')
  expect(await keysOf(desk, owen)).toBe(0)

  await press(page, 'Approve')
  await expect.poll(() => stateOf(desk, grant)).toBe('approved')
}

/** -013 */
const expectAnsweredOnce = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await owenOfOne(desk, 'twice')
  const grant = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(grant))
  const other = await page.context().newPage()
  try {
    await other.goto(new URL(pathOf(grant), page.url()).href)
    await expect(other.getByRole('button', { name: 'Deny', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: 'Approve', exact: true }).dblclick()
    await expect(page.getByText('You can go back to the computer')).toBeVisible()

    await press(other, 'Deny')

    await expect(other.getByText('This request has been answered already')).toBeVisible()
    expect(await stateOf(desk, grant), 'the first answer stands').toBe('approved')
    await keyFrom(await redeem(desk, grant))
    expect((await redeem(desk, grant)).status()).toBe(400)
    expect(await keysOf(desk, owen)).toBe(1)
  } finally {
    await other.close()
  }
}

/** -014. In an app with a page of its own at the address. */
const expectOwnPageServed = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await person(desk, 'owen-own', 'Owen Price')
  const grant = await askedBy(desk)
  await openAs(desk, page, owen, pathOf(grant))
  await expect(page.getByRole('heading', { name: 'Connect your terminal' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('user_code')).toBe(grant.user_code)
}

/** -015. In an app that does not sign its people in from the command line. */
const expectNoPage = async (desk: Desk): Promise<void> => {
  const owen = await person(desk, 'owen-missing', 'Owen Price')
  for (const reader of [desk.scene.visitor, owen.request]) {
    expect((await reader.get('/device')).status()).toBe(404)
    expect((await reader.get('/device?user_code=ABCD-EFGH')).status()).toBe(404)
  }
}

/** What `sovrium validate` says of the landing of an app without organisations. */
const saidOfLanding = async (change: DeskChange, label: string): Promise<readonly string[]> => {
  const warnings = await expectAcceptedByValidate(
    jobsDesk({ organizations: false, ...change }),
    label
  )
  return warnings.filter((line) => line.includes('auth.landingPath'))
}

/** -021 */
const expectWarnedOfLandingThere = async (): Promise<void> => {
  const there = { landingPath: '/device' }
  for (const [change, label] of [
    [there, 'the page Sovrium draws'],
    [{ ...there, ownPage: true }, 'a page of the app'],
  ] as const) {
    const said = await saidOfLanding(change, label)
    expect(said, label).toHaveLength(1)
    for (const words of ['"/device"', 'command line', 'defaultLanding', 'auth.roles']) {
      expect(said[0], label).toContain(words)
    }
    // It tells of today: it announces nothing.
    expect(said[0], label).not.toMatch(/refus|release|version|deprecat|will /i)
  }

  // The way out it names is accepted in silence, and so is an address with nothing to approve.
  const wayOut = { landingPath: '/', memberLanding: '/device' }
  expect(await saidOfLanding(wayOut, 'the landing of a role')).toEqual([])
  const withoutOption = { ...there, ownPage: true, deviceAuthorization: false }
  expect(await saidOfLanding(withoutOption, 'an app without the option')).toEqual([])
}

/** -016 */
const expectKeptByNobody = async (desk: Desk): Promise<void> => {
  const owen = await owenOfOne(desk, 'headers')
  const answer = await owen.request.get(pathOf(await askedBy(desk)))
  const html = await answer.text()
  expect(answer.status(), html.slice(0, 200)).toBe(200)
  const headers = answer.headers()
  expect(headers['cache-control']).toMatch(/no-store|private/)
  expect(headers['cache-control']).not.toMatch(/public|s-maxage/)
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(`${headers['x-robots-tag'] ?? ''} ${html}`).toMatch(/noindex/)
  // Its address carries the code: no other site is told it.
  expect(headers['referrer-policy']).toMatch(/no-referrer|same-origin/)
}

/** -017 */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfTwo(desk, 'french')
  const grant = await askedBy(desk, { redirect_uri: CALLBACK, device_name: MACHINE })
  await openAs(desk, page, priya, pathOf(grant))
  await expect(
    page.getByRole('heading', { name: `Ouvrir une session en ligne de commande sur ${MACHINE} ?` })
  ).toBeVisible()
  await expect(
    page.getByText('N’approuvez que si vous venez de le demander sur cet ordinateur.')
  ).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Elle fonctionnera dans' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Elle pourra' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refuser', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approuver', exact: true })).toBeVisible()
  expect(await page.locator('main').innerText()).not.toMatch(
    /\b(It will|Approve|Deny|Sign in|Only|Nothing|whatever)\b/
  )

  await openAs(desk, page, priya, '/device?user_code=ZZZZ-ZZZZ')
  await expect(
    page.getByText('Ce code ne fonctionne plus. Recommencez sur l’ordinateur.')
  ).toBeVisible()
}

// ─── The criteria ───────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-AUTH-DEVICE-APPROVAL-PAGE: A person approves a sign-in of the command line on a page', () => {
  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-001: opened with a code, the page names the machine that asks and repeats the code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a program on a computer that asks to sign in
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: a person opens the address it gave her
      // THEN: the page says which computer, which code, and when to approve
      await expectRequestNamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-002: opened without a code it asks for one, and one that is unknown, spent or past its time gives one same sentence',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a request that waits, one already used and one past its time
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she types the first, then opens the two others and one nobody gave
      // THEN: the first is shown, and the three others read the same
      await expectCodeAskedFor({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-003: a person signed out signs in and comes back with the same code, and an API key is asked to sign in and answers nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a request, a person who is signed out, and two keys of hers
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: each key opens the address and answers, then she opens it and signs in
      // THEN: the request still waits, she is on its page, and approves it
      await expectBackAfterSignIn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-004: approved, the program receives a key that works; denied, a refusal and no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: two requests
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she approves the first and denies the second
      // THEN: one key exists and reads her jobs, and the page says each time what happened
      await expectEitherAnswer({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-005: for a sign-in that returns by itself, either answer sends the browser back to the program',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a program that listens on the same computer
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she approves one request and denies another
      // THEN: the browser is at the program each time, with a code, then with a refusal
      await expectBrowserSentBack({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-006: a person of two organisations picks where it will work before she can approve',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops, with a job in each
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she picks the one she does not work in, and approves
      // THEN: nothing was picked for her, and the key reads the job of that one alone
      await expectWorkshopPicked({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-007: a person of one organisation reads its name with nothing to pick',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of one workshop
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she opens a request
      // THEN: a sentence names it, and she may approve at once
      await expectOnlyOneNamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-008: a person of none is told that there is nothing for it to work in, and is offered no approval',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who belongs to no workshop
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she opens a request
      // THEN: she reads what to do first, and the request still waits
      await expectNothingToWorkIn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-009: the limits the program asked for are listed in words, tables by their name in the app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: requests that ask to read, to change, and for no limit
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she opens each
      // THEN: the first two end with what the key will not do, the last says what she can do
      await expectLimitsRead({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-010: the name the program gives its key is shown before she approves, as text',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a program that names its key with markup in it
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she opens the request, then approves it
      // THEN: she reads the name as it was written, and the key carries it
      await expectKeyNamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-011: in an app without organisations the page is the same less where it works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app that serves no organisation
      const scene = await startTenantApp(jobsDesk(), SQLITE)
      await scene.restart({ app: jobsDesk({ organizations: false }) })

      // WHEN: a person opens a request and approves it
      // THEN: its code and its name are shown, no organisation is, and the key works
      await expectSamePageWithoutThem({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-012: opening the page approves nothing, and only a press answers',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a request that waits
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: its page is opened, loaded again, and opened with more in its address
      // THEN: it still waits, until she presses
      await expectOpeningAnswersNothing({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-013: two presses, or an answer given in another tab, end in one key at most',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: one request open in two tabs
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she presses "Approve" twice in one, then "Deny" in the other
      // THEN: one key exists, and the second tab says that it was answered
      await expectAnsweredOnce({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-014: a page the app declares at /device is served instead, with the code in its address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app with a page of its own at that address
      const scene = await startTenantApp(jobsDesk({ ownPage: true }), SQLITE)

      // WHEN: a person opens a request
      // THEN: the app's page is there, not the engine's
      await expectOwnPageServed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-015: without deviceAuthorization the address is a missing page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app that signs nobody in from the command line
      const scene = await startTenantApp(jobsDesk({ deviceAuthorization: false }), SQLITE)

      // WHEN: a visitor and a person open the address
      // THEN: both get 404
      await expectNoPage({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-016: the page is kept by no shared cache, is not offered to search engines, and is not shown inside another site',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a request that waits
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: its page is answered
      // THEN: the answer says all three
      await expectKeptByNobody({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-018: a request belongs to the first person who opens it signed in, and anybody else reads that its code no longer works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a request a person has opened
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: somebody else opens the same address
      // THEN: she reads nothing of it and answers nothing, and the first still approves it
      await expectFirstReaderKeepsIt({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-019: a request limited to a record she cannot open is not approved, and she may still deny it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a program asking for one job of another workshop
      const scene = await startTenantApp(jobsDesk(), SQLITE)

      // WHEN: she approves it, then denies it
      // THEN: the page says why it is not approved, the request waits, and her refusal ends it
      await expectOutOfHerReach({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-020: after five codes that name nothing for her, every other code is held back for half an hour, and her own request still opens',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a request she has opened, and one nobody has
      const scene = await startTenantApp(jobsDesk(), SQLITE)
      const desk = { scene, executeQuery }

      // WHEN: she loads her own again and again, then tries five codes nobody gave
      // THEN: the sixth and the one that waits read alike, and hers is still approved
      await expectTriesCounted(desk, page, await owenOfOne(desk, 'tries'))
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-017: in an app in French every word of the page is French',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the same app, in French
      const scene = await startTenantApp(jobsDesk({ french: true }), SQLITE)

      // WHEN: a person of two workshops opens a request, then a code that no longer works
      // THEN: both are in French
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-021: an app without organisations whose landingPath is /device is accepted with one warning that names the way out, and the page Sovrium draws there still opens the request of its address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app without organisations whose sign-in lands on the page, Sovrium's then its own
      // WHEN: it is validated
      // THEN: it is accepted, and one line says to land elsewhere; a role may still land there
      await expectWarnedOfLandingThere()

      // WHEN: a person whose role lands elsewhere opens a request on the page Sovrium draws
      // THEN: she is not sent on from it: she reads its code, and approves it
      const scene = await startTenantApp(jobsDesk(), SQLITE)
      await scene.restart({ app: jobsDesk(LANDS_THERE) })
      await expectSamePageWithoutThem({ scene, executeQuery }, page)
    }
  )
})

eachDialect('Regression', (dialect) => {
  test(
    'APP-AUTH-DEVICE-APPROVAL-PAGE-REGRESSION: a person signs the command line in, for the organisation she picks',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      test.setTimeout(480_000)
      // Its criteria together ask for more codes than one address may in a minute.
      const env = { RATE_LIMIT_WINDOW_SECONDS: '1' }
      const scene = await startTenantApp(jobsDesk(), { databaseEngine: dialect, people: [], env })
      const desk = { scene, executeQuery }

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-021: what validate says of a landing there', async () => {
        await expectWarnedOfLandingThere()
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-001: what asks', async () => {
        await expectRequestNamed(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-002: the code', async () => {
        await expectCodeAskedFor(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-003: signing in first', async () => {
        await expectBackAfterSignIn(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-004: either answer', async () => {
        await expectEitherAnswer(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-005: back at the program', async () => {
        await expectBrowserSentBack(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-006: one of two', async () => {
        await expectWorkshopPicked(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-007: one', async () => {
        await expectOnlyOneNamed(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-008: none', async () => {
        await expectNothingToWorkIn(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-009: the limits', async () => {
        await expectLimitsRead(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-010: the name of the key', async () => {
        await expectKeyNamed(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-012: opening it', async () => {
        await expectOpeningAnswersNothing(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-013: answered twice', async () => {
        await expectAnsweredOnce(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-019: out of her reach', async () => {
        await expectOutOfHerReach(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-018: the first reader', async () => {
        await expectFirstReaderKeepsIt(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-016: kept by nobody', async () => {
        await expectKeptByNobody(desk)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-017: in French', async () => {
        await scene.restart({ app: jobsDesk({ french: true }) })
        await expectFrench(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-014: a page of the app', async () => {
        await scene.restart({ app: jobsDesk({ ownPage: true }) })
        await expectOwnPageServed(desk, page)
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-015: without the option', async () => {
        await scene.restart({ app: jobsDesk({ deviceAuthorization: false }) })
        await expectNoPage(desk)
      })

      const plain = await test.step('Setup: an app without organisations', async () => {
        const without = await startTenantApp(jobsDesk(), {
          databaseEngine: dialect,
          people: [],
          env,
          freshDatabase: true,
          stopPreviousFirst: true,
        })
        await without.restart({ app: jobsDesk(LANDS_THERE) })
        return { scene: without, executeQuery }
      })

      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-011 and -021: without organisations, a sign-in landing there', async () => {
        await expectSamePageWithoutThem(plain, page)
      })

      // The last one: this server has counted no try, and answers none after it.
      await test.step('APP-AUTH-DEVICE-APPROVAL-PAGE-020: too many tries', async () => {
        await expectTriesCounted(plain, page, await person(plain, 'owen-tries', 'Owen Price'))
      })
    }
  )
})
