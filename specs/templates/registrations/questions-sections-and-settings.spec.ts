/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  FORM,
  PRIYA,
  RESPONSES,
  SAM,
  activeStep,
  answerAboutYou,
  listRecords,
  nextTo,
  pickChoice,
  recordBy,
  removeRegistrations,
  sendRegistration,
  signIn,
  strangerAddress,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: questions, sections and settings (area FRM)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-004)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, FRM-01 to FRM-32
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. The form is answered as a stranger with no session,
 * in a context of its own and from an address of her own behind the copy's one proxy hop: a form
 * takes ten answers per visitor address a minute, and this file has more strangers than that
 * answer it in one booted copy. The admin cleans up after.
 *
 * The app boots with mail pointed at the shared mail catcher, so the copy of a response can be
 * read.
 */

const mailpit = new MailpitHelper()

/** A fresh, signed-out browser page for a respondent, arriving from her own address. */
const respondentPage = async (browser: Browser): Promise<Page> =>
  (
    await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': strangerAddress() } })
  ).newPage()

/** The id of a seeded session, by its name. */
const sessionId = async (api: APIRequestContext, url: string, name: string): Promise<string> =>
  String((await workshopNamed(api, url, name)).id)

/** A complete electronics registration body, for the soldering session. */
const electronics = async (
  api: APIRequestContext,
  url: string,
  email: string,
  name: string
): Promise<Record<string, unknown>> => ({
  email,
  full_name: name,
  track: 'Electronics',
  session: await sessionId(api, url, 'Soldering for beginners · 28 Nov'),
})

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-022 — FRM-01 */
async function expectFormAtItsAddress(page: Page, browser: Browser, url: string): Promise<void> {
  // The form answers at its own address, with no account
  const respondent = await respondentPage(browser)
  const opened = await respondent.goto(`${url}${FORM}`)
  expect(opened?.status()).toBe(200)
  await expect(respondent.getByRole('heading', { name: 'Register for a workshop' })).toBeVisible()
  // And a response sent there lands in the sheet as Confirmed
  const sent = await sendRegistration(
    url,
    await electronics(page.request, url, 'iris.tan@mail.example', 'Iris Tan')
  )
  expect(sent.status).toBe(201)
  try {
    const row = await recordBy(page.request, url, RESPONSES, ['email', 'iris.tan@mail.example'])
    expect(row.fields['status']).toBe('Confirmed')
  } finally {
    await removeRegistrations(page.request, url, 'iris.tan@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-023 — FRM-02 */
async function expectFormOnAPhone(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.setViewportSize({ width: 390, height: 844 })
  await respondent.goto(`${url}${FORM}`)
  await expect(activeStep(respondent).getByRole('button', { name: 'Next' })).toBeVisible()
  // Nothing runs off the side of the screen
  const overflow = await respondent.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

/** APP-TEMPLATE-REGISTRATIONS-024 — FRM-03 */
async function expectAnswersValidated(page: Page, url: string): Promise<void> {
  // A short answer that is not an email is refused, and nothing is written
  const refused = await sendRegistration(url, {
    ...(await electronics(page.request, url, 'not-an-email', 'Lena Vos')),
  })
  expect(refused.status).toBe(400)
  expect(await listRecords(page.request, url, RESPONSES)).toHaveLength(7)
}

/** APP-TEMPLATE-REGISTRATIONS-025 — FRM-04 */
async function expectChoiceQuestions(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'ola.n@mail.example',
    name: 'Ola Nowak',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  // The components question takes several answers among four
  const components = respondent.getByRole('combobox', {
    name: 'Which of these do you already own?',
  })
  await components.click()
  await expect(respondent.getByRole('option')).toHaveCount(4)
  await respondent.keyboard.press('Escape')
  // The date question offers the open sessions, read from the workshops
  await nextTo(respondent, 'date')
  await activeStep(respondent).locator('[role="combobox"][data-name="session"]').click()
  await expect(respondent.getByRole('option')).toHaveCount(4)
}

/** APP-TEMPLATE-REGISTRATIONS-026 — FRM-12 */
async function expectStepTitles(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await expect(activeStep(respondent)).toContainText('About you')
  await answerAboutYou(respondent, {
    email: 'tom.r@mail.example',
    name: 'Tom Rees',
    track: 'Woodworking',
  })
  await nextTo(respondent, 'woodworking')
  await expect(activeStep(respondent)).toContainText('Your woodworking')
  await expect(activeStep(respondent)).toContainText('How well do you know each tool?')
}

/** APP-TEMPLATE-REGISTRATIONS-027 — FRM-13 */
async function expectWoodworkerSkipsTheKit(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'ada.w@mail.example',
    name: 'Ada Wren',
    track: 'Woodworking',
  })
  // A woodworker answers the tools, then goes to the date, never to the kit
  await nextTo(respondent, 'woodworking')
  for (const tool of ['saw_experience', 'chisel_experience', 'router_experience']) {
    await pickChoice(respondent, tool, 'Some')
  }
  await nextTo(respondent, 'date')
  await expect(
    respondent.locator('[data-step="electronics"][data-step-active="true"]')
  ).toHaveCount(0)
}

/** APP-TEMPLATE-REGISTRATIONS-028 — FRM-14 */
async function expectRequiredQuestions(page: Page, url: string): Promise<void> {
  const base = await electronics(page.request, url, 'max.k@mail.example', 'Max Klein')
  // An answer without a name is refused
  const { full_name: _name, ...noName } = base
  expect((await sendRegistration(url, noName)).status).toBe(400)
  // A woodworker who leaves a tool unanswered is refused
  const woodworker = { ...base, track: 'Woodworking', saw_experience: 'Some' }
  expect((await sendRegistration(url, woodworker)).status).toBe(400)
  expect(await listRecords(page.request, url, RESPONSES)).toHaveLength(7)
}

/** APP-TEMPLATE-REGISTRATIONS-029 — FRM-16 */
async function expectEmailCollected(page: Page, browser: Browser, url: string): Promise<void> {
  // The first question of the form is the email
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await expect(activeStep(respondent).locator('input').first()).toHaveAttribute('name', 'email')
  // And it is kept on the registration
  await sendRegistration(url, await electronics(page.request, url, 'bo.lin@mail.example', 'Bo Lin'))
  try {
    expect(
      (await recordBy(page.request, url, RESPONSES, ['full_name', 'Bo Lin'])).fields['email']
    ).toBe('bo.lin@mail.example')
  } finally {
    await removeRegistrations(page.request, url, 'bo.lin@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-030 — FRM-20 */
async function expectProgressBar(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  const progress = respondent.getByRole('status', { name: 'Step progress' })
  await expect(progress).toHaveText('Step 1 of 4')
  await answerAboutYou(respondent, {
    email: 'eva.s@mail.example',
    name: 'Eva Sund',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await expect(progress).toHaveText(/^Step [23] of [34]$/)
}

/** APP-TEMPLATE-REGISTRATIONS-031 — FRM-21 */
async function expectConfirmationMessage(page: Page, browser: Browser, url: string): Promise<void> {
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'kim.ho@mail.example',
    name: 'Kim Ho',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')
  await pickChoice(respondent, 'session', String(soldering.fields['choice_label']))
  await activeStep(respondent).getByRole('button', { name: 'Register', exact: true }).click()
  try {
    await expect(respondent.getByRole('heading', { name: 'You are registered' })).toBeVisible()
    await expect(respondent.getByText(/you are on its waitlist/)).toBeVisible()
  } finally {
    await removeRegistrations(page.request, url, 'kim.ho@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-032 — FRM-27 */
async function expectFormTheme(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.emulateMedia({ colorScheme: 'light' })
  await respondent.goto(`${url}${FORM}`)
  await expect(respondent.locator('html')).toHaveAttribute('data-density', 'cozy')
  expect(await respondent.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(
    /Geist/i
  )
}

/** APP-TEMPLATE-REGISTRATIONS-033 — FRM-06 */
async function expectProjectPhotoUpload(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  // The photo is asked on the last section, Your date
  await answerAboutYou(respondent, {
    email: 'pia.holm@mail.example',
    name: 'Pia Holm',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')
  // The engine hides the native file input behind its picker, and keeps its label on it
  const upload = activeStep(respondent).getByLabel(/^A photo of your project/)
  await expect(upload).toHaveAttribute('type', 'file')
  await expect(upload).toHaveAttribute('accept', /image/)
}

/**
 * A field the template would add, written through the form and read back as
 * `stored` (the value itself unless the column reads it back in its own shape).
 */
async function expectFieldKept(
  page: Page,
  url: string,
  answer: {
    readonly email: string
    readonly field: string
    readonly value: unknown
    readonly stored?: unknown
  }
): Promise<void> {
  const { email, field, value } = answer
  const sent = await sendRegistration(url, {
    ...(await electronics(page.request, url, email, 'Rae Lund')),
    [field]: value,
  })
  try {
    expect(sent.status).toBe(201)
    expect((await recordBy(page.request, url, RESPONSES, ['email', email])).fields[field]).toEqual(
      answer.stored ?? value
    )
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-034 — FRM-07 */
const expectReadinessScale = (page: Page, url: string): Promise<void> =>
  expectFieldKept(page, url, { email: 'rae.scale@mail.example', field: 'readiness', value: 4 })

/** APP-TEMPLATE-REGISTRATIONS-035 — FRM-08 */
const expectLastWorkshopRating = (page: Page, url: string): Promise<void> =>
  expectFieldKept(page, url, {
    email: 'rae.rating@mail.example',
    field: 'last_workshop_rating',
    value: 5,
  })

/** APP-TEMPLATE-REGISTRATIONS-036 — FRM-10 */
const expectArrivalTime = (page: Page, url: string): Promise<void> =>
  expectFieldKept(page, url, {
    email: 'rae.time@mail.example',
    field: 'arrival_time',
    value: '09:30',
    // A time column reads back as HH:MM:SS, however it was typed
    stored: '09:30:00',
  })

/** APP-TEMPLATE-REGISTRATIONS-037 — FRM-11 */
async function expectMediaOnTheQuestions(browser: Browser, url: string): Promise<void> {
  // A woodworker is offered a YouTube video, asked of YouTube only once pressed. The
  // template ships a sample video whose title says so, for the operator to replace
  const woodworker = await respondentPage(browser)
  await woodworker.goto(`${url}${FORM}`)
  await answerAboutYou(woodworker, {
    email: 'cora.lind@mail.example',
    name: 'Cora Lind',
    track: 'Woodworking',
  })
  await nextTo(woodworker, 'woodworking')
  await expect(
    activeStep(woodworker).getByRole('button', { name: /^Load .+ from YouTube$/ })
  ).toBeVisible()
  await expect(woodworker.locator('iframe[src*="youtube"]')).toHaveCount(0)
  // An electronics newcomer sees the kit pictured with the components question
  const newcomer = await respondentPage(browser)
  await newcomer.goto(`${url}${FORM}`)
  await answerAboutYou(newcomer, {
    email: 'dev.rao@mail.example',
    name: 'Dev Rao',
    track: 'Electronics',
  })
  await nextTo(newcomer, 'electronics')
  await expect(
    activeStep(newcomer).getByRole('img', {
      name: 'A breadboard, a multimeter and a soldering iron on the bench',
    })
  ).toBeVisible()
}

/** APP-TEMPLATE-REGISTRATIONS-038 — FRM-15 */
async function expectTrackPrefilled(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}?track=Electronics`)
  await expect(
    activeStep(respondent).locator('[role="combobox"][data-name="track"]')
  ).toContainText('Electronics')
}

/** APP-TEMPLATE-REGISTRATIONS-039 — FRM-17 */
async function expectCopyOfTheResponse(page: Page, url: string): Promise<void> {
  const address = mailpit.email('riverside-copy')
  await sendRegistration(url, await electronics(page.request, url, address, 'June Park'))
  try {
    const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
    expect(mail.Subject).toContain('Riverside Makers')
  } finally {
    await removeRegistrations(page.request, url, address)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-040 — FRM-18 */
async function expectEditLinkAfterSubmitting(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'noa.e@mail.example',
    name: 'Noa Eriksen',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')
  await pickChoice(respondent, 'session', String(soldering.fields['choice_label']))
  await activeStep(respondent).getByRole('button', { name: 'Register', exact: true }).click()
  try {
    await expect(respondent.getByRole('link', { name: 'Edit your answers' })).toBeVisible()
  } finally {
    await removeRegistrations(page.request, url, 'noa.e@mail.example')
  }
}

/** The members' evening form, open to signed-in members of the makerspace only. */
const MEMBERS_EVENING = '/forms/members-evening'
const MEMBERS_EVENING_FORM = 'form[data-form-name="members-evening"]'

/** Sam's answer to the members' evening, the same each time it is sent. */
const SAM_EVENING = { attending: 'Yes', bringing: 'Spare clamps for the glue-up' } as const

/** Send Sam's answer to the members' evening with his session (the page's cookie jar). */
const answerMembersEveningAsSam = (page: Page, url: string) =>
  page.request.post(`${url}/api/forms/members-evening/submissions`, { data: SAM_EVENING })

/** A fresh browser page signed in as Priya, a member. */
async function priyaPage(browser: Browser, url: string): Promise<Page> {
  const page = await respondentPage(browser)
  await signIn(page, url, PRIYA)
  return page
}

/** APP-TEMPLATE-REGISTRATIONS-041 — FRM-19 */
async function expectOneAnswerPerMember(page: Page, url: string): Promise<void> {
  // Sam's answer to the members' evening is taken (a later run of this
  // criterion, in the same booted copy, finds it already sent)
  const first = await answerMembersEveningAsSam(page, url)
  expect([201, 403]).toContain(first.status())
  // A second answer from his account is refused as already answered
  const again = await answerMembersEveningAsSam(page, url)
  expect(again.status()).toBe(403)
  expect(((await again.json()) as { readonly error?: string }).error).toBe('already answered')
  // The form no longer offers itself to him, and one answer of his is kept
  await page.goto(`${url}${MEMBERS_EVENING}`)
  await expect(page.locator(MEMBERS_EVENING_FORM)).toHaveCount(0)
  expect(
    (await listRecords(page.request, url, 'members_evening_responses')).filter(
      (r) => r.fields['bringing'] === SAM_EVENING.bringing
    )
  ).toHaveLength(1)
  // And the public registration takes one registration per email and session
  // (the same stranger, from the same address, sends it twice)
  const body = await electronics(page.request, url, 'twice@mail.example', 'Sol Twice')
  const sol = strangerAddress()
  try {
    expect((await sendRegistration(url, body, sol)).status).toBe(201)
    expect((await sendRegistration(url, body, sol)).status).toBeGreaterThanOrEqual(400)
    expect(
      (await listRecords(page.request, url, RESPONSES)).filter(
        (r) => r.fields['email'] === 'twice@mail.example'
      )
    ).toHaveLength(1)
  } finally {
    await removeRegistrations(page.request, url, 'twice@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-042 — FRM-22 */
async function expectClosingDateShown(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  // The form's description is drawn above the form element, not inside it
  await expect(respondent.locator('main .form-description')).toContainText(
    'Registrations close on 31 December 2027'
  )
}

/** APP-TEMPLATE-REGISTRATIONS-043 — FRM-23 */
async function expectSaveForLater(browser: Browser, url: string): Promise<void> {
  // A stranger can save the registration and finish it from a mailed link
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await expect(respondent.getByRole('button', { name: 'Save and continue later' })).toBeVisible()
  // A member's answer to the members' evening is kept under her account as she types
  const bringing = `A box of offcuts, saved at ${Date.now()}`
  const typing = await priyaPage(browser, url)
  await typing.goto(`${url}${MEMBERS_EVENING}`)
  await typing.locator(`${MEMBERS_EVENING_FORM} [name="bringing"]`).fill(bringing)
  await typing.locator(`${MEMBERS_EVENING_FORM} [name="bringing"]`).blur()
  // And her account finds it again in a new session that shares no browser storage:
  // one more sign-in, in a context of its own, reloaded until the save has landed
  // (a sign-in per poll would spend the sign-in limiter for nothing)
  const again = await priyaPage(browser, url)
  try {
    await expect
      .poll(
        async () => {
          await again.goto(`${url}${MEMBERS_EVENING}`)
          return again.locator(`${MEMBERS_EVENING_FORM} [name="bringing"]`).inputValue()
        },
        { timeout: 15_000 }
      )
      .toBe(bringing)
    await expect(again.getByText('Your saved answers were restored.')).toBeVisible()
  } finally {
    await again.context().close()
    await typing.context().close()
  }
}

/** The safety check a newcomer takes before a woodworking session, graded as a quiz. */
const SAFETY_CHECK = '/forms/safety-check'

/** Send one safety check through the form's JSON road, as a stranger with no session. */
const sendSafetyCheck = (
  url: string,
  fields: Readonly<Record<string, unknown>>
): Promise<Response> =>
  fetch(`${url}/api/forms/safety-check/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': strangerAddress() },
    body: JSON.stringify(fields),
  })

/** Delete every safety check sent from `email` (a criterion puts the seed back). */
async function removeSafetyChecks(
  api: APIRequestContext,
  url: string,
  email: string
): Promise<void> {
  for (const row of (await listRecords(api, url, 'safety_checks')).filter(
    (r) => r.fields['email'] === email
  )) {
    await api.delete(`${url}/api/tables/safety_checks/records/${row.id}`)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-044 — FRM-24 */
async function expectSafetyScore(page: Page, url: string): Promise<void> {
  const email = 'quinn.roe@mail.example'
  // Quinn answers both safety questions right
  const sent = await sendSafetyCheck(url, {
    email,
    full_name: 'Quinn Roe',
    safety_goggles: 'Always',
    safety_unplug: 'Before changing a blade',
  })
  expect(sent.status).toBe(201)
  try {
    // The server scores the check against the answer key, whatever the client sent,
    // and the check keeps the answers it was scored on, for the organiser to read
    const check = await recordBy(page.request, url, 'safety_checks', ['email', email])
    expect(check.fields['score']).toBe(2)
    expect(check.fields['safety_goggles']).toBe('Always')
    expect(check.fields['safety_unplug']).toBe('Before changing a blade')
  } finally {
    await removeSafetyChecks(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-045 — FRM-28 */
async function expectBringListFormatted(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  // The description sits above the form element, so it is read from the page's main
  const bring = respondent.locator('main .form-description').getByRole('list').first()
  await expect(bring.getByRole('listitem')).toHaveText([
    'closed-toe shoes',
    'clothes you do not mind getting dusty',
    'long hair tied back',
  ])
}

/** The four components of the electronics kit, as the table lists them. */
const COMPONENTS = ['Breadboard', 'Multimeter', 'Soldering iron', 'Microcontroller board']

/** The order the electronics step draws the components in, read from the HTML it serves. */
async function drawnComponents(url: string): Promise<readonly string[]> {
  const html = await (
    await fetch(`${url}/api/forms/workshop-registration/steps/electronics`)
  ).text()
  return COMPONENTS.filter((label) => html.includes(label)).toSorted(
    (a, b) => html.indexOf(a) - html.indexOf(b)
  )
}

/** APP-TEMPLATE-REGISTRATIONS-059 — FRM-05 */
async function expectComponentsShuffled(url: string): Promise<void> {
  const orders = new Set<string>()
  for (let visit = 0; visit < 10; visit++) {
    const order = await drawnComponents(url)
    // Every visit offers the four components once
    expect([...order].toSorted()).toEqual([...COMPONENTS].toSorted())
    orders.add(order.join(','))
  }
  // And the order changes from one visit to the next
  expect(orders.size).toBeGreaterThan(1)
}

/** APP-TEMPLATE-REGISTRATIONS-060 — FRM-09 */
async function expectElectronicsGrid(page: Page, browser: Browser, url: string): Promise<void> {
  const rows = ['Soldering', 'Reading a circuit diagram', 'Using a multimeter']
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'lia.berg@mail.example',
    name: 'Lia Berg',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  // One row per skill, each answered Never, Some or Confident
  for (const row of rows) {
    const answers = activeStep(respondent).getByRole('radiogroup', { name: row })
    await expect(answers.getByRole('radio')).toHaveCount(3)
    for (const column of ['Never', 'Some', 'Confident']) {
      await expect(answers.getByRole('radio', { name: column, exact: true })).toBeVisible()
    }
  }
  // And the registration keeps the answer of each row, keyed and valued in words, so
  // the team reading the stored answer in the record sheet reads no machine key
  const email = 'lia.berg@mail.example'
  const grid = {
    Soldering: 'Some',
    'Reading a circuit diagram': 'Never',
    'Using a multimeter': 'Confident',
  }
  const sent = await sendRegistration(url, {
    ...(await electronics(page.request, url, email, 'Lia Berg')),
    electronics_experience: grid,
  })
  try {
    expect(sent.status).toBe(201)
    expect(
      (await recordBy(page.request, url, RESPONSES, ['email', email])).fields[
        'electronics_experience'
      ]
    ).toEqual(grid)
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-062 — FRM-25 */
async function expectSafetyResultReleasedAfterReview(page: Page, url: string): Promise<void> {
  const email = 'ines.marlow@mail.example'
  // Ines gets the goggles question right and the blade question wrong
  const sent = await sendSafetyCheck(url, {
    email,
    full_name: 'Ines Marlow',
    safety_goggles: 'Always',
    safety_unplug: 'After changing a blade',
  })
  expect(sent.status).toBe(201)
  const { resultUrl } = (await sent.json()) as { readonly resultUrl?: string }
  expect(resultUrl).toMatch(/^\/forms\/safety-check\/result\/[A-Za-z0-9_-]{22,}$/)
  try {
    // Before an organiser ticks her check, the page only says it awaits review
    const waiting = await (await fetch(`${url}${resultUrl}`)).text()
    expect(waiting).toContain('Your result will appear once your answers are reviewed')
    expect(waiting).not.toContain('Before changing a blade')
    // Sam ticks the check as reviewed
    const check = await recordBy(page.request, url, 'safety_checks', ['email', email])
    const ticked = await page.request.patch(`${url}/api/tables/safety_checks/records/${check.id}`, {
      data: { fields: { released: true } },
    })
    expect(ticked.ok()).toBe(true)
    // Now her page shows her score and the right answer of the question she missed
    const released = await (await fetch(`${url}${resultUrl}`)).text()
    expect(released).toContain('1 out of 2')
    expect(released).toContain('Before changing a blade')
  } finally {
    await removeSafetyChecks(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-063 — FRM-26 */
async function expectSafetyCheckLocked(page: Page, browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${SAFETY_CHECK}`)
  // The questions wait behind Start the quiz, which asks for the full screen
  const start = respondent.getByRole('button', { name: 'Start the quiz' })
  await expect(start).toBeVisible()
  await expect(respondent.getByText('Do you wear safety goggles at the bench?')).toBeHidden()
  await start.click()
  await expect.poll(() => respondent.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  await expect(respondent.getByText('Do you wear safety goggles at the bench?')).toBeVisible()
  // Leaving the full screen is counted and said on the page
  await respondent.evaluate(() => document.exitFullscreen())
  await expect(respondent.getByRole('status')).toContainText('You left the quiz 1 time')
  await expect(respondent.getByRole('button', { name: 'Return to full screen' })).toBeVisible()
  // And the count reaches the organisers on the check
  const email = 'theo.vance@mail.example'
  const sent = await sendSafetyCheck(url, {
    email,
    full_name: 'Theo Vance',
    safety_goggles: 'Always',
    safety_unplug: 'Before changing a blade',
    $quizLeft: 1,
  })
  expect(sent.status).toBe(201)
  try {
    const check = await recordBy(page.request, url, 'safety_checks', ['email', email])
    expect(check.fields['times_left']).toBe(1)
  } finally {
    await removeSafetyChecks(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-066 — FRM-04 */
async function expectOtherChoiceTyped(page: Page, browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  // The question ends on an Other choice of its own, after its three options
  const heard = activeStep(respondent).getByRole('radiogroup', {
    name: 'How did you hear about the workshop?',
  })
  await expect(heard.getByRole('radio')).toHaveCount(4)
  await expect(heard.getByRole('radio').last()).toHaveAccessibleName('Somewhere else')
  // Typing in its box picks it
  await activeStep(respondent)
    .getByRole('textbox', { name: 'Somewhere else, your answer' })
    .fill('The library noticeboard')
  await expect(heard.getByRole('radio', { name: 'Somewhere else' })).toBeChecked()
  // And the typed answer is kept on the registration as written
  const email = 'nell.ward@mail.example'
  const sent = await sendRegistration(url, {
    ...(await electronics(page.request, url, email, 'Nell Ward')),
    heard_about: 'The library noticeboard',
  })
  try {
    expect(sent.status).toBe(201)
    expect(
      (await recordBy(page.request, url, RESPONSES, ['email', email])).fields['heard_about']
    ).toBe('The library noticeboard')
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-067 — FRM-16 */
async function expectAnswerFiledUnderTheAccount(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  // The members' evening asks a signed-in member for no email address
  const priya = await priyaPage(browser, url)
  await priya.goto(`${url}${MEMBERS_EVENING}`)
  await expect(priya.locator(MEMBERS_EVENING_FORM)).toBeVisible()
  await expect(priya.locator(`${MEMBERS_EVENING_FORM} [name="email"]`)).toHaveCount(0)
  // Sam answers it (a later run finds his answer already sent: one per member)
  const sent = await answerMembersEveningAsSam(page, url)
  expect([201, 403]).toContain(sent.status())
  // And the answer is filed under his account, taken from his session
  const session = (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
    readonly user: { readonly id: string }
  }
  const answer = await recordBy(page.request, url, 'members_evening_responses', [
    'bringing',
    SAM_EVENING.bringing,
  ])
  expect(JSON.stringify(answer.fields['answered_by'])).toContain(session.user.id)
}

/** APP-TEMPLATE-REGISTRATIONS-068 — FRM-21 */
async function expectRegisterSomeoneElse(page: Page, browser: Browser, url: string): Promise<void> {
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'eli.moss@mail.example',
    name: 'Eli Moss',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')
  await pickChoice(respondent, 'session', String(soldering.fields['choice_label']))
  await activeStep(respondent).getByRole('button', { name: 'Register', exact: true }).click()
  try {
    await expect(respondent.getByRole('heading', { name: 'You are registered' })).toBeVisible()
    // The thank-you page offers to register someone else
    await respondent.getByRole('button', { name: 'Register someone else' }).click()
    // Which opens the form again on its first section, its answers empty
    await expect(
      respondent.locator('[data-step="about-you"][data-step-active="true"]')
    ).toBeVisible()
    await expect(activeStep(respondent).locator('[name="email"]')).toHaveValue('')
    await expect(activeStep(respondent).locator('[name="full_name"]')).toHaveValue('')
  } finally {
    await removeRegistrations(page.request, url, 'eli.moss@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-069 — FRM-27 */
async function expectHeaderImage(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  const cover = respondent.getByRole('img', { name: 'The workbench at Riverside Makers' })
  const title = respondent.getByRole('heading', { level: 1, name: 'Register for a workshop' })
  await expect(cover).toBeVisible()
  await expect(title).toBeVisible()
  // The photo heads the form, above its title
  const coverBox = await cover.boundingBox()
  const titleBox = await title.boundingBox()
  expect(coverBox).not.toBeNull()
  expect(titleBox).not.toBeNull()
  expect((coverBox?.y ?? 0) + (coverBox?.height ?? 0)).toBeLessThanOrEqual(titleBox?.y ?? 0)
  // And it stays there on the next section
  await answerAboutYou(respondent, {
    email: 'ivo.park@mail.example',
    name: 'Ivo Park',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await expect(cover).toBeVisible()
}

/** Walk a stranger to the last step of the form as an electronics newcomer. */
async function reachTheDate(
  respondent: Page,
  person: { readonly email: string; readonly name: string }
): Promise<void> {
  await answerAboutYou(respondent, { ...person, track: 'Electronics' })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')
}

/** Pick the soldering session on the last step, register, and wait for the confirmation. */
async function registerForSoldering(respondent: Page, choice: string): Promise<void> {
  await pickChoice(respondent, 'session', choice)
  await activeStep(respondent).getByRole('button', { name: 'Register', exact: true }).click()
  await expect(respondent.getByRole('heading', { name: 'You are registered' })).toBeVisible()
}

/** APP-TEMPLATE-REGISTRATIONS-072 — FRM-29 */
async function expectSourceKeptFromTheLink(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const email = 'lea.hoffmann@mail.example'
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}?utm_source=newsletter&ref=maya-iyer`)
  await reachTheDate(respondent, { email, name: 'Lea Hoffmann' })
  // The source and the referrer ride on the last step, never asked
  const step = activeStep(respondent)
  await expect(step.locator('input[type="hidden"][name="utm_source"]')).toHaveValue('newsletter')
  await expect(step.locator('input[type="hidden"][name="ref"]')).toHaveValue('maya-iyer')
  try {
    // And they are kept on her registration
    await registerForSoldering(respondent, String(soldering.fields['choice_label']))
    const row = await recordBy(page.request, url, RESPONSES, ['email', email])
    expect(row.fields['utm_source']).toBe('newsletter')
    expect(row.fields['ref']).toBe('maya-iyer')
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-073 — FRM-30 */
async function expectPhoneWithCountryCode(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  // The first section asks for it, says it is optional, and that the country code comes first
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await expect(activeStep(respondent).getByLabel('Phone (optional)')).toBeVisible()
  await expect(activeStep(respondent)).toContainText('Country code first')
  // And the number is kept on the registration
  await expectFieldKept(page, url, {
    email: 'rae.phone@mail.example',
    field: 'phone',
    value: '+44 20 7946 0958',
  })
}

/** APP-TEMPLATE-REGISTRATIONS-074 — FRM-31 */
async function expectRulesSigned(page: Page, browser: Browser, url: string): Promise<void> {
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const email = 'ines.duval@mail.example'
  const respondent = await respondentPage(browser)
  await respondent.goto(`${url}${FORM}`)
  await reachTheDate(respondent, { email, name: 'Ines Duval' })
  // The rules she agrees to are written above the place she signs
  const pad = activeStep(respondent).getByRole('group', {
    name: 'Sign the workshop rules (optional)',
  })
  await expect(pad).toContainText('use a machine only once I have been shown how')
  // She draws her signature, again if the page was still settling under the first stroke
  const well = pad.locator('canvas')
  await expect(async () => {
    await well.scrollIntoViewIfNeeded()
    const box = await well.boundingBox()
    if (box === null) throw new Error('the signature well has no box')
    await respondent.mouse.move(box.x + 12, box.y + box.height / 2)
    await respondent.mouse.down()
    await respondent.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 6 })
    await respondent.mouse.move(box.x + box.width - 12, box.y + box.height / 2, { steps: 6 })
    await respondent.mouse.up()
    await expect(pad.getByRole('button', { name: 'Clear' })).toBeEnabled({ timeout: 1000 })
  }).toPass({ timeout: 15_000 })
  try {
    // And it is kept on her registration, as she drew it. The sentence stored beside it is
    // left out here: the engine keeps its translation key (see the story's table of gaps)
    await registerForSoldering(respondent, String(soldering.fields['choice_label']))
    const row = await recordBy(page.request, url, RESPONSES, ['email', email])
    expect(row.fields['workshop_rules_signature']).toMatchObject({
      method: 'drawn',
      image: expect.stringMatching(/\.png$/),
    })
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-075 — FRM-32 */
async function expectFormInGerman(browser: Browser, url: string): Promise<void> {
  const respondent = await respondentPage(browser)
  // The form follows the language named in its link
  await respondent.goto(`${url}${FORM}?lang=de`)
  await expect(
    respondent.getByRole('heading', { level: 1, name: 'Für einen Workshop anmelden' })
  ).toBeVisible()
  // Its questions too
  await expect(activeStep(respondent).getByLabel('Telefon (optional)')).toBeVisible()
}

test.describe('US-TEMPLATE-REGISTRATIONS-004: Questions, sections and settings', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('hello@riverside-makers.example', { fromName: 'Riverside Makers' })
  )

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-REGISTRATIONS-022: FRM-01 · the form answers at its own address with no account, and a response sent there lands in the sheet as Confirmed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a stranger with no session
      // WHEN: they open the form, and a response is sent to it
      // THEN: the form is there, and the response is a Confirmed registration
      await expectFormAtItsAddress(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-023: FRM-02 · the form fits a phone screen with nothing running off its side',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger on a phone-sized screen
      // WHEN: they open the form
      // THEN: the first step and its Next button fit the width
      await expectFormOnAPhone(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-024: FRM-03 · the form refuses an email answer that is not an email, and writes nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the registration form
      // WHEN: a response gives not-an-email as its email
      // THEN: it is refused with 400, and the registrations stay seven
      await expectAnswersValidated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-025: FRM-04 · the components question takes several of four answers, and the date question offers the four open sessions',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger who picked Electronics
      // WHEN: they open the components question, then the date question
      // THEN: four components are offered, then four sessions
      await expectChoiceQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-026: FRM-12 · each section opens with its title, and the woodworking one with its description',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger who picked Woodworking
      // WHEN: they move from About you to the woodworking section
      // THEN: each section names itself, and the second says how to answer
      await expectStepTitles(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-027: FRM-13 · a woodworker goes from the tools to the date and never to the kit question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger who picked Woodworking
      // WHEN: they answer the tools and press Next
      // THEN: the date section opens, and the electronics kit section never did
      await expectWoodworkerSkipsTheKit(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-028: FRM-14 · the form refuses a response without a name, and a woodworker who leaves a tool unanswered',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the registration form
      // WHEN: a response omits the name, then a woodworker answers one tool of three
      // THEN: both are refused, and the registrations stay seven
      await expectRequiredQuestions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-029: FRM-16 · the form asks for the email first and keeps it on the registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a stranger, and a response from Bo Lin
      // WHEN: the form opens, and the response is read back
      // THEN: email is the first question, and the registration holds Bo Lin's email
      await expectEmailCollected(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-030: FRM-20 · the form tells the respondent which section of how many they are on, and moves on with each',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger on the first section
      // WHEN: they move to the next one
      // THEN: Step 1 of 4 moves on to the next step
      await expectProgressBar(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-031: FRM-21 · after registering, the respondent reads You are registered and what happens if the date was full',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a stranger registering for the soldering session
      // WHEN: they press Register
      // THEN: the thank-you page says You are registered and explains the waitlist
      await expectConfirmationMessage(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-032: FRM-27 · the form runs at the cozy density, in the Geist face the platform hosts itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger with no session
      // WHEN: they open the form
      // THEN: it is cozy and set in Geist
      await expectFormTheme(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-033: FRM-06 · the template asks for a photo of the respondent project, as an image file',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the form carries a file question limited to images
      // WHEN: a stranger reaches the Your date section
      // THEN: the photo question takes an image file
      await expectProjectPhotoUpload(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-034: FRM-07 · the template asks how ready the respondent feels, on a scale from 1, Nervous, to 5, Ready',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where registrations carry readiness and the form asks it
      // WHEN: a response answers 4
      // THEN: the registration keeps 4
      await expectReadinessScale(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-035: FRM-08 · the template asks the respondent to rate their last workshop out of five stars',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where registrations carry a rating and the form asks it
      // WHEN: a response gives five stars
      // THEN: the registration keeps 5
      await expectLastWorkshopRating(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-036: FRM-10 · the template asks the time of day the respondent can arrive',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where registrations carry an arrival time and the form asks it
      // WHEN: a response answers 09:30
      // THEN: the registration keeps 09:30
      await expectArrivalTime(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-037: FRM-11 · the template shows a YouTube video on the woodworking section and a picture of the kit with the components question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where a woodworking question carries a YouTube video and the components question a picture
      // WHEN: a woodworker reaches the tools, and an electronics newcomer the kit
      // THEN: the video waits behind its button, nothing asked of YouTube, and the kit picture is described
      await expectMediaOnTheQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-038: FRM-15 · the template lets a link prefill the form, the track read from the address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the form declares its track prefill
      // WHEN: a stranger follows a link carrying track=Electronics
      // THEN: the track question already reads Electronics
      await expectTrackPrefilled(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-039: FRM-17 · the template emails each respondent a copy of their registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a form automation emails the respondent, and SMTP set
      // WHEN: a response is sent
      // THEN: its address receives an email naming Riverside Makers
      await expectCopyOfTheResponse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-040: FRM-18 · the template lets a respondent change their answers from a link on the thank-you page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the form allows editing after submission
      // WHEN: a stranger registers
      // THEN: the thank-you page offers Edit your answers
      await expectEditLinkAfterSubmitting(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-041: FRM-19 · the template takes one answer per member to the members evening, and one registration per email and session',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the members evening takes one answer per account and registrations are unique by email and session
      // WHEN: Sam answers the members evening twice, and a registration is sent twice
      // THEN: his second answer is refused as already answered, and one registration remains
      await expectOneAnswerPerMember(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-042: FRM-22 · the template sets a closing date on the form and says on it when registrations close',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the form declares its closing date and its description names it
      // WHEN: a stranger opens the form
      // THEN: its description says registrations close on 31 December 2027
      await expectClosingDateShown(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-043: FRM-23 · the template lets a stranger save the registration and finish it later, and keeps a member answer to the members evening as she types',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the registration saves and resumes and the members evening autosaves
      // WHEN: a stranger opens the registration, and Priya types on the members evening then signs in afresh
      // THEN: Save and continue later is offered, and her typed answer is restored with a notice
      await expectSaveForLater(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-044: FRM-24 · the template grades the safety check as a quiz, and two right answers score 2 on the check, which keeps both answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the safety check names the right answer of its two questions and a score column
      // WHEN: a newcomer answers both right
      // THEN: the server writes 2 into the check's score, and the check holds Always and Before changing a blade
      await expectSafetyScore(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-045: FRM-28 · the template lists what to bring as a bulleted list in the form description',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the form description holds the list
      // WHEN: a stranger opens the form
      // THEN: the three things to bring are drawn as a bulleted list
      await expectBringListFormatted(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-059: FRM-05 · the template lists the electronics components in a new order at each visit, so no component is always offered first',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the form shuffles the options of components_owned
      // WHEN: the electronics section is drawn ten times
      // THEN: each draw offers the four components, and the order changes
      await expectComponentsShuffled(app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-060: FRM-09 · the template asks electronics newcomers how well they know three skills as one grid, each row answered Never, Some or Confident, and keeps the grid on the registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where registrations carry electronics_experience and the form asks it as a matrix
      // WHEN: a stranger who picked Electronics reaches the kit section, and a response answers the grid
      // THEN: one radio group per skill, and the registration keeps the three answers
      await expectElectronicsGrid(page, browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-062: FRM-25 · the template adds a safety check graded as a quiz, whose result page waits until an organiser ticks the check, then shows the score and the right answer of each question missed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a safety-check form grades two questions and releases the result after review
      // WHEN: a newcomer sends a check with one wrong answer, and Sam ticks it as reviewed
      // THEN: her result page waits for the review, then says 1 out of 2 and the right answer she missed
      await expectSafetyResultReleasedAfterReview(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-063: FRM-26 · the template opens the safety check in full screen behind a Start the quiz button, says each time a newcomer leaves it, and keeps the count on the check',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the safety check declares a locked mode with a times_left column
      // WHEN: a stranger starts the quiz and leaves the full screen once, and a check is sent with that count
      // THEN: the page says she left once, and the stored check holds 1
      await expectSafetyCheckLocked(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-066: FRM-04 · the template asks how the respondent heard of the workshop, with a Somewhere else choice whose typed answer is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where About you asks how they heard, with three options and an Other choice
      // WHEN: a stranger types in the Other box, and a response sends a typed answer
      // THEN: typing picks Somewhere else, and the registration keeps the words typed
      await expectOtherChoiceTyped(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-067: FRM-16 · the template files an answer to the members evening under the account that sent it, with no email typed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the members evening asks a signed-in member and records who answered
      // WHEN: Priya opens it, and Sam answers it
      // THEN: no email question is asked, and Sam's answer is filed under his account
      await expectAnswerFiledUnderTheAccount(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-068: FRM-21 · the template offers Register someone else on the thank-you page, which opens the form again empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, whose success page carries a reset action
      // WHEN: a stranger registers and presses Register someone else
      // THEN: the form opens again on About you, with no answer kept
      await expectRegisterSomeoneElse(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-069: FRM-27 · the template heads the form with the workbench photo above its title, on every section',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the form declares its cover image
      // WHEN: a stranger opens the form and moves to the next section
      // THEN: the described workbench photo sits above the title, and stays there
      await expectHeaderImage(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-072: FRM-29 · the utm_source and ref of the link are kept with the registration as hidden fields, never asked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a link to the form carrying utm_source=newsletter and ref=maya-iyer
      // WHEN: Lea opens it, walks to the last section and registers
      // THEN: both ride on that section unseen, and her registration keeps them
      await expectSourceKeptFromTheLink(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-073: FRM-30 · the form asks for an optional phone number, country code first, and keeps it on the registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the registration form
      // WHEN: a stranger reads its first section, and a registration gives a number with its country code
      // THEN: the question is there, marked optional, and the number is kept
      await expectPhoneWithCountryCode(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-074: FRM-31 · someone registering can sign the workshop rules on the last section, optional, and the signature is kept on the registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: Ines on the last section of the form, the workshop rules written there
      // WHEN: she draws her signature and registers
      // THEN: her registration keeps the signature she drew
      await expectRulesSigned(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-075: FRM-32 · the form reads in German when its link ends in ?lang=de',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the registration form, declared in English and in German
      // WHEN: a stranger opens its link ending in ?lang=de
      // THEN: the title and the questions are in German
      await expectFormInGerman(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-FRM-REGRESSION: a stranger answers the form, section by section, and the answers are checked',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-REGISTRATIONS-033: the template asks for a photo of the respondent project,', async () => {
        await expectProjectPhotoUpload(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-034: the template asks how ready the respondent feels, on a', async () => {
        await expectReadinessScale(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-035: the template asks the respondent to rate their last', async () => {
        await expectLastWorkshopRating(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-036: the template asks the time of day the respondent can arrive', async () => {
        await expectArrivalTime(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-037: the template shows a YouTube video on the woodworking', async () => {
        await expectMediaOnTheQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-038: the template lets a link prefill the form, the track', async () => {
        await expectTrackPrefilled(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-039: the template emails each respondent a copy of their', async () => {
        await expectCopyOfTheResponse(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-040: the template lets a respondent change their answers from', async () => {
        await expectEditLinkAfterSubmitting(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-041: the template takes one answer per member to the members', async () => {
        await expectOneAnswerPerMember(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-042: the template sets a closing date on the form and says on', async () => {
        await expectClosingDateShown(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-044: the template grades the safety check as a quiz, and two', async () => {
        await expectSafetyScore(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-045: the template lists what to bring as a bulleted list in', async () => {
        await expectBringListFormatted(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-059: the template lists the electronics components in a new', async () => {
        await expectComponentsShuffled(url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-060: the template asks electronics newcomers how well they', async () => {
        await expectElectronicsGrid(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-063: the template opens the safety check in full screen', async () => {
        await expectSafetyCheckLocked(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-066: the template asks how the respondent heard of the', async () => {
        await expectOtherChoiceTyped(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-067: the template files an answer to the members evening', async () => {
        await expectAnswerFiledUnderTheAccount(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-068: the template offers Register someone else on the', async () => {
        await expectRegisterSomeoneElse(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-069: the template heads the form with the workbench photo', async () => {
        await expectHeaderImage(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-022: the form at its address', async () => {
        await expectFormAtItsAddress(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-023: on a phone', async () => {
        await expectFormOnAPhone(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-024: validation', async () => {
        await expectAnswersValidated(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-025: choice questions', async () => {
        await expectChoiceQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-026: section titles', async () => {
        await expectStepTitles(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-027: going to a section by answer', async () => {
        await expectWoodworkerSkipsTheKit(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-028: required questions', async () => {
        await expectRequiredQuestions(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-029: the email collected', async () => {
        await expectEmailCollected(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-030: the progress bar', async () => {
        await expectProgressBar(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-031: the confirmation message', async () => {
        await expectConfirmationMessage(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-032: the theme', async () => {
        await expectFormTheme(browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-072: where the visitor came from', async () => {
        await expectSourceKeptFromTheLink(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-073: a phone number, optional', async () => {
        await expectPhoneWithCountryCode(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-074: the workshop rules, signed', async () => {
        await expectRulesSigned(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-075: the form in German', async () => {
        await expectFormInGerman(browser, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-REGISTRATIONS-062 (a released quiz needs a table
      // everyone may read, which would publish the newcomers' names and addresses)

      await test.step('APP-TEMPLATE-REGISTRATIONS-043: the template lets a stranger save the registration and', async () => {
        await expectSaveForLater(browser, url)
      })
    }
  )
})
