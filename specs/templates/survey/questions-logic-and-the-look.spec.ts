/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CONSENT_STATEMENT,
  IRIS,
  SURVEY,
  activeStep,
  answerUpTo,
  asStranger,
  choiceTrigger,
  createRecord,
  listRecords,
  nextTo,
  pickChoice,
  pressUntilOpen,
  removeResponses,
  responseFields,
  scaffoldFile,
  sendAsVolunteer,
  sendSurvey,
  signIn,
  signatureOf,
  stepHtml,
  useSeededTemplate,
} from './northlight'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: questions, logic and the look (area FRM)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-004)
 * Rows: docs/user-stories/template-apps/survey/stories.md, FRM-01 to FRM-41
 *
 * Every criterion asserts what the survey does, and the regression replays them all. Every
 * respondent answers in a fresh browser context; a step a criterion only reads is fetched as the
 * form loads it (`stepHtml`). The app boots with NORTHLIGHT_TEAM_CALENDAR pointing at a local feed
 * of the research team's calendar, busy for the coming week, and with a mail server, without which
 * a form is never offered to be saved for later.
 */

const mailpit = new MailpitHelper()

// ── The criteria at level a ───────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-017 — FRM-01 */
async function expectSurveyPublicAndKept(page: Page, browser: Browser, url: string) {
  await asStranger(browser, async (respondent) => {
    const response = await respondent.goto(`${url}${SURVEY}`)
    expect(response?.status()).toBe(200)
  })
  expect(await listRecords(page.request, url, 'research_survey_responses')).toHaveLength(6)
}

/** APP-TEMPLATE-SURVEY-018 — FRM-02 */
async function expectWelcomeLines(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // The title and the welcome line open the survey, above its first question
    await expect(
      page.getByRole('heading', { level: 1, name: 'How does your team run research?' })
    ).toBeVisible()
    await expect(
      page.getByText('A few short questions about how your product team learns from its users.')
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-019 — FRM-03 */
async function expectTextQuestions(browser: Browser, url: string) {
  // The frequency as a scale from 1 to 7, its two ends named, never a number box
  const frequency = await stepHtml(url, 'frequency')
  expect(frequency).not.toContain('type="number"')
  await asStranger(browser, async (page) => {
    await page.setContent(frequency)
    const scale = page.getByRole('radiogroup', { name: /How often does your team talk to users\?/ })
    await expect(scale.getByRole('radio')).toHaveCount(7)
    await expect(scale.getByRole('radio', { name: '1', exact: true })).toHaveCount(1)
    await expect(scale.getByRole('radio', { name: '7', exact: true })).toHaveCount(1)
    await expect(page.getByText('Almost never')).toHaveCount(1)
    await expect(page.getByText('Every week')).toHaveCount(1)
  })
  // A free answer for the pain, an email for the interview
  expect(await stepHtml(url, 'pain')).toContain('<textarea')
  expect(await stepHtml(url, 'panel')).toMatch(
    /type="email"[^>]*name="email"|name="email"[^>]*type="email"/
  )
}

/** APP-TEMPLATE-SURVEY-020 — FRM-04 */
async function expectChoiceQuestions(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // The role, one choice among six
    await choiceTrigger(page, 'role').click()
    await expect(page.getByRole('option')).toHaveCount(6)
    await page.getByRole('option', { name: 'Engineer', exact: true }).click()
  })
  // The methods several choices, the interview a yes or no box
  expect(await stepHtml(url, 'methods')).toContain('data-island="select"')
  expect(await stepHtml(url, 'panel')).toContain('type="checkbox"')
}

/** APP-TEMPLATE-SURVEY-021 — FRM-06 */
async function expectRating(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'satisfaction')
    // Five stars
    await expect(activeStep(page).getByRole('radio')).toHaveCount(5)
    await expect(activeStep(page).getByRole('radio', { name: '5 of 5' })).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-022 — FRM-07 */
async function expectRecommendScale(url: string) {
  const html = await stepHtml(url, 'recommend')
  // A number from 0 to 10, its two ends worded by the scale itself
  expect(html).toContain('name="likely_to_recommend"')
  expect(html).toContain('Not at all likely')
  expect(html).toContain('Extremely likely')
}

/** APP-TEMPLATE-SURVEY-023 — FRM-16 */
async function expectInterviewGroup(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'panel')
    // The interview question and the address it needs, asked together on one step
    await activeStep(page)
      .getByRole('checkbox', { name: /follow-up interview/ })
      .check()
    await expect(activeStep(page).getByText('Where can we reach you?')).toBeVisible()
    await expect(
      activeStep(page).getByRole('checkbox', { name: /follow-up interview/ })
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-024 — FRM-17 */
async function expectEmailByAnswer(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'panel')
    const email = activeStep(page).getByText('Where can we reach you?')
    const join = activeStep(page).getByRole('checkbox', { name: /follow-up interview/ })
    await expect(email).toBeHidden()
    // Ticked, the address is asked, and needed before the panel step sends the answers
    await join.check()
    await expect(email).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Send my answers', exact: true }).click()
    await expect(activeStep(page).locator('[data-field-error="email"]')).toHaveText(
      'Answer this question to go on'
    )
    // Unticked again, it leaves
    await join.uncheck()
    await expect(email).toBeHidden()
  })
}

/** APP-TEMPLATE-SURVEY-025 — FRM-18 */
async function expectScoreComputed(page: Page, url: string) {
  const pain = 'Recruiting participants takes weeks every time.'
  try {
    const added = await createRecord(
      page.request,
      url,
      'research_survey_responses',
      responseFields(pain, { research_frequency: 5, satisfaction: 4 })
    )
    const stored = (await listRecords(page.request, url, 'research_survey_responses')).find(
      (r) => r.id === added.id
    )
    // 5 for the frequency, plus twice a satisfaction of 4
    expect(Number(stored?.fields['score'])).toBe(13)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-026 — FRM-20 */
async function expectSourceHidden(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'panel', '?utm_source=newsletter')
    // The source from the link rides on the last step, never asked
    await expect(activeStep(page).locator('input[type="hidden"][name="utm_source"]')).toHaveValue(
      'newsletter'
    )
  })
}

/** APP-TEMPLATE-SURVEY-027 — FRM-24 */
async function expectProgress(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // Twelve steps on every respondent's path, counted the same from the first screen on
    await expect(page.getByText('Step 1 of 12', { exact: true })).toBeVisible()
    await pickChoice(page, 'role', 'Founder')
    await nextTo(page, 'team-size')
    await expect(page.getByText('Step 2 of 12', { exact: true })).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Previous' }).click()
    await expect(page.locator('[data-step="role"][data-step-active="true"]')).toBeVisible()
    await expect(page.getByText('Step 1 of 12', { exact: true })).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-028 — FRM-25 */
async function expectOneQuestionAtATime(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // One question on the screen
    await expect(activeStep(page).locator('label')).toHaveCount(1)
    await pickChoice(page, 'role', 'Founder')
    // And the keyboard moves on: Enter on Next shows the next question
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-step="team-size"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-029 — FRM-30 */
async function expectRobotTrap(page: Page, url: string) {
  const before = (await listRecords(page.request, url, 'research_survey_responses')).length
  const refused = await fetch(`${url}/api/forms/research-survey/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...responseFields('spam'), _hp: 'http://spam.example' }),
  })
  expect(refused.status).toBe(400)
  expect(await listRecords(page.request, url, 'research_survey_responses')).toHaveLength(before)
}

/** The page's type and its primary colour. */
async function themeOf(page: Page): Promise<readonly [string, string]> {
  return page.evaluate(() => [
    getComputedStyle(document.body).fontFamily,
    getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(),
  ])
}

/** APP-TEMPLATE-SURVEY-030 — FRM-31 */
async function expectTheme(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    const [font, primary] = await themeOf(page)
    expect(font).toContain('Geist')
    const next = activeStep(page).getByRole('button', { name: 'Next', exact: true })
    expect(await next.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(primary)
  })
}

/** APP-TEMPLATE-SURVEY-031 — FRM-32 */
async function expectOneBrand(page: Page, browser: Browser, url: string) {
  // The survey and the team's pages wear the same type and colours
  await page.goto(`${url}/`)
  const team = await themeOf(page)
  await asStranger(browser, async (respondent) => {
    await respondent.goto(`${url}${SURVEY}`)
    expect(await themeOf(respondent)).toEqual(team)
  })
}

/** APP-TEMPLATE-SURVEY-032 — FRM-39 */
async function expectQuestionSettings(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // A required question refuses to move on empty
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    await expect(activeStep(page).getByText('Answer this question to go on')).toBeVisible()
  })
  // A free answer shows its placeholder
  expect(await stepHtml(url, 'pain')).toContain('placeholder="Type your answer here"')
}

// ── The criteria at level b ───────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-033 — FRM-10 */
async function expectLastStudyDate(url: string) {
  const html = await stepHtml(url, 'last-study')
  expect(html).toContain('When did you last run a study?')
  expect(html).toContain('date-picker')
}

/** APP-TEMPLATE-SURVEY-034 — FRM-11 */
async function expectResearchPlanUpload(url: string) {
  expect(await stepHtml(url, 'pain')).toMatch(/type="file"[^>]*name="research_plan"/)
}

/** APP-TEMPLATE-SURVEY-035 — FRM-13 */
async function expectInterviewConsentSigned(browser: Browser, url: string) {
  // The consent is asked on the panel step itself, there is no step of its own
  expect(await stepHtml(url, 'consent')).toBe('')
  const html = await stepHtml(url, 'panel')
  expect(html).toContain('Sign the interview consent')
  expect(html).toContain('signature')
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'panel')
    // Shown once the interview is ticked at the latest, with the words she agrees to
    await activeStep(page)
      .getByRole('checkbox', { name: /follow-up interview/ })
      .check()
    await expect(activeStep(page).getByText('Sign the interview consent')).toBeVisible()
    await expect(activeStep(page).getByText(CONSENT_STATEMENT)).toBeVisible()
    await expect(activeStep(page).locator('canvas').first()).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-036 — FRM-14 */
async function expectVideoAnswer(url: string) {
  // A file question accepting video, whichever order the input writes its attributes in
  expect(await stepHtml(url, 'pain')).toMatch(
    /name="video_answer"[^>]*accept="[^"]*video\/|accept="[^"]*video\/[^"]*"[^>]*name="video_answer"/
  )
}

/** APP-TEMPLATE-SURVEY-037 — FRM-19 */
async function expectRoleRecalled(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerUpTo(page, url, 'satisfaction')
    // The earlier answer recalled in the question
    await expect(activeStep(page)).toContainText('In your role as Product manager')
  })
}

/** APP-TEMPLATE-SURVEY-038 — FRM-21 */
async function expectEndingOfItsOwn(page: Page, browser: Browser, url: string) {
  const pain = 'Nobody reads the research reports we write.'
  try {
    await asStranger(browser, async (respondent) => {
      await sendSurvey(respondent, url, pain)
      // A respondent who declines the interview ends on an ending of their own
      await expect(respondent.getByText('Thanks for your time')).toBeVisible()
    })
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-039 — FRM-22 */
async function expectCommunityRedirect(page: Page, browser: Browser, url: string) {
  const pain = 'Our stakeholders skip the research readouts.'
  try {
    await asStranger(browser, async (respondent) => {
      await respondent.route('https://community.northlight.example/**', (route) =>
        route.fulfill({ status: 200, body: 'community' })
      )
      await sendSurvey(respondent, url, pain, '?utm_source=community')
      // A respondent from the community link lands on the community page
      await respondent.waitForURL(/^https:\/\/community\.northlight\.example\//)
    })
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-040 — FRM-23 */
async function expectMaturityQuiz(browser: Browser, url: string) {
  // Each answer is worth points, the server adds them up, and the ending follows the score
  const takeQuiz = async (cadence: string, sharing: string, ending: string) => {
    await asStranger(browser, async (page) => {
      const response = await page.goto(`${url}/forms/research-maturity`)
      expect(response?.status()).toBe(200)
      await expect(
        page.getByRole('heading', { level: 1, name: 'How mature is your research?' })
      ).toBeVisible()
      await page
        .getByRole('radiogroup', { name: 'How often do you talk to users?' })
        .getByRole('radio', { name: cadence, exact: true })
        .check()
      await page
        .getByRole('radiogroup', { name: 'Do you share findings with the whole team?' })
        .getByRole('radio', { name: sharing, exact: true })
        .check()
      await page.getByRole('button', { name: 'See my result' }).click()
      await expect(page.getByText(ending)).toBeVisible()
    })
  }
  // Every week (2 points) and Always (2 points): a score of 4, the leaders' ending
  await takeQuiz('Every week', 'Always', 'You run research like a leader')
  // Rarely and Never, no point each: a score of 0, the starters' ending
  await takeQuiz('Rarely', 'Never', 'A good start')
}

/** APP-TEMPLATE-SURVEY-041 — FRM-26 */
async function expectSaveForLater(page: Page, browser: Browser, url: string) {
  await asStranger(browser, async (respondent) => {
    await respondent.goto(`${url}${SURVEY}`)
    // A respondent who is not signed in saves her answers and is mailed a link to finish,
    // from a button drawn under the steps
    await expect(respondent.getByRole('button', { name: 'Save and continue later' })).toBeVisible()
  })
  // The draft is kept on the server at the step it was saved on, and nothing reaches the table
  const before = (await listRecords(page.request, url, 'research_survey_responses')).length
  const saved = await fetch(`${url}/api/forms/research-survey/drafts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'noor.haddad@quillworks.example',
      data: { role: 'Founder' },
      step: 'team-size',
    }),
  })
  expect(saved.status).toBe(201)
  expect(await listRecords(page.request, url, 'research_survey_responses')).toHaveLength(before)
}

/** APP-TEMPLATE-SURVEY-042 — FRM-28 */
async function expectLastYearClosed(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // Last year's survey closed on its date: its page shows the template's own notice
    const response = await page.goto(`${url}/forms/research-survey-2025`)
    expect(response?.status()).toBe(200)
    await expect(page.getByText('The 2025 survey is closed')).toBeVisible()
  })
  // And an answer sent to it is refused
  const late = await fetch(`${url}/api/forms/research-survey-2025/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(responseFields('A late answer to last year.')),
  })
  expect(late.status).toBe(403)
  expect(await late.text()).toMatch(/form closed/i)
  // And this year's survey stops taking answers at a response limit the template declares
  expect(await scaffoldFile('config/forms/research-survey.yaml')).toMatch(/maxSubmissions: \d+/)
}

/** APP-TEMPLATE-SURVEY-043 — FRM-29 */
async function expectRepeatRefused(page: Page, browser: Browser, url: string) {
  const pain = 'We never hear back from the people we interview.'
  try {
    await asStranger(browser, async (respondent) => {
      await sendSurvey(respondent, url, pain)
      await expect(respondent.getByText('Thanks for your time')).toBeVisible()
      // The same browser opening the survey again is told it has already answered
      await respondent.goto(`${url}${SURVEY}`)
      await expect(
        respondent.getByText('You have already answered this form. Thank you.')
      ).toBeVisible()
      await expect(activeStep(respondent)).toHaveCount(0)
    })
    // One answer kept, never two
    const sent = (await listRecords(page.request, url, 'research_survey_responses')).filter(
      (r) => r.fields['biggest_pain'] === pain
    )
    expect(sent).toHaveLength(1)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-044 — FRM-33 */
async function expectOwnTypeface(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    const heading = page.getByRole('heading', { level: 1 })
    expect(await heading.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Inter')
  })
}

/** APP-TEMPLATE-SURVEY-045 — FRM-34 */
async function expectNoBadge(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    await expect(page.locator('[data-sovrium-badge]')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-SURVEY-046 — FRM-35 */
async function expectFrenchSurvey(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // The link of the French newsletter opens the survey with ?lang=fr
    await page.goto(`${url}${SURVEY}?lang=fr`)
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Comment ton équipe mène-t-elle sa recherche ?',
      })
    ).toBeVisible()
    await expect(page.getByText('Quel est ton rôle ?')).toBeVisible()
    // The study page at /fr/study reads in French, around the survey in French
    await page.goto(`${url}/fr/study`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Aide-nous à comprendre la recherche produit' })
    ).toBeVisible()
    await expect(page.getByRole('link', { name: "Connexion de l'équipe" })).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Le questionnaire' }).getByText('Quel est ton rôle ?')
    ).toBeVisible()
  })
  // A browser that asks for French is not followed: /study and the team's pages stay English
  const french = await browser.newContext({
    locale: 'fr-FR',
    extraHTTPHeaders: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
  })
  try {
    const page = await french.newPage()
    const study = await page.goto(`${url}/study`)
    expect(study?.url()).toBe(`${url}/study`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Help us understand product research' })
    ).toBeVisible()
    await signIn(page, url, IRIS)
    for (const [path, heading] of [
      ['/', 'Summary'],
      ['/panel', 'Panelists'],
    ] as const) {
      const answered = await page.goto(`${url}${path}`)
      // Answered in place, never sent on to /fr
      expect(answered?.request().redirectedFrom(), path).toBeNull()
      await expect(page).toHaveURL(`${url}${path}`)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    }
  } finally {
    await french.close()
  }
}

/** APP-TEMPLATE-SURVEY-047 — FRM-36 */
async function expectNothingToConsentTo(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    const elsewhere: string[] = []
    const home = new URL(url).host
    page.on('request', (request) => {
      if (new URL(request.url()).host !== home) elsewhere.push(request.url())
    })
    await page.goto(`${url}${SURVEY}`)
    await expect(activeStep(page)).toBeVisible()
    // Opening the survey stores no cookie and reaches no other site
    expect(await page.context().cookies()).toEqual([])
    expect(elsewhere).toEqual([])
    // So there is nothing to ask consent for, and no banner asks
    await expect(page.locator('[data-consent-banner]')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-SURVEY-048 — FRM-38 */
async function expectCompanyAddress(url: string) {
  const html = await stepHtml(url, 'panel')
  for (const part of ['company_street', 'company_city', 'company_country']) {
    expect(html, part).toContain(`name="${part}"`)
  }
}

/** APP-TEMPLATE-SURVEY-049 — FRM-40 */
async function expectOwnWarning(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    // The template's own words, in place of Sovrium's This field is required
    await expect(activeStep(page).getByText('Answer this question to go on')).toBeVisible()
    await expect(activeStep(page).getByText('This field is required')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-SURVEY-050 — FRM-41 */
async function expectHeavyResearcherTag(page: Page, url: string) {
  const pain = 'We test every week but never synthesise.'
  try {
    const added = await createRecord(
      page.request,
      url,
      'research_survey_responses',
      responseFields(pain, { research_frequency: 7 })
    )
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'research_survey_responses')).find(
            (r) => r.id === added.id
          )?.fields['segment']
      )
      .toBe('Heavy researcher')
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-078 — FRM-08 */
async function expectTasksRanked(browser: Browser, url: string) {
  const html = await stepHtml(url, 'priorities')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // The four research tasks are listed to be put in order, the hardest on top
    const tasks = page.getByRole('list', { name: 'Rank these tasks, the hardest on top' })
    await expect(tasks.getByRole('listitem')).toHaveCount(4)
    for (const task of ['Recruiting', 'Scheduling', 'Synthesis', 'Sharing findings']) {
      await expect(tasks.getByRole('listitem').filter({ hasText: task })).toHaveCount(1)
    }
  })
}

/** APP-TEMPLATE-SURVEY-079 — FRM-09 */
async function expectToolsGrid(browser: Browser, url: string) {
  const html = await stepHtml(url, 'tools')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // One row per kind of tool, each rated Poor, Fair or Good
    for (const tool of ['Recruiting panel', 'Video calls', 'Note taking']) {
      const answers = page.getByRole('radiogroup', { name: tool })
      await expect(answers.getByRole('radio')).toHaveCount(3)
      for (const column of ['Poor', 'Fair', 'Good']) {
        await expect(answers.getByRole('radio', { name: column, exact: true })).toHaveCount(1)
      }
    }
  })
}

/** APP-TEMPLATE-SURVEY-080 — FRM-05 */
async function expectSettingByPicture(browser: Browser, url: string) {
  const html = await stepHtml(url, 'setting')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // Four cards, each a picture above its label, one of them chosen
    const settings = page.getByRole('radiogroup', {
      name: 'Where do most of your interviews happen?',
    })
    await expect(settings.getByRole('radio')).toHaveCount(4)
    for (const setting of ['Lab', 'Office', 'Remote', 'Field']) {
      await expect(settings.getByRole('radio', { name: setting, exact: true })).toHaveCount(1)
    }
    await expect(settings.locator('img')).toHaveCount(4)
  })
}

/** APP-TEMPLATE-SURVEY-082 — FRM-37 */
async function expectContactQuestionShared(browser: Browser, url: string) {
  const question = 'May we contact you about your answers?'
  await asStranger(browser, async (page) => {
    // The survey asks it, written once there on its panel step
    const panel = await stepHtml(url, 'panel')
    expect(panel.split(`</span>${question}</label>`)).toHaveLength(2)
    // The research maturity quiz places the same question, in the same words
    await page.goto(`${url}/forms/research-maturity`)
    await expect(page.getByRole('checkbox', { name: question })).toBeVisible()
  })
  const config = await scaffoldFile('config/forms/research-maturity.yaml')
  expect(config).toMatch(/kind: question-ref/)
  expect(config).toMatch(/form: research-survey/)
}

/** The research team's own calendar, as its iCal feed: busy from now for the next seven days. */
const DAY = 86_400_000
const BUSY_DAYS = 7

/** An iCal time, `20261117T090000Z`. */
const icalTime = (instant: number): string =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')

/** A feed double on an ephemeral port of 127.0.0.1, serving the team calendar at /team.ics. */
async function startTeamCalendar(): Promise<{
  readonly url: string
  readonly host: string
  readonly busyUntil: number
  readonly hits: () => number
  readonly close: () => Promise<void>
}> {
  const busyFrom = Date.now() - DAY
  const busyUntil = Date.now() + BUSY_DAYS * DAY
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Northlight//Research team//EN',
    'BEGIN:VEVENT',
    'UID:research-offsite@northlight.example',
    `DTSTAMP:${icalTime(busyFrom)}`,
    `DTSTART:${icalTime(busyFrom)}`,
    `DTEND:${icalTime(busyUntil)}`,
    'SUMMARY:Research offsite',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  let hits = 0
  const server: Server = createServer((request, response) => {
    if ((request.url ?? '').split('?')[0] !== '/team.ics') {
      response.writeHead(404).end()
      return
    }
    hits += 1
    response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' }).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('calendar did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/team.ics`,
    host: `127.0.0.1:${String(address.port)}`,
    busyUntil,
    hits: () => hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** APP-TEMPLATE-SURVEY-084 — FRM-15 */
async function expectInterviewSlotsOffered(
  url: string,
  calendar: Awaited<ReturnType<typeof startTeamCalendar>>
) {
  const from = new Date(Date.now()).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10)
  // The booking form answers the research team's free times in the volunteer's own zone
  const response = await fetch(
    `${url}/api/forms/book-an-interview/slots?question=slot&from=${from}&to=${to}&tz=America/New_York`
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as {
    readonly timezone: string
    readonly slots: readonly { readonly start: string; readonly end: string }[]
  }
  expect(body.timezone).toBe('America/New_York')
  expect(body.slots.length).toBeGreaterThan(0)
  for (const slot of body.slots) {
    // Each time offered is a 30-minute interview
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe(30 * 60_000)
    // And none falls in the week the team's own calendar shows as busy
    expect(Date.parse(slot.start), slot.start).toBeGreaterThanOrEqual(calendar.busyUntil)
  }
  // The busy times were read from the team's feed, whose address the operator gives
  expect(calendar.hits()).toBeGreaterThan(0)
  expect(await scaffoldFile('.env.example')).toContain('NORTHLIGHT_TEAM_CALENDAR=')
  // The bookings stay in the table the team subscribes to as a calendar
  expect(await scaffoldFile('config/forms/book-an-interview.yaml')).toMatch(/kind: appointment/)
  expect(await scaffoldFile('config/tables/interviews.yaml')).toMatch(/calendarFeed:/)
}

/** APP-TEMPLATE-SURVEY-085 — FRM-02 */
async function expectBookingWelcome(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}/forms/book-an-interview`)
    // A welcome screen: the heading and its text, the questions waiting behind a start button
    await expect(
      page.getByRole('heading', { level: 1, name: 'Book a 30-minute interview' })
    ).toBeVisible()
    await expect(page.getByLabel('Your name')).toBeHidden()
    await pressUntilOpen(
      page.getByRole('button', { name: 'Start', exact: true }),
      page.getByLabel('Your name')
    )
    await expect(page.getByLabel('Your name')).toBeFocused()
    // A statement between the questions, a heading and its text, asking nothing
    await expect(page.getByRole('heading', { name: 'Before you book' })).toBeVisible()
    await expect(
      page.getByText('We record an interview only with your consent, and delete it after a year.')
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-086 — FRM-07 */
async function expectRecommendAsScale(browser: Browser, url: string) {
  const html = await stepHtml(url, 'recommend')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // Eleven buttons from 0 to 10, one group named by the question
    const scale = page.getByRole('radiogroup', {
      name: /How likely are you to recommend those tools to a colleague\?/,
    })
    await expect(scale.getByRole('radio')).toHaveCount(11)
    await expect(scale.getByRole('radio', { name: '0', exact: true })).toHaveCount(1)
    await expect(scale.getByRole('radio', { name: '10', exact: true })).toHaveCount(1)
    // Its two ends worded under the first and the last number, and read with the group
    const ends = page.locator('#field-likely_to_recommend-ends')
    await expect(ends).toContainText('Not at all likely')
    await expect(ends).toContainText('Extremely likely')
    await expect(scale).toHaveAttribute('aria-describedby', /field-likely_to_recommend-ends/)
  })
}

/**
 * A survey answer as the form takes it: the respondent's own answers, posted to the survey.
 * Every criterion of this file answers from one address, and the survey takes ten answers a
 * minute from one address: a refusal for that reason is waited out once, as its Retry-After
 * says, so the criterion reads the survey's own answer.
 */
async function postSurvey(url: string, fields: Readonly<Record<string, unknown>>) {
  const post = () =>
    fetch(`${url}/api/forms/research-survey/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields),
    })
  const first = await post()
  if (first.status !== 429) return first
  const wait = Number(first.headers.get('retry-after') ?? '60')
  await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 61) * 1000))
  return post()
}

/** APP-TEMPLATE-SURVEY-087 — FRM-18 */
async function expectPriorityByCondition(page: Page, url: string) {
  const weekly = 'We run interviews every week and drown in notes.'
  const monthly = 'We talk to users once a month at best.'
  const declined = 'We have no time for interviews this quarter.'
  try {
    // A volunteer who talks to users every week: priority 2
    const sent = await postSurvey(url, {
      ...responseFields(weekly, { research_frequency: 7, satisfaction: 2 }),
      join_panel: true,
      volunteer_name: 'Inès Moreau',
      email: 'ines.moreau@brightfold.example',
    })
    expect(sent.status, await sent.text()).toBeLessThan(300)
    // A volunteer who talks to users less often: priority 1
    const less = await postSurvey(url, {
      ...responseFields(monthly, { research_frequency: 3 }),
      join_panel: true,
      volunteer_name: 'Tomas Berg',
      email: 'tomas.berg@coldharbor.example',
    })
    expect(less.status, await less.text()).toBeLessThan(300)
    // Nobody to interview: priority 0, the calculation's own formula
    const none = await postSurvey(url, responseFields(declined))
    expect(none.status, await none.text()).toBeLessThan(300)
    const priorityOf = async (pain: string) =>
      Number(
        (await listRecords(page.request, url, 'research_survey_responses')).find(
          (r) => r.fields['biggest_pain'] === pain
        )?.fields['interview_priority']
      )
    expect(await priorityOf(weekly)).toBe(2)
    expect(await priorityOf(monthly)).toBe(1)
    expect(await priorityOf(declined)).toBe(0)
    // The server worked it out: a value another case would give is refused
    const forged = await postSurvey(url, {
      ...responseFields('A forged priority.'),
      interview_priority: 2,
    })
    expect(forged.status).toBe(400)
    expect(await forged.text()).toContain('Interview priority')
  } finally {
    for (const pain of [weekly, monthly, declined, 'A forged priority.']) {
      await removeResponses(page.request, url, pain)
    }
  }
}

/** APP-TEMPLATE-SURVEY-088 — FRM-24 */
async function expectTimeAndNumbers(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    // The time to complete under the title, the author's estimate
    await expect(page.getByText('Takes about 2 minutes')).toBeVisible()
    // A bar under the progress line
    await expect(page.getByRole('progressbar')).toBeVisible()
    // And each question numbered before its label
    await expect(page.getByText('1. What is your role?')).toBeVisible()
    await pickChoice(page, 'role', 'Founder')
    await nextTo(page, 'team-size')
    await expect(page.getByText('2. How many people work on your product?')).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-089 — FRM-39 */
async function expectPictureOnQuestion(browser: Browser, url: string) {
  const html = await stepHtml(url, 'pain')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // A picture between the question's label and its answer box
    const picture = page.getByRole('img', {
      name: 'A wall of sticky notes left after a research synthesis',
    })
    await expect(picture).toHaveCount(1)
    await expect(picture).toHaveAttribute('src', /\.avif$/)
    await expect(picture).toHaveAttribute('loading', 'lazy')
  })
}

/** APP-TEMPLATE-SURVEY-095 — FRM-13 */
async function expectConsentStoredInWords(page: Page, browser: Browser, url: string) {
  const volunteer = {
    name: 'Sofia Marchetti',
    email: 'sofia.marchetti@lanternbay.example',
    pain: 'Legal asks for a consent record we cannot produce.',
    street: '14 Paper Boat Street',
    city: 'Bristol',
    country: 'United Kingdom',
  }
  try {
    // A volunteer, signed out, opens the panel step and reads it, ticks the interview, types her
    // name, email and company address, signs by drawing on the pad and presses Send my answers:
    // the survey thanks her (a drawing it refused would leave her on the panel step)
    await asStranger(browser, async (respondent) => {
      await sendAsVolunteer(respondent, url, volunteer, { readsThePanelStepFirst: true })
    })
    // The stored response keeps the words she agreed to, never a translation key, her drawn mark
    // and her name
    let stored: Awaited<ReturnType<typeof listRecords>>[number] | undefined
    await expect
      .poll(
        async () => {
          stored = (await listRecords(page.request, url, 'research_survey_responses')).find(
            (r) => r.fields['biggest_pain'] === volunteer.pain
          )
          return stored === undefined
        },
        { timeout: 20_000 }
      )
      .toBe(false)
    const consent = signatureOf(stored?.fields['interview_consent'])
    expect(consent.statement).toBe(CONSENT_STATEMENT)
    expect(String(consent.statement)).not.toContain('$t:')
    expect(consent.method).toBe('drawn')
    expect(typeof consent.image === 'string' && consent.image.length > 0).toBe(true)
    // Her name is the survey's own question: a drawn mark sent signed out stores no signer name
    expect(stored?.fields['volunteer_name']).toBe(volunteer.name)
    expect(stored?.fields['email']).toBe(volunteer.email)
  } finally {
    await removeResponses(page.request, url, volunteer.pain)
  }
}

test.describe('US-TEMPLATE-SURVEY-004: Questions, logic and the look', () => {
  // The research team's calendar, served before the app boots: the booking form reads its busy times
  const feed: { calendar: Awaited<ReturnType<typeof startTeamCalendar>> | undefined } = {
    calendar: undefined,
  }

  test.beforeAll(async () => {
    feed.calendar = await startTeamCalendar()
  })

  test.afterAll(async () => {
    await feed.calendar?.close()
  })

  const app = useSeededTemplate(() => ({
    ...mailpit.getSmtpEnv('research@northlight.example', { fromName: 'Northlight Research' }),
    NORTHLIGHT_TEAM_CALENDAR: feed.calendar?.url ?? '',
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: feed.calendar?.host ?? '',
  }))

  const teamCalendar = (): Awaited<ReturnType<typeof startTeamCalendar>> => {
    if (feed.calendar === undefined) throw new Error('the team calendar did not start')
    return feed.calendar
  }

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-017: FRM-01 · the survey answers anyone with no account, and every response sent is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the seeded template
      // WHEN: a respondent opens the survey, and Iris lists the responses
      // THEN: the survey answers, and the six responses are kept
      await expectSurveyPublicAndKept(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-018: FRM-02 · the survey opens on its title and a welcome line above the first question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: she reads its first screen
      // THEN: the title, and A few short questions about how your product team learns from its users
      await expectWelcomeLines(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-019: FRM-03 · the survey asks the frequency on a scale from 1 to 7, Almost never to Every week, the pain as a free answer and the interview address as an email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey's steps, as the form loads them
      // WHEN: the frequency, pain and panel steps are read
      // THEN: seven numbers with their two ends named and no number box, a text area and an email field
      await expectTextQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-020: FRM-04 · the survey asks the role as one choice of six, the methods as several and the interview as a yes or no box',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: she opens the role list, and the methods and panel steps are read
      // THEN: six roles, a multiple choice and a checkbox
      await expectChoiceQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-021: FRM-06 · the survey asks the satisfaction as a rating out of five',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, answered up to the satisfaction
      // WHEN: the respondent reads it
      // THEN: five stars
      await expectRating(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-022: FRM-07 · the survey asks how likely the respondent is to recommend the tools on a scale from 0 to 10, its ends told',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the recommend step, as the form loads it
      // WHEN: it is read
      // THEN: a number question, and Not at all likely and Extremely likely at its ends
      await expectRecommendScale(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-023: FRM-16 · the survey groups the interview question with the address it needs, on one step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, answered up to its last step
      // WHEN: the respondent agrees to an interview
      // THEN: the interview question and the address question side by side
      await expectInterviewGroup(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-024: FRM-17 · the survey asks for an address only when the respondent agrees to an interview, and then needs it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, answered up to its last step
      // WHEN: the respondent ticks the interview, presses Next without an address, then unticks
      // THEN: the address is asked, required, then gone
      await expectEmailByAnswer(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-025: FRM-18 · each new response computes its score, the frequency plus twice the satisfaction',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the score formula of the responses
      // WHEN: a response arrives with a frequency of 5 and a satisfaction of 4
      // THEN: its score is 13
      await expectScoreComputed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-026: FRM-20 · the source in the link rides as a hidden field on the last step, never asked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey opened with ?utm_source=newsletter
      // WHEN: the respondent reaches its last step
      // THEN: newsletter held in a hidden field
      await expectSourceHidden(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-027: FRM-24 · the survey shows its progress out of twelve steps for every respondent, Step 1 of 12 then Step 2 of 12 once the role is answered, with Previous and Next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: she answers the role and goes back
      // THEN: Step 1 of 12, Step 2 of 12, then the role and Step 1 of 12 again
      await expectProgress(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-028: FRM-25 · the survey asks one question at a time, moved through with the keyboard',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: she answers the role and presses Enter on Next
      // THEN: one question on screen, then the next one
      await expectOneQuestionAtATime(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-029: FRM-30 · the survey refuses an answer that fills its hidden trap field, and keeps it nowhere',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the survey
      // WHEN: a robot posts an answer that fills the trap
      // THEN: 400, and no response added
      await expectRobotTrap(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-030: FRM-31 · the survey wears the template theme, its Geist type and its primary colour on the buttons',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: its type and its Next button are read
      // THEN: Geist and the primary colour
      await expectTheme(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-031: FRM-32 · the survey and the team pages wear the same type and colours, one brand for the app',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the Summary, signed in, and the survey, signed out
      // WHEN: the type and the primary colour of each are read
      // THEN: they are the same
      await expectOneBrand(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-032: FRM-39 · a required question refuses to move on empty, and a free answer shows its placeholder',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey
      // WHEN: a respondent presses Next with no role, and the pain step is read
      // THEN: Answer this question to go on, and Type your answer here
      await expectQuestionSettings(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-033: FRM-10 · the template asks, on a step of its own, the date the respondent last ran a study',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the survey, which declares a last-study step
      // WHEN: that step is read
      // THEN: When did you last run a study, as a date
      await expectLastStudyDate(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-034: FRM-11 · the template takes a file of the respondent research plan on the pain step',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the survey, whose pain step takes a file
      // WHEN: that step is read
      // THEN: a file question for the research plan
      await expectResearchPlanUpload(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-035: FRM-13 · the template asks a volunteer to sign the interview consent on the panel step, shown with its words once the interview is ticked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, its panel step ending on the interview consent's signature
      // WHEN: the panel step is read, and a respondent ticks the interview there
      // THEN: no consent step, Sign the interview consent and its statement, and a signature pad
      await expectInterviewConsentSigned(browser, app.url())
    }
  )

  // Walked as a person does: the panel step is read (the pad mounted) before the interview is
  // ticked. The pad is always shown on that step, so its canvas is laid out when she draws.
  test(
    'APP-TEMPLATE-SURVEY-095: FRM-13 · a volunteer who reads the panel step, ticks the interview, draws her signature and sends the survey is thanked, and the consent is stored in its words, I agree that Northlight records my interview and deletes the recording after a year, with her drawn mark and the name she typed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the survey, its consent statement written out in the panel step's signature
      // WHEN: a signed-out volunteer reads the panel step, ticks the interview, types her name, email and company address, draws her signature and presses Send my answers
      // THEN: she is thanked; the stored consent's statement is the sentence itself, never a $t: key, its method drawn with a stored image, and the response holds the name she typed
      await expectConsentStoredInWords(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-036: FRM-14 · the template takes a short video as an answer on the pain step',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the survey, whose pain step takes a video
      // WHEN: that step is read
      // THEN: a file question accepting video
      await expectVideoAnswer(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-037: FRM-19 · the template recalls the role given earlier in the satisfaction question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, whose satisfaction question recalls the role
      // WHEN: a product manager reaches it
      // THEN: In your role as Product manager, in the question
      await expectRoleRecalled(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-038: FRM-21 · the template ends a respondent who declines the interview on an ending of their own, Thanks for your time',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the survey, which declares two endings
      // WHEN: a respondent sends it without the interview
      // THEN: Thanks for your time
      await expectEndingOfItsOwn(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-039: FRM-22 · the template sends a respondent from the community link to the community page once the survey is sent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the survey, which redirects respondents from the community
      // WHEN: one sends it with ?utm_source=community
      // THEN: the browser lands on community.northlight.example
      await expectCommunityRedirect(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-040: FRM-23 · the template adds a research maturity quiz at /forms/research-maturity that scores the answers and ends by the score',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares the quiz, each answer worth points and an ending per score
      // WHEN: one respondent gives the top answers and another the lowest
      // THEN: You run research like a leader for the first, A good start for the second
      await expectMaturityQuiz(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-041: FRM-26 · the template lets a respondent who is not signed in save the survey with Save and continue later and finish it from a link sent by email, the draft kept at its step and nothing stored as a response',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the survey, which keeps drafts (saveAndResume), on an app that has a mail server
      // WHEN: a respondent opens it, and a draft saved on the team-size step is posted
      // THEN: Save and continue later, the draft answered 201, and no response added
      await expectSaveForLater(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-042: FRM-28 · the template keeps last year survey at /forms/research-survey-2025, closed since 31 December 2025, its page showing its closed notice and an answer sent to it refused 403, and this year survey declares a response limit',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares the 2025 survey closed at the end of 2025 and a maxSubmissions on the survey
      // WHEN: a respondent opens the 2025 survey, an answer is posted to it, and the survey's file is read
      // THEN: The 2025 survey is closed on its page, the answer refused 403 form closed, and a response limit
      await expectLastYearClosed(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-043: FRM-29 · the template takes one answer per browser on its survey, a browser that has answered seeing You have already answered this form in its place',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the survey, which declares oneResponsePer: browser
      // WHEN: a respondent sends it, then opens it again in the same browser
      // THEN: the already-answered notice instead of the questions, and one response kept
      await expectRepeatRefused(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-044: FRM-33 · the template sets the survey in a typeface of its own, Inter',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose design names Inter
      // WHEN: a respondent opens the survey
      // THEN: the title is set in Inter
      await expectOwnTypeface(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-045: FRM-34 · the template leaves the Built with Sovrium badge off its survey',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, where the badge is turned off on it
      // WHEN: a respondent opens it
      // THEN: no badge
      await expectNoBadge(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-046: FRM-35 · the template offers its survey in French, read from a link that asks for French, ?lang=fr, and its study page at /fr/study in French around the survey in French, while a browser asking for French gets /study, the Summary and the Panelists in English with no redirect',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares French
      // WHEN: a respondent opens the survey from a link ending in ?lang=fr, then /fr/study; and a French browser opens /study, then signed in / and /panel
      // THEN: the survey's French title and first question, the study page's French heading and sign-in link around the French survey; the French browser English pages, each answered at its own address
      await expectFrenchSurvey(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-047: FRM-36 · the survey sets no cookie and reaches no other site when it opens, so it needs no cookie notice',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: a stranger with no session
      // WHEN: they open the survey
      // THEN: no cookie, no request to another site, and no consent banner
      await expectNothingToConsentTo(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-048: FRM-38 · the template asks a volunteer the company address in its parts, street, city and country, on the last step',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the survey, whose last step asks the address parts
      // WHEN: that step is read
      // THEN: a street, a city and a country question
      await expectCompanyAddress(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-049: FRM-40 · the template rewords the required-answer warning of the survey, Answer this question to go on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, which declares its own warning
      // WHEN: a respondent presses Next with no role
      // THEN: Answer this question to go on, and never This field is required
      await expectOwnWarning(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-050: FRM-41 · the template tags a response Heavy researcher when the team talks to users every week',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the responses, where a segment is set from the frequency
      // WHEN: a response arrives with a frequency of 7
      // THEN: its segment is Heavy researcher
      await expectHeavyResearcherTag(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-078: FRM-08 · the template asks a participant to rank four research tasks, Recruiting, Scheduling, Synthesis and Sharing findings, on a step of its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the survey asks a ranking on a priorities step
      // WHEN: that step is drawn
      // THEN: the four tasks are listed to be put in order
      await expectTasksRanked(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-079: FRM-09 · the template asks a participant to rate three kinds of research tool as one grid, each Poor, Fair or Good, on a step of its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the survey asks a matrix on a tools step
      // WHEN: that step is drawn
      // THEN: one radio group per kind of tool, each offering the three ratings
      await expectToolsGrid(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-080: FRM-05 · the template asks a participant where most interviews happen as a choice of four pictures, Lab, Office, Remote and Field, on a step of its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the survey asks a picture choice on a setting step
      // WHEN: that step is drawn
      // THEN: four picture cards, Lab, Office, Remote and Field, one to choose
      await expectSettingByPicture(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-082: FRM-37 · the template writes the question May we contact you about your answers? once, in the survey, and its research maturity quiz places it by reference in the same words',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the quiz at /forms/research-maturity references the survey's contact question
      // WHEN: a stranger opens the survey and then the quiz
      // THEN: both ask the question in the same words, and the quiz's config names a question reference
      await expectContactQuestionShared(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-085: FRM-02 · the template opens its interview booking at /forms/book-an-interview on a welcome screen, Book a 30-minute interview with a Start button, and a statement Before you book between its questions',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the booking form declares welcome and a section statement
      // WHEN: a stranger opens it and presses Start
      // THEN: the welcome heading first, then the first question focused, and the statement asking nothing
      await expectBookingWelcome(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-086: FRM-07 · the template asks how likely the respondent is to recommend the tools as a Net Promoter Score scale, eleven buttons from 0 to 10 with Not at all likely and Extremely likely under its ends',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the recommend step, whose question is a scale with the nps preset
      // WHEN: it is drawn
      // THEN: one radio group of eleven numbers, its two ends worded
      await expectRecommendAsScale(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-087: FRM-18 · the template works out an interview priority under conditions, 2 for a volunteer who talks to users every week, 1 for another volunteer, 0 otherwise, and the server refuses a forged value',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the survey, which declares an interview_priority calculation with cases
      // WHEN: three respondents send it, and a fourth sends a priority of its own
      // THEN: 2, 1 and 0 stored, and the forged one refused 400 naming Interview priority
      test.setTimeout(180_000)
      await expectPriorityByCondition(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-088: FRM-24 · the template shows the survey time to complete, Takes about 2 minutes, a progress bar, and a number before each question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, which declares timeToComplete, a progress bar and questionNumbers
      // WHEN: a stranger opens it and answers the role
      // THEN: Takes about 2 minutes, a bar, 1. What is your role? then 2. How many people work on your product?
      await expectTimeAndNumbers(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-089: FRM-39 · the template shows a picture on the pain question, a wall of sticky notes between the question and its answer box, loaded lazily',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the pain step, whose question declares an image in media
      // WHEN: it is drawn
      // THEN: one picture with its alternative text, an AVIF file loaded lazily
      await expectPictureOnQuestion(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-084: FRM-15 · the template lets a panel volunteer book a 30-minute interview at /forms/book-an-interview, offered in her own time zone only the times the research team calendar in NORTHLIGHT_TEAM_CALENDAR shows free, the bookings kept in an interviews table the team subscribes to as a calendar',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with NORTHLIGHT_TEAM_CALENDAR serving a team calendar busy for the coming week, where the booking form's appointment question reads it in busyTimes
      // WHEN: the slots of the next thirty days are read in a New York volunteer's zone
      // THEN: 30-minute times in her zone, none in the busy week, the feed read, the variable named in .env.example, and the interviews table's calendar feed declared
      await expectInterviewSlotsOffered(app.url(), teamCalendar())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-FRM-REGRESSION: the survey asks, checks and looks as the template declares it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(600_000)
      const url = app.url()

      // The steps that send answers come first, each putting the seed back
      await test.step('APP-TEMPLATE-SURVEY-038: an ending of its own', async () => {
        await expectEndingOfItsOwn(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-039: back to the community', async () => {
        await expectCommunityRedirect(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-041: save and continue later', async () => {
        await expectSaveForLater(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-043: one answer per browser', async () => {
        await expectRepeatRefused(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-050: the heavy researcher tag', async () => {
        await expectHeavyResearcherTag(page, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-087: the interview priority', async () => {
        await expectPriorityByCondition(page, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-095: the consent drawn and sent', async () => {
        await expectConsentStoredInWords(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-017: public, kept', async () => {
        await expectSurveyPublicAndKept(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-018: the welcome lines', async () => {
        await expectWelcomeLines(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-019: text questions', async () => {
        await expectTextQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-020: choice questions', async () => {
        await expectChoiceQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-021: the rating', async () => {
        await expectRating(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-022: the recommend scale', async () => {
        await expectRecommendScale(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-023: the interview group', async () => {
        await expectInterviewGroup(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-024: the address by answer', async () => {
        await expectEmailByAnswer(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-025: the score', async () => {
        await expectScoreComputed(page, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-026: the hidden source', async () => {
        await expectSourceHidden(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-027: the progress', async () => {
        await expectProgress(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-028: one question at a time', async () => {
        await expectOneQuestionAtATime(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-029: the robot trap', async () => {
        await expectRobotTrap(page, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-030: the theme', async () => {
        await expectTheme(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-031: one brand', async () => {
        await expectOneBrand(page, browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-032: question settings', async () => {
        await expectQuestionSettings(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-047: nothing to consent to', async () => {
        await expectNothingToConsentTo(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-033: the last study date', async () => {
        await expectLastStudyDate(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-034: the research plan file', async () => {
        await expectResearchPlanUpload(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-035: the consent signed', async () => {
        await expectInterviewConsentSigned(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-036: the video answer', async () => {
        await expectVideoAnswer(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-037: the role recalled', async () => {
        await expectRoleRecalled(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-040: the maturity quiz', async () => {
        await expectMaturityQuiz(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-042: last year closed', async () => {
        await expectLastYearClosed(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-044: its own typeface', async () => {
        await expectOwnTypeface(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-045: no badge', async () => {
        await expectNoBadge(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-046: in French', async () => {
        await expectFrenchSurvey(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-048: the company address', async () => {
        await expectCompanyAddress(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-049: its own warning', async () => {
        await expectOwnWarning(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-078: the tasks ranked', async () => {
        await expectTasksRanked(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-079: the tools grid', async () => {
        await expectToolsGrid(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-080: the setting by picture', async () => {
        await expectSettingByPicture(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-082: the contact question shared', async () => {
        await expectContactQuestionShared(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-084: the interview slots', async () => {
        await expectInterviewSlotsOffered(url, teamCalendar())
      })

      await test.step('APP-TEMPLATE-SURVEY-085: the booking welcome', async () => {
        await expectBookingWelcome(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-086: the NPS scale', async () => {
        await expectRecommendAsScale(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-088: time and numbers', async () => {
        await expectTimeAndNumbers(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-089: a picture on the question', async () => {
        await expectPictureOnQuestion(browser, url)
      })
    }
  )
})
