/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { FormField } from '@/domain/models/app/forms'
import type { Locator } from '@playwright/test'

/**
 * E2E Tests for Styling One Form
 *
 * User Story: US-FORMS-FORM-STYLING (DEC-1543 point 1, under DEC-1344)
 *
 * A form takes `classes` on twenty named parts and per state, a `className`
 * on its root and on each question, and a `design` of its own (colours, dark
 * colours, corner radii) that stays inside it. An arbitrary value may load an
 * image with `url()` only from a path on this site.
 *
 * The oracle is the COMPUTED style, never the class attribute: every part is
 * given an arbitrary background of its own (`bg-[rgb(…)]`), so a part reads
 * back that exact colour only when the class reached it AND the stylesheet
 * compiled it. Each colour is used once, so no inherited or neighbouring
 * colour can be mistaken for it.
 */

test.use({ serverMode: 'inprocess' })

// ── A design studio's intake ────────────────────────────────────────────────

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'company', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The intake's questions: a section, three text answers and a radio choice. */
const intakeFields: readonly FormField[] = [
  { kind: 'section', heading: 'About you', description: 'Who should we call back?' },
  { kind: 'table-field', column: 'full_name', label: 'Full name', required: true },
  {
    kind: 'table-field',
    column: 'email',
    label: 'Email',
    required: true,
    helpText: 'We reply within a day.',
  },
  { kind: 'table-field', column: 'company', label: 'Company' },
  {
    kind: 'standalone',
    name: 'budget',
    inputType: 'radio',
    label: 'Budget',
    options: [
      { value: 'small', label: 'Under 5,000 euros' },
      { value: 'large', label: '5,000 euros or more' },
    ],
  },
]

/** One background per part, each used once in the file. */
const PART = {
  root: 'rgb(240, 250, 255)',
  cover: 'rgb(1, 10, 100)',
  logo: 'rgb(2, 20, 100)',
  title: 'rgb(3, 30, 100)',
  description: 'rgb(4, 40, 100)',
  body: 'rgb(5, 50, 100)',
  section: 'rgb(6, 60, 100)',
  field: 'rgb(7, 70, 100)',
  label: 'rgb(8, 80, 100)',
  help: 'rgb(9, 90, 100)',
  input: 'rgb(10, 100, 100)',
  option: 'rgb(11, 110, 100)',
  submit: 'rgb(12, 120, 100)',
  welcome: 'rgb(13, 130, 100)',
  progress: 'rgb(14, 140, 100)',
  step: 'rgb(15, 150, 100)',
  navigation: 'rgb(16, 160, 100)',
  ending: 'rgb(17, 170, 100)',
  error: 'rgb(18, 180, 100)',
  summary: 'rgb(19, 190, 100)',
  invalidInput: 'rgb(20, 200, 100)',
  hoverSubmit: 'rgb(21, 210, 100)',
  question: 'rgb(22, 220, 100)',
} as const

/** The arbitrary background utility drawing `colour`. */
const bg = (colour: string): string => `bg-[${colour.replaceAll(' ', '')}]`

const backgroundOf = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => getComputedStyle(element).backgroundColor)

const colourOf = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => getComputedStyle(element).color)

/** The studio intake; `form` adds keys to it. */
const intakeForm = (form: Readonly<Record<string, unknown>> = {}) => ({
  id: 1,
  name: 'studio-intake',
  title: 'Start a project with us',
  description: 'Tell us about your project.',
  submitTo: { table: 'leads' },
  fields: intakeFields,
  display: {
    submitLabel: 'Send my request',
    coverImage: { src: '/brand/desk.avif', alt: 'A studio desk' },
    logo: { src: '/brand/logo.svg', alt: 'Northlight Studio' },
  },
  ...form,
})

/** The studio app; `form` adds keys to the intake form. */
const studioApp = (name: string, form: Readonly<Record<string, unknown>> = {}) => ({
  name,
  tables: [leadsTable],
  forms: [intakeForm(form)],
})

/** The intake asked in two steps, with a welcome screen, a bar and an ending. */
const stepsForm = (classes: Readonly<Record<string, unknown>>) => ({
  id: 2,
  name: 'studio-brief',
  title: 'Brief us in two steps',
  submitTo: { table: 'leads' },
  layout: 'multi-step' as const,
  steps: [
    { id: 'contact', title: 'Contact', fields: ['full_name', 'email'] },
    { id: 'company', title: 'Company', fields: ['company'] },
  ],
  fields: intakeFields.slice(1, 4),
  display: {
    submitLabel: 'Send my brief',
    welcome: { title: 'Hello from Northlight', startLabel: 'Start the brief' },
    progress: { bar: true },
  },
  onSuccess: {
    type: 'successPage' as const,
    title: 'Thanks, we will call you',
    message: 'Expect a call within a day.',
  },
  classes,
})

/** True when the focused element draws a ring (a visible box-shadow) or an outline. */
const showsFocus = (locator: Locator) =>
  locator.evaluate((element) => {
    const style = getComputedStyle(element)
    const outlined = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
    const layers = style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)
    const ringed = layers.some((layer) => {
      const transparent = /rgba\([^)]*,\s*0\)/.test(layer) || layer.includes('transparent')
      const lengths = (layer.replace(/rgba?\([^)]*\)/g, '').match(/-?[\d.]+px/g) ?? []).map(
        parseFloat
      )
      const [, , blur = 0, spread = 0] = lengths
      return !transparent && (blur > 0 || spread > 0)
    })
    return outlined || ringed
  })

test.describe('US-FORMS-FORM-STYLING: classes on the parts of a form and a design of its own', () => {
  test(
    'APP-FORMS-STYLE-001: on a hosted single-page form, each part draws the background written for it, and the form className lands on its root',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio intake, every part it draws given a background of its own
      await startServerWithSchema(
        studioApp('studio-parts', {
          className: 'text-[rgb(31,41,59)]',
          classes: {
            parts: {
              root: bg(PART.root),
              cover: bg(PART.cover),
              logo: bg(PART.logo),
              title: bg(PART.title),
              description: bg(PART.description),
              body: bg(PART.body),
              section: bg(PART.section),
              field: bg(PART.field),
              label: bg(PART.label),
              help: bg(PART.help),
              input: bg(PART.input),
              option: bg(PART.option),
              submit: bg(PART.submit),
            },
          },
        })
      )

      // WHEN: a visitor opens it
      await page.goto('/forms/studio-intake')

      // THEN: the root draws its background, and the form's className after it
      const root = page.locator('main[data-form-name="studio-intake"]')
      expect(await backgroundOf(root)).toBe(PART.root)
      expect(await colourOf(root)).toBe('rgb(31, 41, 59)')

      // AND: the brand images, the title and the introduction draw theirs
      expect(await backgroundOf(page.getByRole('img', { name: 'A studio desk' }))).toBe(PART.cover)
      expect(await backgroundOf(page.getByRole('img', { name: 'Northlight Studio' }))).toBe(
        PART.logo
      )
      expect(
        await backgroundOf(page.getByRole('heading', { level: 1, name: 'Start a project with us' }))
      ).toBe(PART.title)
      expect(await backgroundOf(page.getByText('Tell us about your project.'))).toBe(
        PART.description
      )

      // AND: the form, its section and each question's wrapper draw theirs
      expect(await backgroundOf(page.locator('form[data-form-name="studio-intake"]'))).toBe(
        PART.body
      )
      const section = page
        .locator('.form-section')
        .filter({ has: page.getByRole('heading', { name: 'About you' }) })
      expect(await backgroundOf(section)).toBe(PART.section)
      const emailField = page.locator('.form-field').filter({ has: page.getByLabel('Email') })
      expect(await backgroundOf(emailField)).toBe(PART.field)

      // AND: the label, the help text, the text box and each choice draw theirs
      expect(await backgroundOf(page.locator('label[for="field-email"]'))).toBe(PART.label)
      expect(await backgroundOf(page.getByText('We reply within a day.'))).toBe(PART.help)
      expect(await backgroundOf(page.getByLabel('Company'))).toBe(PART.input)
      const option = page
        .locator('.form-radio-option')
        .filter({ has: page.getByRole('radio', { name: 'Under 5,000 euros' }) })
      expect(await backgroundOf(option)).toBe(PART.option)

      // AND: the submit button draws its own
      expect(await backgroundOf(page.getByRole('button', { name: 'Send my request' }))).toBe(
        PART.submit
      )
    }
  )

  test(
    'APP-FORMS-STYLE-002: a multi-step form draws the welcome, progress, step, navigation and submit backgrounds, and the ending draws its own once the form is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the brief in two steps, opening on a welcome screen, ending on a thank-you page
      await startServerWithSchema({
        name: 'studio-steps',
        tables: [leadsTable],
        forms: [
          stepsForm({
            parts: {
              welcome: bg(PART.welcome),
              progress: bg(PART.progress),
              step: bg(PART.step),
              navigation: bg(PART.navigation),
              submit: bg(PART.submit),
              ending: bg(PART.ending),
            },
          }),
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/forms/studio-brief')

      // THEN: the welcome screen draws its background
      const welcome = page.locator('[data-form-welcome]')
      await expect(welcome).toBeVisible()
      expect(await backgroundOf(welcome)).toBe(PART.welcome)

      // WHEN: she starts the brief
      await page.getByRole('button', { name: 'Start the brief' }).click()

      // THEN: the progress line, the step and its Back and Next row draw theirs
      expect(await backgroundOf(page.locator('[data-form-progress]'))).toBe(PART.progress)
      expect(await backgroundOf(page.locator('.form-step[data-step="contact"]'))).toBe(PART.step)
      expect(
        await backgroundOf(page.locator('.form-step[data-step="contact"] .form-step-nav'))
      ).toBe(PART.navigation)

      // WHEN: she answers both steps
      await page.getByLabel('Full name').fill('Amélie Durand')
      await page.getByLabel('Email').fill('amelie.durand@example.org')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Company').fill('Atelier Durand')

      // THEN: the submit button draws its background
      const submit = page.getByRole('button', { name: 'Send my brief' })
      expect(await backgroundOf(submit)).toBe(PART.submit)

      // WHEN: she sends the brief
      await submit.click()

      // THEN: the thank-you page is drawn inside an element carrying the ending's background
      const heading = page.getByRole('heading', { name: 'Thanks, we will call you' })
      await expect(heading).toBeVisible()
      const endingBackground = await heading.evaluate((element) => {
        const backgrounds = (node: Element | null): readonly string[] =>
          node === null || node.tagName === 'BODY'
            ? []
            : [getComputedStyle(node).backgroundColor, ...backgrounds(node.parentElement)]
        return backgrounds(element)
      })
      expect(endingBackground).toContain(PART.ending)
    }
  )

  test(
    'APP-FORMS-STYLE-003: a refused submission draws the error and summary classes, the invalid state colours only the refused box, the hover state colours the button under the pointer, and the submit button keeps its focus ring',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intake, telling the visitor what was refused in a banner,
      // its boxes and button restyled per state, its button stripped of rings
      await startServerWithSchema(
        studioApp('studio-states', {
          onError: { type: 'message', message: 'Some answers need another look.' },
          classes: {
            parts: {
              input: bg(PART.input),
              submit: `${bg(PART.submit)} ring-0 focus-visible:ring-0`,
              error: bg(PART.error),
              summary: bg(PART.summary),
            },
            states: {
              invalid: { input: bg(PART.invalidInput) },
              hover: { submit: bg(PART.hoverSubmit) },
            },
          },
        })
      )
      await page.goto('/forms/studio-intake')

      // WHEN: a visitor names her company, writes a malformed email and sends
      await page.getByLabel('Company').fill('Atelier Durand')
      await page.getByLabel('Email').fill('amelie-at-example')
      await page.getByRole('button', { name: 'Send my request' }).click()

      // THEN: the reason under the refused name draws the error background
      const reason = page.locator('[data-field-error="full_name"]')
      await expect(reason).toBeVisible()
      expect(await backgroundOf(reason)).toBe(PART.error)

      // AND: the banner draws the summary background
      const banner = page.getByText('Some answers need another look.')
      await expect(banner).toBeVisible()
      expect(await backgroundOf(banner)).toBe(PART.summary)

      // AND: the refused box is coloured by the invalid state
      const fullName = page.getByLabel('Full name')
      await expect(fullName).toHaveAttribute('aria-invalid', 'true')
      await expect.poll(() => backgroundOf(fullName)).toBe(PART.invalidInput)

      // AND (control): the accepted box keeps the input background, not the invalid one
      expect(await backgroundOf(page.getByLabel('Company'))).toBe(PART.input)

      // WHEN: the pointer rests on the submit button
      const submit = page.getByRole('button', { name: 'Send my request' })
      await submit.hover()

      // THEN: the hover state colours it
      await expect.poll(() => backgroundOf(submit)).toBe(PART.hoverSubmit)

      // WHEN: the visitor reaches the button with the keyboard
      await page.mouse.move(0, 0)
      await page.getByRole('radio', { name: 'Under 5,000 euros' }).focus()
      await page.keyboard.press('Tab')
      await expect(submit).toBeFocused()

      // THEN: the focus ring is still drawn, whatever the form's classes say
      const ring = await submit.evaluate((element) => getComputedStyle(element).boxShadow)
      expect(ring).not.toBe('none')
    }
  )

  test(
    'APP-FORMS-STYLE-004: a className on a question lands on that question wrapper alone, after the field classes, on a single-page form and inside a step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intake whose budget question is set apart, and the brief in two
      // steps whose email question is set apart, every question wrapper coloured
      const marked = intakeFields.map((field) =>
        field.kind === 'standalone' && field.name === 'budget'
          ? { ...field, className: bg(PART.question) }
          : field
      )
      const brief = stepsForm({ parts: { field: bg(PART.field) } })
      await startServerWithSchema({
        name: 'studio-question',
        tables: [leadsTable],
        forms: [
          intakeForm({ fields: marked, classes: { parts: { field: bg(PART.field) } } }),
          {
            ...brief,
            display: { submitLabel: 'Send my brief' },
            fields: brief.fields.map((field) =>
              field.kind === 'table-field' && field.column === 'email'
                ? { ...field, className: bg(PART.question) }
                : field
            ),
          },
        ],
      })

      // WHEN: a visitor opens the intake
      await page.goto('/forms/studio-intake')

      // THEN: the budget question's wrapper draws its own background
      const budget = page.locator('.form-field').filter({ has: page.getByText('Budget') })
      expect(await backgroundOf(budget)).toBe(PART.question)

      // AND (control): its neighbour keeps the form's field background
      const company = page.locator('.form-field').filter({ has: page.getByLabel('Company') })
      expect(await backgroundOf(company)).toBe(PART.field)

      // WHEN: she opens the brief, whose first step asks the email
      await page.goto('/forms/studio-brief')

      // THEN: inside the step, the email question alone draws its own background
      const email = page.locator('.form-field').filter({ has: page.getByLabel('Email') })
      expect(await backgroundOf(email)).toBe(PART.question)
      const fullName = page.locator('.form-field').filter({ has: page.getByLabel('Full name') })
      expect(await backgroundOf(fullName)).toBe(PART.field)
    }
  )

  test(
    'APP-FORMS-STYLE-005: a class loading an image from this site is drawn, one loading it from another host or from //host is refused by validate quoting it, and an unknown part name is refused naming the parts',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intake drawn on a paper texture served by the app itself
      await startServerWithSchema(
        studioApp('studio-paper', { className: "bg-[url('/brand/paper.avif')] bg-cover" })
      )

      // WHEN: a visitor opens it
      await page.goto('/forms/studio-intake')

      // THEN: the root draws the texture from this site
      const image = await page
        .locator('main[data-form-name="studio-intake"]')
        .evaluate((element) => getComputedStyle(element).backgroundImage)
      expect(image).toContain('/brand/paper.avif')

      // WHEN: `sovrium validate` reads the intake loading the texture from another host
      const validate = async (form: Readonly<Record<string, unknown>>) => {
        const configPath = await createTempConfigFile(
          JSON.stringify(studioApp('studio-refused', form)),
          'json'
        )
        return captureCliCommand('validate', [configPath]).finally(() =>
          cleanupTempConfigFile(configPath)
        )
      }
      const elsewhere = await validate({
        className: 'bg-[url(https://cdn.example.com/paper.png)]',
      })

      // THEN: it is refused, quoting the class
      expect(elsewhere.exitCode).not.toBe(0)
      expect(elsewhere.stderr + elsewhere.stdout).toContain(
        'A class on a form may use url() only with a path on this site, starting with a single /; got "bg-[url(https://cdn.example.com/paper.png)]"'
      )

      // AND: an address starting with two slashes is refused the same way
      const protocolRelative = await validate({
        classes: { parts: { root: "bg-[url('//cdn.example.com/paper.png')]" } },
      })
      expect(protocolRelative.exitCode).not.toBe(0)
      expect(protocolRelative.stderr + protocolRelative.stdout).toContain(
        `A class on a form may use url() only with a path on this site, starting with a single /; got "bg-[url('//cdn.example.com/paper.png')]"`
      )

      // AND: a part the form does not draw is refused, the parts it draws listed
      const header = await validate({ classes: { parts: { header: 'p-4' } } })
      expect(header.exitCode).not.toBe(0)
      expect(header.stderr + header.stdout).toContain("Unknown property 'header'")
      expect(header.stderr + header.stdout).toContain('navigation, submit, ending')
    }
  )

  test(
    "APP-FORMS-STYLE-006: a form's own design colours its submit button and rounds it, while another form and a page of the same app keep the app's primary colour and corners",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app in violet with 12 pixel corners, whose intake is teal and square
      const app = studioApp('studio-design', {
        design: { colors: { primary: '#0f766e' }, radius: { lg: '0px' } },
      })
      await startServerWithSchema({
        ...app,
        design: { colors: { primary: '#7c3aed' }, radius: { lg: '12px' } },
        forms: [
          ...app.forms,
          {
            id: 2,
            name: 'newsletter',
            title: 'Our newsletter',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email' }],
            display: { submitLabel: 'Subscribe' },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'button' as const, content: 'Book a call' }],
          },
        ],
      })

      // WHEN: a visitor opens the intake
      await page.goto('/forms/studio-intake')

      // THEN: its submit button is teal and square
      const send = page.getByRole('button', { name: 'Send my request' })
      expect(await backgroundOf(send)).toBe('rgb(15, 118, 110)')
      expect(await send.evaluate((element) => getComputedStyle(element).borderRadius)).toBe('0px')

      // WHEN: she opens the newsletter form of the same app
      await page.goto('/forms/newsletter')

      // THEN: its button keeps the app's violet and corners
      const subscribe = page.getByRole('button', { name: 'Subscribe' })
      expect(await backgroundOf(subscribe)).toBe('rgb(124, 58, 237)')
      expect(await subscribe.evaluate((element) => getComputedStyle(element).borderRadius)).toBe(
        '12px'
      )

      // AND: the home page's button keeps them too
      await page.goto('/')
      const book = page.getByRole('button', { name: 'Book a call' })
      expect(await backgroundOf(book)).toBe('rgb(124, 58, 237)')
      expect(await book.evaluate((element) => getComputedStyle(element).borderRadius)).toBe('12px')
    }
  )

  test(
    "APP-FORMS-STYLE-007: a form placed in a page draws its own classes and design inside its box, the page's own button keeps the app colour, and the placing node's classes are drawn after the form's",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the teal intake, its title and button coloured, placed on a violet
      // home page beside a button of the page; the placing node recolours the title
      const app = studioApp('studio-placed', {
        design: { colors: { primary: '#0f766e' } },
        classes: { parts: { title: bg(PART.title), body: bg(PART.body) } },
      })
      await startServerWithSchema({
        ...app,
        design: { colors: { primary: '#7c3aed' } },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              { type: 'button' as const, content: 'Book a call' },
              {
                type: 'form' as const,
                formRef: 'studio-intake',
                classes: { parts: { title: bg(PART.label) } },
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the home page
      await page.goto('/')

      // THEN: inside the placed form, the form's body background and its own teal apply
      const placed = page.locator('[data-form-ref="studio-intake"]')
      expect(await backgroundOf(placed.locator('form'))).toBe(PART.body)
      expect(await backgroundOf(placed.getByRole('button', { name: 'Send my request' }))).toBe(
        'rgb(15, 118, 110)'
      )

      // AND: the placing node's title classes are drawn after the form's own
      expect(await backgroundOf(placed.locator('.form-title'))).toBe(PART.label)

      // AND: the page's own button, outside the form, keeps the app's violet
      expect(await backgroundOf(page.getByRole('button', { name: 'Book a call' }))).toBe(
        'rgb(124, 58, 237)'
      )
    }
  )

  test(
    "APP-FORMS-STYLE-008: the app's form root classes are drawn once, on the page's main area of a hosted form and on the box a page places a form in, the placed form's own root classes inside it",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app framing every form with a thick green border, whose intake
      // gives its own root a pale background, placed on the home page
      await startServerWithSchema({
        ...studioApp('studio-framed', { classes: { parts: { root: bg(PART.root) } } }),
        design: {
          components: { form: { parts: { root: 'border-4 border-[rgb(23,230,100)]' } } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'form' as const, formRef: 'studio-intake' }],
          },
        ],
      })

      /** The elements drawing the app's green frame, and whether each holds the form. */
      const frames = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('body *')]
            .filter((element) => {
              const style = getComputedStyle(element)
              return style.borderTopWidth === '4px' && style.borderTopColor === 'rgb(23, 230, 100)'
            })
            .map(
              (element) => element.querySelector('form[data-form-name="studio-intake"]') !== null
            )
        )

      // WHEN: a visitor opens the intake on its own page
      await page.goto('/forms/studio-intake')

      // THEN: one frame is drawn, around the form
      expect(await frames()).toEqual([true])

      // WHEN: she opens the home page placing the intake
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Send my request' })).toBeVisible()

      // THEN: one frame is drawn, around the form, not a second one inside the first
      expect(await frames()).toEqual([true])

      // AND (control): the form's own root background is drawn inside the placing box
      const ownRoot = await page.evaluate(
        (colour) =>
          [...document.querySelectorAll('body *')].some(
            (element) =>
              getComputedStyle(element).backgroundColor === colour &&
              element.querySelector('form[data-form-name="studio-intake"]') !== null
          ),
        PART.root
      )
      expect(ownRoot).toBe(true)
    }
  )

  test(
    "APP-FORMS-STYLE-009: a text box keeps a visible focus ring under the keyboard when the form's input classes remove rings and outlines, and a choice keeps its own when the option classes do",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      const stripped = 'ring-0 focus-visible:ring-0 outline-none focus-visible:outline-none'

      // GIVEN (control): the intake as Sovrium draws it
      await startServerWithSchema(studioApp('studio-focus-control'))
      await page.goto('/forms/studio-intake')

      // WHEN: a visitor reaches the Company box and the first budget choice with the keyboard
      await page.getByLabel('Email').focus()
      await page.keyboard.press('Tab')
      const company = page.getByLabel('Company')
      await expect(company).toBeFocused()

      // THEN: the box shows where the focus is
      expect(await showsFocus(company)).toBe(true)
      await page.keyboard.press('Tab')
      const small = page.getByRole('radio', { name: 'Under 5,000 euros' })
      await expect(small).toBeFocused()
      expect(await showsFocus(small)).toBe(true)

      // GIVEN: the intake whose boxes and choices are stripped of rings and outlines
      await startServerWithSchema(
        studioApp('studio-focus', {
          classes: {
            parts: { input: `${bg(PART.input)} ${stripped}`, option: stripped },
            states: { focusVisible: { input: 'ring-0 outline-none' } },
          },
        })
      )
      await page.goto('/forms/studio-intake')

      // AND (control): the box draws the form's classes
      expect(await backgroundOf(page.getByLabel('Company'))).toBe(PART.input)

      // WHEN: the visitor reaches the same box and choice with the keyboard
      await page.getByLabel('Email').focus()
      await page.keyboard.press('Tab')
      await expect(page.getByLabel('Company')).toBeFocused()

      // THEN: the box still shows where the focus is
      expect(await showsFocus(page.getByLabel('Company'))).toBe(true)

      // AND (guard): the choice's ring is untouched, the option's classes landing on its wrapper
      await page.keyboard.press('Tab')
      const choice = page.getByRole('radio', { name: 'Under 5,000 euros' })
      await expect(choice).toBeFocused()
      expect(await showsFocus(choice)).toBe(true)
    }
  )

  // The file's ONE @regression test: one boot serves every criterion.
  test(
    'APP-FORMS-STYLE-REGRESSION: a studio restyles its intake form part by part and gives it its own colours',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // Boot 1 of 1: the violet app, its teal intake restyled part by part, its brief in
      // two steps, and a home page placing the intake beside a button of its own
      const app = studioApp('studio-regression', {
        className: "bg-[url('/brand/paper.avif')] text-[rgb(31,41,59)]",
        design: { colors: { primary: '#0f766e' } },
        onError: { type: 'message', message: 'Some answers need another look.' },
        classes: {
          parts: {
            root: bg(PART.root),
            title: bg(PART.title),
            field: bg(PART.field),
            // Rings and outlines stripped from the boxes and the choices (APP-FORMS-STYLE-009)
            input: `${bg(PART.input)} ring-0 focus-visible:ring-0 outline-none focus-visible:outline-none`,
            option: `${bg(PART.option)} ring-0 focus-visible:ring-0 outline-none focus-visible:outline-none`,
            error: bg(PART.error),
          },
          states: {
            invalid: { input: bg(PART.invalidInput) },
            focusVisible: { input: 'ring-0 outline-none' },
          },
        },
        fields: intakeFields.map((field) =>
          field.kind === 'standalone' && field.name === 'budget'
            ? { ...field, className: bg(PART.question) }
            : field
        ),
      })
      await startServerWithSchema({
        ...app,
        design: {
          colors: { primary: '#7c3aed' },
          // Every form framed by a thick green border (APP-FORMS-STYLE-008)
          components: { form: { parts: { root: 'border-4 border-[rgb(23,230,100)]' } } },
        },
        forms: [
          ...app.forms,
          stepsForm({
            parts: {
              welcome: bg(PART.welcome),
              step: bg(PART.step),
              navigation: bg(PART.navigation),
              ending: bg(PART.ending),
            },
          }),
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              { type: 'button' as const, content: 'Book a call' },
              { type: 'form' as const, formRef: 'studio-intake' },
            ],
          },
        ],
      })

      await test.step('APP-FORMS-STYLE-001: the parts draw their backgrounds', async () => {
        await page.goto('/forms/studio-intake')
        expect(
          await backgroundOf(
            page.getByRole('heading', { level: 1, name: 'Start a project with us' })
          )
        ).toBe(PART.title)
        expect(await backgroundOf(page.getByLabel('Company'))).toBe(PART.input)
        const option = page
          .locator('.form-radio-option')
          .filter({ has: page.getByRole('radio', { name: 'Under 5,000 euros' }) })
        expect(await backgroundOf(option)).toBe(PART.option)
        expect(
          await page
            .locator('main[data-form-name="studio-intake"]')
            .evaluate((element) => getComputedStyle(element).color)
        ).toBe('rgb(31, 41, 59)')
      })

      await test.step('APP-FORMS-STYLE-002: a multi-step form draws its own parts', async () => {
        await page.goto('/forms/studio-brief')
        expect(await backgroundOf(page.locator('[data-form-welcome]'))).toBe(PART.welcome)
        await page.getByRole('button', { name: 'Start the brief' }).click()
        expect(await backgroundOf(page.locator('.form-step[data-step="contact"]'))).toBe(PART.step)
        expect(
          await backgroundOf(page.locator('.form-step[data-step="contact"] .form-step-nav'))
        ).toBe(PART.navigation)
      })

      await test.step('APP-FORMS-STYLE-003: a refused answer draws the error and invalid classes', async () => {
        await page.goto('/forms/studio-intake')
        await page.getByLabel('Email').fill('amelie-at-example')
        await page.getByRole('button', { name: 'Send my request' }).click()
        await expect(page.locator('[data-field-error="full_name"]')).toBeVisible()
        expect(await backgroundOf(page.locator('[data-field-error="full_name"]'))).toBe(PART.error)
        await expect.poll(() => backgroundOf(page.getByLabel('Full name'))).toBe(PART.invalidInput)
        expect(await backgroundOf(page.getByLabel('Company'))).toBe(PART.input)
      })

      await test.step('APP-FORMS-STYLE-004: a question className lands on it alone', async () => {
        const budget = page.locator('.form-field').filter({ has: page.getByText('Budget') })
        expect(await backgroundOf(budget)).toBe(PART.question)
        const company = page.locator('.form-field').filter({ has: page.getByLabel('Company') })
        expect(await backgroundOf(company)).toBe(PART.field)
      })

      await test.step('APP-FORMS-STYLE-005: an image from this site is drawn', async () => {
        expect(
          await page
            .locator('main[data-form-name="studio-intake"]')
            .evaluate((element) => getComputedStyle(element).backgroundImage)
        ).toContain('/brand/paper.avif')
      })

      await test.step("APP-FORMS-STYLE-006: the form's design stays on the form", async () => {
        expect(await backgroundOf(page.getByRole('button', { name: 'Send my request' }))).toBe(
          'rgb(15, 118, 110)'
        )
        await page.goto('/')
        expect(await backgroundOf(page.getByRole('button', { name: 'Book a call' }))).toBe(
          'rgb(124, 58, 237)'
        )
      })

      await test.step('APP-FORMS-STYLE-007: a placed form keeps its design inside its box', async () => {
        await page.goto('/')
        const placed = page.locator('[data-form-ref="studio-intake"]')
        expect(await backgroundOf(placed.getByRole('button', { name: 'Send my request' }))).toBe(
          'rgb(15, 118, 110)'
        )
        expect(await backgroundOf(page.getByRole('button', { name: 'Book a call' }))).toBe(
          'rgb(124, 58, 237)'
        )
      })

      await test.step("APP-FORMS-STYLE-008: the app's form root is drawn once, on the hosted page and around a placed form", async () => {
        const frames = () =>
          page.evaluate(() =>
            [...document.querySelectorAll('body *')]
              .filter((element) => {
                const style = getComputedStyle(element)
                return (
                  style.borderTopWidth === '4px' && style.borderTopColor === 'rgb(23, 230, 100)'
                )
              })
              .map(
                (element) => element.querySelector('form[data-form-name="studio-intake"]') !== null
              )
          )
        await page.goto('/forms/studio-intake')
        expect(await frames()).toEqual([true])
        await page.goto('/')
        await expect(page.getByRole('button', { name: 'Send my request' })).toBeVisible()
        expect(await frames()).toEqual([true])
        const ownRoot = await page.evaluate(
          (colour) =>
            [...document.querySelectorAll('body *')].some(
              (element) =>
                getComputedStyle(element).backgroundColor === colour &&
                element.querySelector('form[data-form-name="studio-intake"]') !== null
            ),
          PART.root
        )
        expect(ownRoot).toBe(true)
      })

      await test.step('APP-FORMS-STYLE-009: a box and a choice keep their focus ring under stripped classes', async () => {
        await page.goto('/forms/studio-intake')
        await page.getByLabel('Email').focus()
        await page.keyboard.press('Tab')
        const company = page.getByLabel('Company')
        await expect(company).toBeFocused()
        expect(await showsFocus(company)).toBe(true)
        await page.keyboard.press('Tab')
        const choice = page.getByRole('radio', { name: 'Under 5,000 euros' })
        await expect(choice).toBeFocused()
        expect(await showsFocus(choice)).toBe(true)
      })

      await test.step('APP-FORMS-STYLE-002: the brief, answered to the end, draws its ending', async () => {
        await page.goto('/forms/studio-brief')
        await page.getByRole('button', { name: 'Start the brief' }).click()
        await page.getByLabel('Full name').fill('Amélie Durand')
        await page.getByLabel('Email').fill('amelie.durand@example.org')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Company').fill('Atelier Durand')
        await page.getByRole('button', { name: 'Send my brief' }).click()
        const heading = page.getByRole('heading', { name: 'Thanks, we will call you' })
        await expect(heading).toBeVisible()
        const backgrounds = await heading.evaluate((element) => {
          const walk = (node: Element | null): readonly string[] =>
            node === null || node.tagName === 'BODY'
              ? []
              : [getComputedStyle(node).backgroundColor, ...walk(node.parentElement)]
          return walk(element)
        })
        expect(backgrounds).toContain(PART.ending)
      })

      await test.step("APP-FORMS-623: the form's own page follows the visitor's scheme, as the app's page does", async () => {
        const origin = new URL(page.url()).origin
        for (const scheme of ['dark', 'light'] as const) {
          const context = await browser.newContext({ baseURL: origin, colorScheme: scheme })
          const visitor = await context.newPage()
          const isDark = () =>
            visitor.evaluate(() => document.documentElement.classList.contains('dark'))
          await visitor.goto('/')
          expect(await isDark(), scheme).toBe(scheme === 'dark')
          await visitor.goto('/forms/studio-intake')
          expect(await isDark(), scheme).toBe(scheme === 'dark')
          await context.close()
        }
      })
    }
  )

  test(
    "APP-FORMS-623: a form on its own page follows the visitor's dark or light scheme, as the app's pages do",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the studio app, following the visitor's system scheme, with a page beside its form
      await startServerWithSchema({
        ...studioApp('studio-dark'),
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-GB', title: 'Northlight Studio', description: 'The studio' },
            components: [{ type: 'text' as const, element: 'h1' as const, content: 'Northlight' }],
          },
        ],
      })
      await page.goto('/')
      const origin = new URL(page.url()).origin

      for (const scheme of ['dark', 'light'] as const) {
        // WHEN: a visitor whose system prefers that scheme opens the app's page, then the form
        const context = await browser.newContext({
          baseURL: origin,
          colorScheme: scheme,
        })
        const visitor = await context.newPage()
        await visitor.goto('/')
        const pageIsDark = await visitor.evaluate(() =>
          document.documentElement.classList.contains('dark')
        )
        await visitor.goto('/forms/studio-intake')
        const formIsDark = await visitor.evaluate(() =>
          document.documentElement.classList.contains('dark')
        )

        // THEN: the form takes the scheme the app's page takes
        expect(pageIsDark, scheme).toBe(scheme === 'dark')
        expect(formIsDark, scheme).toBe(pageIsDark)
        await context.close()
      }
    }
  )
})
