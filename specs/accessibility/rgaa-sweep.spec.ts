/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { MailpitHelper } from '@/specs/fixtures/email'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the engine-level RGAA 4.1 / WCAG 2.1 AA sweep
 *
 * User Story: US-ACCESSIBILITY-RGAA-SWEEP
 * Source: docs/user-stories/as-developer/accessibility/rgaa-sweep.md
 *
 * Every page the engine renders is scanned with axe-core restricted to the
 * rules tagged WCAG 2 A, WCAG 2 AA and WCAG 2.1 AA, and the scan must report
 * ZERO violations. No rule is disabled: a rule switched off to turn this file
 * green is a defect, not a fix (docs/infrastructure/testing/axe-core.md).
 *
 * The surfaces are the ones a stranger meets first: every demo template
 * `sovrium init` scaffolds (booted on its own `app.yaml` and seed, exactly as
 * the template's own spec boots it), a page in French and in English, forms in
 * their error state, the authentication pages, dark mode, and the operator
 * console. The route set per template is bounded on purpose — the home page,
 * the sign-in page, and the template's main app pages — so a red names the
 * template and the route, and the run stays reasonable.
 *
 * The capability is a PLATFORM guarantee: a template ships no markup of its
 * own, so a violation found on a template page is the engine's to fix. That is
 * why these specs live in the platform tree rather than under a template's
 * spec directory.
 */

/**
 * The rule tags of the gate: WCAG 2.0 and 2.1, levels A and AA, which is what RGAA 4.1 rests on.
 * `wcag21a` carries the 2.1 level-A rules, Label in Name (2.5.3) among them.
 */
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

/** One axe violation on one route, projected to what a reader needs to route the fix. */
interface Finding {
  readonly surface: string
  readonly route: string
  readonly rule: string
  readonly impact: string
  readonly targets: readonly string[]
}

/** The day the template boards were drawn; the seeds pin it, as the template specs do. */
const BOARD_DAY = '2026-09-24'

interface Account {
  readonly email: string
  readonly password: string
  readonly name: string
}

/**
 * A template, how to boot it, and which of its routes the sweep visits.
 *
 * `bootstrapAdmin` seeds `account` through `AUTH_ADMIN_*` (the templates close
 * sign-up, so their first administrator comes from the environment); `mail`
 * points the template at the test mail server, for a template that sends;
 * `seed` runs `sovrium seed` before the boot, with `--today` when the seed is
 * dated. `publicRoutes` are scanned anonymously, `appRoutes` after signing in
 * as `account`.
 */
interface TemplateSweep {
  readonly slug: string
  readonly account?: Account
  readonly bootstrapAdmin: boolean
  readonly seed: 'dated' | 'undated' | 'none'
  readonly mail?: { readonly from: string; readonly fromName: string }
  readonly extraEnv?: Readonly<Record<string, string>>
  readonly publicRoutes: readonly string[]
  readonly appRoutes: readonly string[]
}

const TEMPLATES = {
  'hello-world': {
    slug: 'hello-world',
    bootstrapAdmin: false,
    seed: 'none',
    publicRoutes: ['/', '/404'],
    appRoutes: [],
  },
  crm: {
    slug: 'crm',
    account: {
      email: 'nora.quill@quillmoor.example',
      password: 'Crm-Demo-Password-2026',
      name: 'Nora Quill',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in', '/forms/enquiry', '/thanks'],
    appRoutes: [
      '/today',
      '/tasks',
      '/calls',
      '/calls/new',
      '/contacts',
      '/contacts/1',
      '/companies',
      '/companies/1',
      '/deals',
      '/deals/list',
      '/deals/calendar',
      '/deals/1',
      '/enquiries',
      '/figures',
      '/bring-in',
      '/bin',
    ],
  },
  prospecting: {
    slug: 'prospecting',
    account: {
      email: 'nell.ashdown@brindlecote.example',
      password: 'Brindlecote-Demo-Password-2026',
      name: 'Nell Ashdown',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/people',
      '/people/new',
      '/people/to-review',
      '/people/1',
      '/companies',
      '/companies/1',
      '/do-not-contact',
      '/sequences',
      '/sequences/new',
      '/sequences/1',
      '/sequences/1/people',
      '/messages/1',
      '/closed-days',
      '/my-mailbox',
    ],
  },
  invoicing: {
    slug: 'invoicing',
    account: {
      email: 'agathe.ferrand@fernoise.example',
      password: 'Fernoise-Demo-Password-2026',
      name: 'Agathe Ferrand',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/who-owes-me',
      '/quotes',
      '/quotes/6',
      '/quotes/6/paper',
      '/invoices',
      '/invoices/16',
      '/invoices/18',
      '/invoices/16/paper',
      '/bills',
      '/month',
      '/clients',
      '/clients/1',
      '/products',
      '/my-business',
    ],
  },
  'social-media': {
    slug: 'social-media',
    account: {
      email: 'ines.corbray@marrowfern.example',
      password: 'Marrowfern-Demo-Password-2026',
      name: 'Ines Corbray',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/publish/6',
      '/publish/21',
      '/ideas',
      '/posts',
      '/posts/new',
      '/posts/5',
      '/posts/18',
      '/calendar',
      '/results',
      '/agreements',
      '/agreements/1',
      '/networks',
      '/campaigns',
    ],
  },
  inventory: {
    slug: 'inventory',
    account: {
      email: 'sam.whitlow@copperleaf.example',
      password: 'Copperleaf-Demo-Password-2026',
      name: 'Sam Whitlow',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/products',
      '/products/board',
      '/products/gallery',
      '/movements',
      '/movements/calendar',
      '/suppliers',
      '/warehouses',
      '/forms/record-delivery',
    ],
  },
  expenses: {
    slug: 'expenses',
    account: {
      email: 'nadia.okafor@harbourline.example',
      password: 'Harbourline-Demo-Password-2026',
      name: 'Nadia Okafor',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: ['/', '/expenses', '/budgets'],
  },
  'equipment-loans': {
    slug: 'equipment-loans',
    account: {
      email: 'marco.bellini@fieldnote.example',
      password: 'Fieldnote-Demo-Password-2026',
      name: 'Marco Bellini',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/my-loans',
      '/assistant',
      '/equipment',
      '/equipment/catalogue',
      '/loans',
      '/loans/board',
      '/loans/late',
      '/crew',
      '/locations',
    ],
  },
  survey: {
    slug: 'survey',
    account: {
      email: 'iris.okafor@northlight.example',
      password: 'Northlight-Demo-Password-2026',
      name: 'Iris Okafor',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in', '/forms/research-survey'],
    appRoutes: ['/', '/research_survey_responses', '/panel', '/panel/calendar'],
  },
  registrations: {
    slug: 'registrations',
    account: {
      email: 'sam.achebe@riverside-makers.example',
      password: 'Riverside-Demo-Password-2026',
      name: 'Sam Achebe',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in', '/sign-in/link', '/forms/workshop-registration'],
    appRoutes: [
      '/',
      '/workshop_registration_responses',
      '/group_registration_responses',
      '/workshop_feedback_responses',
      '/workshops',
      '/workshops/calendar',
      '/all-forms',
    ],
  },
  'client-intake': {
    slug: 'client-intake',
    account: {
      email: 'ines.marchetti@brightwell.example',
      password: 'Brightwell-Demo-Password-2026',
      name: 'Ines Marchetti',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    mail: { from: 'intake@brightwell.example', fromName: 'Brightwell Clinic' },
    publicRoutes: ['/sign-in', '/forms/patient-intake'],
    appRoutes: [
      '/',
      '/review',
      '/patient_intake_responses',
      '/appointments',
      '/appointments/calendar',
    ],
  },
  hiring: {
    slug: 'hiring',
    account: {
      email: 'elise.moreau@harborandco.example',
      password: 'Harbor-Demo-Password-2026',
      name: 'Elise Moreau',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    extraEnv: { SMTP_HOST: '' },
    publicRoutes: [
      '/sign-in',
      '/forms/application?role=Barista',
      '/forms/reference?candidate=1',
      '/forms/offer-acceptance?candidate=1',
    ],
    appRoutes: [
      '/',
      '/candidates',
      '/candidates/board',
      '/application_responses',
      '/reference_responses',
      '/offer_acceptance_responses',
    ],
  },
  'staff-requests': {
    slug: 'staff-requests',
    account: {
      email: 'ines.moreau@meridian.example',
      password: 'Meridian-Desk-Demo-Password-2026',
      name: 'Ines Moreau',
    },
    bootstrapAdmin: true,
    seed: 'undated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/approvals',
      '/my-requests',
      '/time_off_responses',
      '/equipment_responses',
      '/onboarding_check_responses',
    ],
  },
  automations: {
    slug: 'automations',
    account: {
      email: 'lou.martin@birchandco.example',
      password: 'Birch-Demo-Password-2026',
      name: 'Lou Martin',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    extraEnv: { ORDERS_WEBHOOK_TOKEN: 'rgaa-sweep-orders-webhook-token-0123' },
    publicRoutes: ['/sign-in', '/forgot-password'],
    appRoutes: [
      '/',
      '/workflows',
      '/runs',
      '/exports',
      '/orders',
      '/orders/board',
      '/digests',
      '/failures',
    ],
  },
  projects: {
    slug: 'projects',
    account: {
      email: 'ama.owusu@larkspur.example',
      password: 'Larkspur-Demo-Password-2026',
      name: 'Ama Owusu',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in'],
    appRoutes: [
      '/',
      '/wiki/onboarding',
      '/projects',
      '/projects/timeline',
      '/projects/board',
      '/tasks/mine',
      '/meetings/calendar',
      '/connect-ai',
    ],
  },
  website: {
    slug: 'website',
    account: {
      email: 'mina.sato@kestrel-finch.example',
      password: 'Kestrel-Finch-Demo-Password-2026',
      name: 'Mina Sato',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: [
      '/',
      '/work',
      '/work/tidewell-ferries',
      '/blog',
      '/blog/calmer-onboarding',
      '/team',
      '/contact',
      '/sign-in',
    ],
    appRoutes: ['/admin/posts', '/admin/case-studies', '/admin/team', '/admin/messages'],
  },
  backend: {
    slug: 'backend',
    account: {
      email: 'ines.moreau@wrenfield.example',
      password: 'Wrenfield-Demo-Password-2026',
      name: 'Ines Moreau',
    },
    bootstrapAdmin: true,
    seed: 'undated',
    extraEnv: {
      WRENFIELD_WEBHOOK_SECRET: 'rgaa-sweep-wrenfield-webhook-secret-0123',
    },
    publicRoutes: ['/'],
    appRoutes: [],
  },
  'order-management': {
    slug: 'order-management',
    account: {
      email: 'rosa.lindqvist@alderpine.example',
      password: 'Alder-Pine-Demo-Password-2026',
      name: 'Rosa Lindqvist',
    },
    bootstrapAdmin: true,
    seed: 'dated',
    publicRoutes: ['/sign-in', '/magic-link', '/sso'],
    appRoutes: [
      '/',
      '/customers',
      '/customers/1',
      '/orders',
      '/refunds',
      '/approvals',
      '/settings',
      '/workflows',
      '/runs',
    ],
  },
} as const satisfies Record<string, TemplateSweep>

type TemplateSlug = keyof typeof TEMPLATES

interface BootedTemplate {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The Mailpit inbox a sending template is pointed at, as its own spec points it. */
const mailpit = new MailpitHelper()

/**
 * Seed a private copy of the template's database (when it has a seed), then
 * boot the template on it — the same environment the template's own spec
 * gives it (a local file store under the copy's data dir included), plus the
 * E2E AI mock so an assistant page renders its composer.
 */
async function bootTemplate(sweep: TemplateSweep): Promise<BootedTemplate> {
  const configPath = templateConfig(sweep.slug)
  const dataDir = await mkdtemp(join(tmpdir(), `sovrium-rgaa-${sweep.slug}-`))
  const account = sweep.account
  const env: Record<string, string> = {
    SOVRIUM_DATA_DIR: dataDir,
    DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
    AUTH_SECRET: `${sweep.slug}-rgaa-sweep-auth-secret-0123456789`,
    // A template that declares a bucket refuses to seed or boot without a file
    // store, so every swept copy keeps its files beside its database, as the
    // template specs do.
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: join(dataDir, 'storage'),
    ...(account !== undefined && sweep.bootstrapAdmin
      ? {
          AUTH_ADMIN_EMAIL: account.email,
          AUTH_ADMIN_PASSWORD: account.password,
          AUTH_ADMIN_NAME: account.name,
        }
      : {}),
    ...(account !== undefined ? { SOVRIUM_SEED_PASSWORD: account.password } : {}),
    ...(sweep.mail === undefined
      ? {}
      : mailpit.getSmtpEnv(sweep.mail.from, { fromName: sweep.mail.fromName })),
    ...new AiTestHelper().getEnv(),
    ...sweep.extraEnv,
  }

  if (sweep.seed !== 'none') {
    const args = sweep.seed === 'dated' ? [configPath, '--today', BOARD_DAY] : [configPath]
    const seeded = await captureCliCommand('seed', args, { env, timeout: 90_000 })
    if (seeded.exitCode !== 0) {
      throw new Error(
        `sovrium seed ${sweep.slug} exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`
      )
    }
  }

  const server = await startCliWithConfigFile(configPath, { port: 0, dataDir, env })
  return { server, url: server.url, dataDir }
}

async function shutdown(booted: BootedTemplate | undefined): Promise<void> {
  if (booted === undefined) return
  await booted.server.cleanup()
  await rm(booted.dataDir, { recursive: true, force: true })
}

/** Open a session for `account` in the page's cookie jar. */
async function signIn(page: Page, url: string, account: Account): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email: account.email, password: account.password },
  })
  if (!response.ok()) {
    throw new Error(
      `sign-in as ${account.email} answered ${response.status()}: ${await response.text()}`
    )
  }
}

/**
 * Wait until the page has settled: loaded, every island mounted, fonts in.
 * Contrast rules read computed styles, so a scan before the fonts and the
 * islands land reads a transient DOM.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load')
  // An island mounts when it can be seen or used: one below the fold waits for
  // the viewport, a quiet AI chat for a first focus or hover. So each one still
  // waiting is brought into reach and used, as a reader would, and every island
  // must then mount — one that never does still fails here.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const waiting = Array.from(
            document.querySelectorAll<HTMLElement>('[data-island]:not([data-island-ready])')
          )
          waiting
            .filter((host) => host.dataset.islandMounted !== 'true')
            .forEach((host) => {
              host.scrollIntoView({ block: 'nearest' })
              host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
              host.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
            })
          return waiting.length
        }),
      { timeout: 15_000, message: 'every island on the page mounts' }
    )
    .toBe(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  // Islands mount before their data lands, so wait until the DOM stops changing
  // (two reads half a second apart agree) and no region still announces itself busy.
  let previousSize = -1
  await expect
    .poll(
      async () => {
        const size = await page.evaluate(() => document.body.innerHTML.length)
        const stable = size === previousSize
        previousSize = size
        return stable
      },
      { intervals: [500], timeout: 15_000, message: 'the page stops changing' }
    )
    .toBe(true)
  await expect
    .poll(() => page.locator('[aria-busy="true"]').count(), {
      timeout: 10_000,
      message: 'no region on the page is still loading',
    })
    .toBe(0)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

/** Run the WCAG 2.1 AA rules on the page as it stands and project the violations. */
async function scanCurrentPage(page: Page, surface: string, route: string): Promise<Finding[]> {
  await settle(page)
  const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze()
  // `incomplete` items are not failures — axe could not decide and a human must
  // (contrast over an image or a gradient, say). They are kept for the manual audit.
  if (results.incomplete.length > 0) {
    await test.info().attach(`axe-incomplete ${surface} ${route}`, {
      body: JSON.stringify(
        results.incomplete.map((item) => ({
          rule: item.id,
          targets: item.nodes.map((node) => node.target.join(' ')),
        })),
        null,
        2
      ),
      contentType: 'application/json',
    })
  }
  return results.violations.map((violation) => ({
    surface,
    route,
    rule: violation.id,
    impact: violation.impact ?? 'unknown',
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }))
}

/** Navigate to `route` on `baseUrl` and scan it. */
async function scanRoute(
  page: Page,
  baseUrl: string,
  surface: string,
  route: string
): Promise<Finding[]> {
  const response = await page.goto(`${baseUrl}${route}`)
  const status = response?.status() ?? 0
  expect(status, `${surface} ${route} answers without a server error`).toBeLessThan(500)
  return scanCurrentPage(page, surface, route)
}

/** One line per finding: the surface, the route, the rule, its impact, and where it matched. */
function formatFindings(findings: readonly Finding[]): string {
  return findings
    .map((finding) => {
      const shown = finding.targets.slice(0, 6).join(' | ')
      const more = finding.targets.length > 6 ? ` (+${finding.targets.length - 6} more)` : ''
      return `  - ${finding.surface} ${finding.route}: ${finding.rule} [${finding.impact}] ×${finding.targets.length} → ${shown}${more}`
    })
    .join('\n')
}

/** Fail with every finding listed; attach them as JSON so a run's census can be read back. */
async function expectNoViolations(findings: readonly Finding[], what: string): Promise<void> {
  await test.info().attach(`axe-violations-${what}`, {
    body: JSON.stringify(findings, null, 2),
    contentType: 'application/json',
  })
  expect(
    findings,
    `${what} must have no WCAG 2.1 AA violations, found ${findings.length}:\n${formatFindings(findings)}`
  ).toHaveLength(0)
}

/**
 * Boot one template, scan its public routes anonymously, sign in as its
 * account, scan its app routes, and fail with the whole list.
 */
async function expectTemplateAccessible(page: Page, slug: TemplateSlug): Promise<void> {
  const sweep: TemplateSweep = TEMPLATES[slug]
  const booted = await bootTemplate(sweep)
  try {
    await page.context().clearCookies()
    const findings: Finding[] = []
    for (const route of sweep.publicRoutes) {
      findings.push(...(await scanRoute(page, booted.url, slug, route)))
    }
    if (sweep.appRoutes.length > 0 && sweep.account !== undefined) {
      await signIn(page, booted.url, sweep.account)
      for (const route of sweep.appRoutes) {
        findings.push(...(await scanRoute(page, booted.url, `${slug} (signed in)`, route)))
        // The scan must have read the signed-in page, not a bounce to the sign-in form.
        expect(page.url(), `${slug} ${route} is reachable signed in`).not.toMatch(
          /\/(sign-in|login)(\b|\/|\?|$)/
        )
      }
    }
    await expectNoViolations(findings, `the ${slug} template`)
  } finally {
    await page.context().clearCookies()
    await shutdown(booted)
  }
}

/** A page written in English and in French: one page, its words in `$t:` keys. */
const BILINGUAL_APP = {
  name: 'rgaa-bilingual',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    fallback: 'en',
    translations: {
      en: {
        'meta.title': 'Opening hours · Atelier Brun',
        'home.title': 'Opening hours',
        'home.lead': 'The workshop is open Tuesday to Saturday, from nine to six.',
        'home.link': 'Read the visiting rules',
      },
      fr: {
        'meta.title': "Horaires d'ouverture · Atelier Brun",
        'home.title': "Horaires d'ouverture",
        'home.lead': "L'atelier est ouvert du mardi au samedi, de neuf heures à dix-huit heures.",
        'home.link': 'Lire les règles de visite',
      },
    },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: '$t:meta.title' },
      components: [
        { type: 'text', element: 'h1', content: '$t:home.title' },
        { type: 'text', element: 'p', content: '$t:home.lead' },
        { type: 'link', props: { href: '/visiting' }, content: '$t:home.link' },
      ],
    },
  ],
} as const

/** The bilingual page in French and in English, each declaring its own language. */
async function expectLanguagePagesAccessible(
  page: Page,
  startServerWithSchema: StartServerWithSchema
): Promise<void> {
  await startServerWithSchema(BILINGUAL_APP)
  const findings: Finding[] = []
  for (const [route, lang] of [
    ['/fr/', 'fr'],
    ['/en/', 'en'],
  ] as const) {
    await page.goto(route)
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}\\b`))
    findings.push(...(await scanCurrentPage(page, `bilingual page (${lang})`, route)))
  }
  await expectNoViolations(findings, 'a page in French and in English')
}

/**
 * Submit the first form on the page empty and scan it in its error state. The
 * error state is asserted first — a control marked invalid, natively or with
 * `aria-invalid` — so the scan never reads an untouched form.
 */
async function scanFormInErrorState(
  page: Page,
  baseUrl: string,
  surface: string,
  route: string
): Promise<Finding[]> {
  await page.goto(`${baseUrl}${route}`)
  await settle(page)
  const form = page.locator('form').first()
  await form.locator('button[type="submit"], button:not([type])').first().click()
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.querySelectorAll('form :invalid, [aria-invalid="true"]').length
        ),
      { message: `${surface} ${route} shows its form in an error state` }
    )
    .toBeGreaterThan(0)
  return scanCurrentPage(page, `${surface} (empty submit)`, route)
}

async function expectFormErrorStatesAccessible(page: Page): Promise<void> {
  const website = await bootTemplate(TEMPLATES.website)
  const internal = await bootTemplate(TEMPLATES['order-management'])
  try {
    const findings = [
      ...(await scanFormInErrorState(page, website.url, 'website contact form', '/forms/contact')),
      ...(await scanFormInErrorState(page, internal.url, 'order-management sign-in', '/sign-in')),
    ]
    await expectNoViolations(findings, 'forms in their error state')
  } finally {
    await shutdown(website)
    await shutdown(internal)
  }
}

/**
 * The three authentication pages a visitor can reach without an account: the
 * template admits new people by invitation, so it has no sign-up page.
 */
async function expectAuthPagesAccessible(page: Page): Promise<void> {
  const booted = await bootTemplate(TEMPLATES['order-management'])
  try {
    await page.context().clearCookies()
    const findings: Finding[] = []
    for (const route of ['/sign-in', '/magic-link', '/sso']) {
      findings.push(...(await scanRoute(page, booted.url, 'auth page', route)))
    }
    await expectNoViolations(findings, 'the authentication pages')
  } finally {
    await shutdown(booted)
  }
}

/**
 * The same pages with the visitor's system set to dark: the templates follow
 * the system scheme, so emulating it turns the `dark` class on. That class is
 * asserted before each scan, so a page that ignored the emulation fails loudly
 * instead of re-scanning the light palette.
 */
async function expectDarkModeAccessible(page: Page): Promise<void> {
  await page.emulateMedia({ colorScheme: 'dark' })
  const website = await bootTemplate(TEMPLATES.website)
  const customers = await bootTemplate(TEMPLATES.crm)
  try {
    const findings: Finding[] = []
    const scanDark = async (baseUrl: string, surface: string, route: string): Promise<void> => {
      await page.goto(`${baseUrl}${route}`)
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
      findings.push(...(await scanCurrentPage(page, `${surface} (dark)`, route)))
    }
    await scanDark(website.url, 'website', '/')
    await scanDark(customers.url, 'crm', '/sign-in')
    await signIn(page, customers.url, TEMPLATES.crm.account)
    await scanDark(customers.url, 'crm (signed in)', '/today')
    await scanDark(customers.url, 'crm (signed in)', '/contacts')
    await expectNoViolations(findings, 'pages in dark mode')
  } finally {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.context().clearCookies()
    await shutdown(website)
    await shutdown(customers)
  }
}

/** The console's administrator, seeded at boot (the console is admin-only). */
const CONSOLE_ADMIN = {
  email: 'rgaa-console-admin@example.com',
  password: 'RgaaConsole-Pass-2026',
  name: 'Console Admin',
} as const

/** An ordinary operator app the console mounts onto, with one table holding real rows. */
const CONSOLE_APP = {
  name: 'rgaa-console-sweep',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'email' },
        { name: 'company', type: 'single-line-text' },
      ],
    },
  ],
} as const

type StartServerWithSchema = (
  app: typeof CONSOLE_APP | typeof BILINGUAL_APP,
  options?: { readonly adminBootstrap: typeof CONSOLE_ADMIN }
) => Promise<unknown>
type SignInFixture = (credentials: { email: string; password: string }) => Promise<unknown>

/**
 * The console's sign-in page anonymously, then its overview, a table list and
 * one record (its drawer asserted open) as the administrator.
 */
async function expectConsoleAccessible(
  page: Page,
  startServerWithSchema: StartServerWithSchema,
  signInFixture: SignInFixture
): Promise<void> {
  await startServerWithSchema(CONSOLE_APP, { adminBootstrap: CONSOLE_ADMIN })
  const findings: Finding[] = [...(await scanRoute(page, '', 'console', '/_admin/login'))]

  await signInFixture({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
  const created = await page.request.post('/api/tables/contacts/records', {
    data: { name: 'Aisha Nwosu', email: 'aisha.nwosu@helios.example', company: 'Helios' },
  })
  expect([200, 201]).toContain(created.status())
  const { id } = (await created.json()) as { id: number }

  for (const route of ['/_admin', '/_admin/records/contacts']) {
    findings.push(...(await scanRoute(page, '', 'console (signed in)', route)))
  }
  const recordRoute = `/_admin/records/contacts?record=${id}`
  await page.goto(recordRoute)
  // The drawer renders the record as editable fields, so its value sits in an input.
  const drawer = page.locator('[role="dialog"], body > section[role="region"]').last()
  await expect
    .poll(
      () =>
        drawer
          .locator('input, textarea')
          .evaluateAll((controls) =>
            controls.map((control) => (control as HTMLInputElement).value)
          ),
      { message: 'the record drawer opens on the record' }
    )
    .toContain('Aisha Nwosu')
  findings.push(...(await scanCurrentPage(page, 'console (signed in)', recordRoute)))

  await expectNoViolations(findings, 'the operator console')
}

test.describe('US-ACCESSIBILITY-RGAA-SWEEP: engine pages meet RGAA 4.1 / WCAG 2.1 AA', () => {
  // A template boots, seeds and visits up to eight pages: the default budget is too tight.
  test.describe.configure({ timeout: 300_000 })

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per template
  // ============================================================================

  test(
    'APP-ACCESSIBILITY-RGAA-027: the hello-world template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the hello-world template as scaffolded, with no seed
      // WHEN: its public pages are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'hello-world')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-028: the crm template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the crm template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'crm')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-029: the inventory template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the inventory template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'inventory')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-030: the expenses template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the expenses template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'expenses')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-031: the equipment-loans template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the equipment-loans template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'equipment-loans')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-032: the survey template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the survey template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'survey')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-034: the registrations template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the registrations template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'registrations')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-035: the client-intake template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the client-intake template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'client-intake')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-036: the hiring template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the hiring template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'hiring')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-037: the staff-requests template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the staff-requests template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'staff-requests')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-038: the automations template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the automations template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'automations')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-041: the projects template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the projects template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'projects')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-042: the website template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the website template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'website')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-043: the backend template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the backend template booted on its own seed
      // WHEN: its public pages are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'backend')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-044: the order-management template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the order-management template booted on its own seed
      // WHEN: its public pages, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'order-management')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-049: the invoicing template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the invoicing template booted on its own seed
      // WHEN: its sign-in page, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'invoicing')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-050: the social-media template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the social-media template booted on its own seed
      // WHEN: its sign-in page, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'social-media')
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-051: the prospecting template has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: the prospecting template booted on its own seed
      // WHEN: its sign-in page, then its app pages signed in, are scanned with the WCAG 2.1 AA rules
      // THEN: no scan reports a violation
      await expectTemplateAccessible(page, 'prospecting')
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — cross-cutting surfaces
  // ============================================================================

  test(
    'APP-ACCESSIBILITY-RGAA-045: a page in French and in English declares its language and has no violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose one page is written in English and in French
      // WHEN: the page is opened under /fr/ and under /en/
      // THEN: each declares its own language on <html> and its scan reports no violation
      await expectLanguagePagesAccessible(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-046: forms submitted empty, in their error state, have no violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: a public contact form with required fields (the website template)
      //        and a sign-in form (the order-management template)
      // WHEN: each is submitted empty, so its controls are marked invalid
      // THEN: the scan of each page in that error state reports no violation
      await expectFormErrorStatesAccessible(page)
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-047: the sign-in, magic-link and single sign-on pages have no violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: an internal tool with every sign-in method (the order-management template)
      // WHEN: its sign-in, magic-link and single sign-on pages are scanned
      // THEN: no scan reports a violation
      await expectAuthPagesAccessible(page)
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-048: pages rendered in dark mode have no violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page }) => {
      // GIVEN: a public website (website) and a customer list (crm) that follow the
      //        visitor's colour scheme, and a visitor set to dark
      // WHEN: a public page, a sign-in page and two signed-in pages are scanned in dark mode
      // THEN: no scan reports a violation
      await expectDarkModeAccessible(page)
    }
  )

  test(
    'APP-ACCESSIBILITY-RGAA-026: the operator console has no WCAG 2.1 AA violations',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn: signInFixture }) => {
      // GIVEN: an operator app with the console mounted and its administrator seeded
      // WHEN: its sign-in page is scanned anonymously, then its overview, a table
      //       list and an open record drawer as the administrator
      // THEN: no scan reports a violation
      await expectConsoleAccessible(page, startServerWithSchema, signInFixture)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-ACCESSIBILITY-RGAA-REGRESSION: every swept surface passes the WCAG 2.1 AA scan',
    { tag: ['@regression', '@domain:accessibility'] },
    async ({ page }) => {
      // Eight template boots in sequence; the rest of the sweep runs in the splits below.
      test.setTimeout(15 * 60_000)

      await test.step('APP-ACCESSIBILITY-RGAA-027: hello-world template', async () => {
        await expectTemplateAccessible(page, 'hello-world')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-028: crm template', async () => {
        await expectTemplateAccessible(page, 'crm')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-029: inventory template', async () => {
        await expectTemplateAccessible(page, 'inventory')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-030: expenses template', async () => {
        await expectTemplateAccessible(page, 'expenses')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-031: equipment-loans template', async () => {
        await expectTemplateAccessible(page, 'equipment-loans')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-032: survey template', async () => {
        await expectTemplateAccessible(page, 'survey')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-034: registrations template', async () => {
        await expectTemplateAccessible(page, 'registrations')
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 256 s — as one test the sweep takes 256 s; split three ways it runs 109 s, 93 s and 83 s
  test(
    'APP-ACCESSIBILITY-RGAA-REGRESSION-2: the client-intake, hiring, staff-requests, automations, projects and website templates pass the WCAG 2.1 AA scan',
    { tag: ['@regression', '@domain:accessibility'] },
    async ({ page }) => {
      // Eight template boots in sequence.
      test.setTimeout(15 * 60_000)

      await test.step('APP-ACCESSIBILITY-RGAA-035: client-intake template', async () => {
        await expectTemplateAccessible(page, 'client-intake')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-036: hiring template', async () => {
        await expectTemplateAccessible(page, 'hiring')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-037: staff-requests template', async () => {
        await expectTemplateAccessible(page, 'staff-requests')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-038: automations template', async () => {
        await expectTemplateAccessible(page, 'automations')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-041: projects template', async () => {
        await expectTemplateAccessible(page, 'projects')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-042: website template', async () => {
        await expectTemplateAccessible(page, 'website')
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 256 s — as one test the sweep takes 256 s; split three ways it runs 109 s, 93 s and 83 s
  test(
    'APP-ACCESSIBILITY-RGAA-REGRESSION-3: the remaining templates and the cross-cutting surfaces pass the WCAG 2.1 AA scan',
    { tag: ['@regression', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn: signInFixture }) => {
      // Five template boots, then the cross-cutting surfaces.
      test.setTimeout(15 * 60_000)

      await test.step('APP-ACCESSIBILITY-RGAA-043: backend template', async () => {
        await expectTemplateAccessible(page, 'backend')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-044: order-management template', async () => {
        await expectTemplateAccessible(page, 'order-management')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-049: invoicing template', async () => {
        await expectTemplateAccessible(page, 'invoicing')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-050: social-media template', async () => {
        await expectTemplateAccessible(page, 'social-media')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-051: prospecting template', async () => {
        await expectTemplateAccessible(page, 'prospecting')
      })

      await test.step('APP-ACCESSIBILITY-RGAA-045: French and English pages', async () => {
        await expectLanguagePagesAccessible(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-RGAA-046: forms in their error state', async () => {
        await expectFormErrorStatesAccessible(page)
      })

      await test.step('APP-ACCESSIBILITY-RGAA-047: authentication pages', async () => {
        await expectAuthPagesAccessible(page)
      })

      await test.step('APP-ACCESSIBILITY-RGAA-048: dark mode', async () => {
        await expectDarkModeAccessible(page)
      })

      await test.step('APP-ACCESSIBILITY-RGAA-026: operator console', async () => {
        await expectConsoleAccessible(page, startServerWithSchema, signInFixture)
      })
    }
  )
})
