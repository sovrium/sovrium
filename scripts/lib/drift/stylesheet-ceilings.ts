/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fresh-compiled stylesheet ceilings `Performance Budget Drift` holds for
 * three fixed sample apps (ADR-059 "Gates first", Amendments 2 and 3).
 *
 * WHAT IS MEASURED
 * ----------------
 * The bytes `compileCSSRaw` produces for each sample, decoded by the engine's
 * own decoder and compiled by the engine's own compiler from source:
 *
 *  - {@link TWO_ISLAND_SAMPLE_APP}: the page of spec `ADMIN-ECO-PAGE-WEIGHT-007`
 *    (`specs/ecoconception/default-render-page-weight.spec.ts`), a text block, a
 *    `navigation-menu` and a `dropdown-menu`, and NO form. It is what a class in
 *    CORE costs every app.
 *  - {@link HOSTED_FORM_SAMPLE_APP}: the same page plus one hosted form of two
 *    text questions. It is the BASE form, what every app declaring `forms`
 *    pays: the `page:forms` group, with the islands the form's own markup
 *    mounts (ADR-059 Amendment 3). A class in a file every hosted form draws
 *    lands here.
 *  - {@link EVERY_FORM_PART_SAMPLE_APP}: the same page plus forms drawing every
 *    `form:*` PART (a question kind, a layout, a screen behind its own
 *    `@cssPart` door). It is the BUDGET of the parts: a new question kind or
 *    screen lands here, and in no other number. {@link readFormPartCosts}
 *    prints what each part adds to the base form, so the growth stays visible
 *    part by part.
 *
 * `compileCSSRaw` is the compile with no file and no cache in front of it, so
 * no pre-compiled stamp is ever consulted: each ceiling measures what the
 * attribution (ADR-059 D3) changes. The spec's `FRESH_CSS` boot measures the
 * same compile.
 *
 * Only the default compile context is measured: `ECO_DESIGN_LAYER=off` and
 * `SOVRIUM_FORCE_NATIVE_FREE_CSS=1` change the output, and the gate refuses to
 * read a number under either rather than compare it with a ceiling taken
 * without them.
 *
 * THE RULE: the fixed-slack rule of `Performance Budget Drift`, with a dead band
 * ------------------------------------------------------------------------------
 * Each ceiling is a reading plus its slack, held in both directions as the
 * universal payload is: EXCEEDED when the compile
 * grows past the ceiling, LOOSE when it drops so far that the ceiling sits more
 * than {@link STYLESHEET_DEAD_BAND_BYTES} above reading + slack. The two CORE
 * and base-form ceilings carry {@link STYLESHEET_SLACK_BYTES}; the parts budget
 * carries {@link FORM_PARTS_ALLOWANCE_BYTES}, so a set of question kinds fits
 * without a gate edit each and only a larger growth asks for one.
 *
 * The dead band is what lets two branches land in either order: a drop of a
 * few bytes on one branch (another's merge, a reworded class) does not oblige
 * a one-byte edit of the constant, which the other branch would conflict with.
 * A drop is banked once it is worth banking; a raise is a conscious edit with
 * its reason, by the owner of this file (`.claude/rules/quality-gates.md`,
 * "Raising a stylesheet ceiling"). `bun run css:budget` prints the readings,
 * their headroom, the cost of each part and the classes a change moved.
 */

import { Effect } from 'effect'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { compileCSSRaw } from '@/infrastructure/css'
import { FEATURE_CSS_TYPES } from '@/infrastructure/css/feature-css-types'
import { COMPONENT_CSS_GROUPS } from '@/infrastructure/css/generated-css-assets.generated'
import { resolveNativeFreeCandidates } from '@/infrastructure/css/native-free-compiler'
import { compileCandidates, sourceCssFor } from '../css-attribution-compile'
import type { App } from '@/domain/models/app'

/**
 * The `ADMIN-ECO-PAGE-WEIGHT-007` page, verbatim from the spec's
 * `pageShell(...)` + `TWO_ISLAND_APP`. The unit test reads the spec file and
 * fails when the two drift apart.
 */
export const TWO_ISLAND_SAMPLE_APP = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'weight-probe',
      path: '/',
      meta: { lang: 'en-US', title: 'Weight probe', description: 'Weight probe' },
      components: [
        { type: 'text', content: 'Weight probe page' },
        {
          type: 'navigation-menu',
          navItems: [
            { label: 'Docs', href: '/docs' },
            { label: 'Pricing', href: '/pricing' },
          ],
        },
        {
          type: 'dropdown-menu',
          triggerLabel: 'Get started',
          menuItems: [
            { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
            { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The two-island page plus the smallest real hosted form: a table the form
 * writes to and a form of two text questions, served at `/forms/contact`. It
 * names no question kind, layout or screen on purpose: since ADR-059
 * Amendment 3 its number is the BASE form, what every app with `forms` pays,
 * and a part a form only draws when it asks for it is priced by
 * {@link EVERY_FORM_PART_SAMPLE_APP} instead.
 */
export const HOSTED_FORM_SAMPLE_APP = {
  ...TWO_ISLAND_SAMPLE_APP,
  name: 'hosted-form-app',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'company', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact us',
      submitTo: { table: 'contacts' },
      fields: [
        { kind: 'table-field', column: 'email', required: true },
        { kind: 'table-field', column: 'company' },
      ],
    },
  ],
} as const

/** The questions and settings of the every-part sample, one per `form:*` part. */
const EVERY_PART_QUESTIONS = [
  { kind: 'table-field', column: 'email', required: true },
  { kind: 'table-field', column: 'score' },
  { kind: 'table-field', column: 'resume' },
  { kind: 'table-field', column: 'cover_letter' },
  {
    kind: 'standalone',
    name: 'recommend',
    label: 'How likely are you to recommend us?',
    inputType: 'scale',
    scale: { preset: 'nps' },
  },
  {
    kind: 'standalone',
    name: 'visit',
    label: 'Rate your visit',
    inputType: 'matrix',
    matrix: {
      rows: [
        { value: 'staff', label: 'Staff' },
        { value: 'speed', label: 'Speed' },
      ],
      columns: [
        { value: 'poor', label: 'Poor' },
        { value: 'good', label: 'Good' },
      ],
    },
  },
  {
    kind: 'standalone',
    name: 'priorities',
    label: 'What matters most?',
    inputType: 'ranking',
    options: [
      { value: 'price', label: 'Price' },
      { value: 'quality', label: 'Quality' },
    ],
  },
  {
    kind: 'standalone',
    name: 'come_back_for',
    label: 'What would bring you back?',
    inputType: 'radio',
    options: [
      { value: 'menu', label: 'The menu' },
      { value: 'prices', label: 'The prices' },
    ],
    other: {},
  },
  { kind: 'signature', name: 'agreement', label: 'Sign the charter' },
  {
    kind: 'section',
    heading: 'Our kitchen',
    media: { type: 'embed', src: 'https://youtu.be/dQw4w9WgXcQ', title: 'A tour of the kitchen' },
  },
  {
    kind: 'standalone',
    name: 'dish',
    label: 'Pick a dish',
    inputType: 'radio',
    options: [
      { value: 'tagine', label: 'Tagine', image: '/menu/tagine.avif' },
      { value: 'couscous', label: 'Couscous', image: '/menu/couscous.avif' },
    ],
  },
] as const

/**
 * The hosted-form sample plus a form that draws EVERY part of the hosted form
 * the attribution splits off (ADR-059 Amendment 3): a rating and a file column,
 * a scale, a matrix, a ranking, a signature, a section carrying media, a
 * picture choice, a welcome screen, an availability window and save for later,
 * in the one-question layout, and a second form in the multi-step
 * layout. Its ceiling is the budget of the form PARTS: a class a new question
 * kind or screen draws behind its own `@cssPart` door lands here, and in no
 * other number. When a part is added, its question or setting is added here in
 * the same change-set (the unit test fails on a `form:*` part this sample does
 * not declare).
 */
export const EVERY_FORM_PART_SAMPLE_APP = {
  ...HOSTED_FORM_SAMPLE_APP,
  name: 'every-form-part-app',
  tables: [
    ...HOSTED_FORM_SAMPLE_APP.tables,
    {
      id: 2,
      name: 'applications',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'score', type: 'rating' },
        { id: 3, name: 'resume', type: 'single-attachment' },
        // A rich-text column, so its question draws `form:rich-text`.
        { id: 4, name: 'cover_letter', type: 'rich-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      // The places an appointment question books (`form:appointment`).
      id: 3,
      name: 'bookings',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'starts_at', type: 'datetime' },
        { id: 3, name: 'ends_at', type: 'datetime' },
        { id: 4, name: 'seat', type: 'integer' },
        { id: 5, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
      ],
      unique: [{ fields: ['starts_at', 'seat'] }],
    },
  ],
  forms: [
    ...HOSTED_FORM_SAMPLE_APP.forms,
    {
      id: 5,
      name: 'book',
      title: 'Book',
      submitTo: { table: 'bookings' },
      fields: [
        { kind: 'table-field', column: 'email', required: true },
        {
          kind: 'appointment',
          name: 'slot',
          bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '30m',
          weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
        },
      ],
    },
    {
      id: 2,
      name: 'apply',
      title: 'Apply',
      description: 'Bring:\n- your resume',
      submitTo: { table: 'applications' },
      layout: 'one-question',
      display: { welcome: { title: 'Welcome' } },
      availability: { closesAt: '2999-01-01T00:00:00Z' },
      saveAndResume: { enabled: true },
      results: { audience: 'all', questions: [{ name: 'come_back_for' }] },
      fields: EVERY_PART_QUESTIONS,
    },
    {
      // A quiz: its practice check, its locked mode and its result page (`form:quiz`).
      id: 4,
      name: 'apply-quiz',
      title: 'Apply quiz',
      submitTo: {},
      fields: [
        {
          kind: 'standalone',
          name: 'pick',
          inputType: 'radio',
          options: [{ value: 'a' }, { value: 'b' }],
        },
      ],
      quiz: {
        questions: [{ name: 'pick', correct: 'a' }],
        practice: true,
        lockdown: { fullscreen: true },
      },
    },
    {
      id: 3,
      name: 'apply-in-steps',
      title: 'Apply in steps',
      submitTo: { table: 'applications' },
      layout: 'multi-step',
      availability: { draft: true, timeLimit: '20m' },
      display: { progress: { format: 'percent', bar: true } },
      review: { enabled: true },
      fields: [
        // Half a row: its questions side by side (`form:question-columns`).
        { kind: 'table-field', column: 'email', required: true, width: 'half' },
        { kind: 'table-field', column: 'score' },
      ],
      steps: [
        { id: 'who', title: 'Who', fields: ['email'] },
        { id: 'how', title: 'How', fields: ['score'] },
      ],
    },
  ],
} as const

/**
 * Ceiling for the two-island sample's fresh compile, in bytes: a reading plus
 * {@link STYLESHEET_SLACK_BYTES}.
 *
 * The CORE set every app compiles is in it: a menu's open panel and rows, the
 * toast variants with their tone icon and title line (a toast can be raised on
 * any page; its glyphs are served files the masks name, not inline data URLs)
 * and the streamed-page rule. An app with no `forms` compiles none of the hosted
 * form's classes (`page:forms`, ADR-059 Amendment 2).
 */
export const TWO_ISLAND_STYLESHEET_CEILING_BYTES = 150_752

/**
 * Ceiling for the hosted-form (BASE form) sample's fresh compile, in bytes: a
 * reading plus {@link STYLESHEET_SLACK_BYTES}.
 *
 * An app with `forms` compiles the islands its form's markup mounts, not the
 * whole `form` component type; the question kinds, layouts and screens a form
 * draws only on request are `form:*` parts (ADR-059 Amendment 3).
 */
export const HOSTED_FORM_STYLESHEET_CEILING_BYTES = 167_286

/**
 * Ceiling for the every-part sample's fresh compile, in bytes: a reading plus
 * {@link FORM_PARTS_ALLOWANCE_BYTES}. The budget of the hosted form's parts
 * (ADR-059 Amendment 3).
 *
 * `form:rich-text` names no class group, every editor class being in the core
 * sheet already, so a class drawn behind its door lands in this number.
 */
export const EVERY_FORM_PART_STYLESHEET_CEILING_BYTES = 177_232

/** The slack above the two-island and base-form readings, and the room a drop must exceed. */
export const STYLESHEET_SLACK_BYTES = 512

/**
 * The slack above the every-part reading: room for a set of question kinds,
 * layouts and screens (each part prints its own cost) without a gate edit per
 * slice. Growth past it is a raise by this file's owner.
 */
export const FORM_PARTS_ALLOWANCE_BYTES = 8192

/**
 * How far above reading + slack a ceiling may sit before it is LOOSE. Without
 * it a one-byte drop on one branch obliges a one-byte edit that a sibling
 * branch then conflicts with; a drop smaller than this is banked by the next
 * edit of the constant, not forced.
 */
export const STYLESHEET_DEAD_BAND_BYTES = 256

/**
 * Floor on a measurement: the spec itself asserts the served stylesheet is
 * over 50,000 B, and the preflight plus the theme layers alone exceed that, so
 * a compile under it means the measurement broke (a fallback stylesheet, an
 * empty source), not that the page got lighter.
 */
export const STYLESHEET_SENTINEL_BYTES = 50_000

/** One ceiling the gate holds: its sample, its constant, and what growth in it most likely means. */
export interface StylesheetCeiling {
  readonly id: 'two-island' | 'hosted-form' | 'every-form-part'
  /** Upper-case name the findings lead with. */
  readonly title: string
  readonly sample: unknown
  readonly ceiling: number
  /** The slack this ceiling is a reading plus. */
  readonly slack: number
  /** The constant to edit, named in every finding. */
  readonly constant: string
  /** The likeliest cause of growth, printed with EXCEEDED. */
  readonly growth: string
}

export const STYLESHEET_CEILINGS: readonly StylesheetCeiling[] = [
  {
    id: 'two-island',
    title: 'TWO-ISLAND STYLESHEET',
    sample: TWO_ISLAND_SAMPLE_APP,
    ceiling: TWO_ISLAND_STYLESHEET_CEILING_BYTES,
    slack: STYLESHEET_SLACK_BYTES,
    constant: 'TWO_ISLAND_STYLESHEET_CEILING_BYTES',
    growth:
      'a class landed in a file no component type or page feature reaches, so every app now ' +
      'compiles it (`bun run css:budget` lists the classes that entered CORE and the files ' +
      'holding them)',
  },
  {
    id: 'hosted-form',
    title: 'BASE HOSTED-FORM STYLESHEET',
    sample: HOSTED_FORM_SAMPLE_APP,
    ceiling: HOSTED_FORM_STYLESHEET_CEILING_BYTES,
    slack: STYLESHEET_SLACK_BYTES,
    constant: 'HOSTED_FORM_STYLESHEET_CEILING_BYTES',
    growth:
      'the base hosted form drew new classes, which every app with `forms` now compiles: a ' +
      'question kind, layout or screen drawn only on request belongs behind an `@cssPart` door ' +
      '(`bun run css:budget` lists the classes that entered `page:forms`)',
  },
  {
    id: 'every-form-part',
    title: 'FORM PARTS STYLESHEET',
    sample: EVERY_FORM_PART_SAMPLE_APP,
    ceiling: EVERY_FORM_PART_STYLESHEET_CEILING_BYTES,
    slack: FORM_PARTS_ALLOWANCE_BYTES,
    constant: 'EVERY_FORM_PART_STYLESHEET_CEILING_BYTES',
    growth:
      'the form parts outgrew their allowance (`bun run css:budget` prints what each ' +
      '`form:*` part costs); a raise is the gate owner’s, with that census in the commit',
  },
]

const WHERE = 'scripts/lib/drift/stylesheet-ceilings.ts'

/** The verdict for one ceiling, pure so the rule is unit-tested. Empty when within it. */
export const stylesheetCeilingFindings = (
  ceiling: Pick<StylesheetCeiling, 'title' | 'constant' | 'growth'>,
  measured: number,
  limit: number,
  slack: number = STYLESHEET_SLACK_BYTES,
  deadBand: number = STYLESHEET_DEAD_BAND_BYTES
): readonly string[] => {
  const target = measured + slack
  const where = `${ceiling.constant} in ${WHERE}`
  if (measured > limit) {
    return [
      `${ceiling.title} CEILING EXCEEDED by ${measured - limit} B: its sample app compiles to ` +
        `${measured} B, ceiling ${limit} B. Most likely ${ceiling.growth}. If the growth is ` +
        `legitimate, set ${where} to ${target} (measured + ${slack} B) with its reason.`,
    ]
  }
  if (limit > target + deadBand) {
    return [
      `${ceiling.title} CEILING IS LOOSE by ${limit - target} B (over the ${deadBand} B dead ` +
        `band): its sample app compiles to ${measured} B, ceiling ${limit} B. Lower ${where} to ` +
        `${target} (measured + ${slack} B) in this commit, so the drop is banked.`,
    ]
  }
  return []
}

/** `sample` decoded, or a throw naming why it no longer decodes. */
const decodeSample = (sample: unknown): App => {
  const decoded = decodeAppConfigObject(sample)
  if (!decoded.valid) {
    throw new Error(
      `a stylesheet sample app no longer decodes: ${JSON.stringify(decoded).slice(0, 400)}`
    )
  }
  return decoded.app as App
}

const assertDefaultContext = (env: Readonly<Record<string, string | undefined>>): void => {
  if (env.ECO_DESIGN_LAYER === 'off' || env.SOVRIUM_FORCE_NATIVE_FREE_CSS === '1') {
    throw new Error(
      'the stylesheet ceilings are taken in the default compile context; unset ' +
        'ECO_DESIGN_LAYER=off / SOVRIUM_FORCE_NATIVE_FREE_CSS=1 to measure them.'
    )
  }
}

const assertOverSentinel = (bytes: number): number => {
  if (bytes < STYLESHEET_SENTINEL_BYTES) {
    throw new Error(
      `a stylesheet sample app compiled to ${bytes} B, under the ${STYLESHEET_SENTINEL_BYTES} B ` +
        `sentinel: the compile fell back or lost its source CSS, and the ceiling is vacuous ` +
        `until it is fixed.`
    )
  }
  return bytes
}

/**
 * Decode `sample` and compile its stylesheet fresh. Throws when the compile
 * context is not the default one, when the app no longer decodes, or when the
 * result falls under the sentinel.
 */
export const measureStylesheet = async (
  sample: unknown,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<number> => {
  assertDefaultContext(env)
  const { css } = await Effect.runPromise(compileCSSRaw(decodeSample(sample)))
  return assertOverSentinel(Buffer.byteLength(css, 'utf8'))
}

/** One measured ceiling, with its verdict. */
export interface StylesheetReading {
  readonly ceiling: StylesheetCeiling
  readonly measured: number
  readonly findings: readonly string[]
}

/** Measure every ceiling, in order, with its verdict. */
export const readStylesheetCeilings = async (
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<readonly StylesheetReading[]> => {
  const readings: StylesheetReading[] = []
  for (const ceiling of STYLESHEET_CEILINGS) {
    const measured = await measureStylesheet(ceiling.sample, env)
    readings.push({
      ceiling,
      measured,
      findings: stylesheetCeilingFindings(ceiling, measured, ceiling.ceiling, ceiling.slack),
    })
  }
  return readings
}

/** The hosted form's parts, in the order the runtime lists them. */
export const FORM_PARTS: readonly string[] = [...FEATURE_CSS_TYPES].filter((type) =>
  type.startsWith('form:')
)

/** What one part adds to the base form's stylesheet, report-only. */
export interface FormPartCost {
  readonly part: string
  /** Bytes the base-form compile grows by when this part alone is declared too. */
  readonly bytes: number
  /** Classes the part adds that the base form does not already compile. */
  readonly classes: number
}

/**
 * The cost of each `form:*` part on top of the base form: the base sample's
 * candidates, then the same plus every group naming the part, each compiled
 * with a fresh compiler over the default source. A census, never a verdict:
 * the every-part ceiling holds their sum.
 */
export const readFormPartCosts = async (
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<readonly FormPartCost[]> => {
  assertDefaultContext(env)
  const base = resolveNativeFreeCandidates(decodeSample(HOSTED_FORM_SAMPLE_APP))
  const source = await sourceCssFor(undefined)
  const baseBytes = Buffer.byteLength(await compileCandidates(source, base), 'utf8')
  assertOverSentinel(baseBytes)
  const known = new Set(base)
  const costs: FormPartCost[] = []
  for (const part of FORM_PARTS) {
    const added = [
      ...new Set(
        COMPONENT_CSS_GROUPS.filter((group) => group.types.includes(part)).flatMap(
          (group) => group.classes
        )
      ),
    ].filter((candidate) => !known.has(candidate))
    const css = added.length === 0 ? '' : await compileCandidates(source, [...base, ...added])
    const bytes = added.length === 0 ? 0 : Buffer.byteLength(css, 'utf8') - baseBytes
    costs.push({ part, bytes, classes: added.length })
  }
  return costs
}

const bytes = (n: number): string => `${n.toLocaleString('en-US')} B`

/** `two-island 148,741 B / 149,253 B (512 B headroom)`: the scope-line form of one reading. */
export const formatStylesheetReading = ({ ceiling, measured }: StylesheetReading): string =>
  `${ceiling.id} ${bytes(measured)} / ${bytes(ceiling.ceiling)} ` +
  `(${bytes(ceiling.ceiling - measured)} headroom)`

/** `form:scale +935 B (7 classes)`: the census form of one part. */
export const formatFormPartCost = ({ part, bytes: added, classes }: FormPartCost): string =>
  `${part} +${bytes(added)} (${classes} class${classes === 1 ? '' : 'es'})`

/** The gate's scope-line clause: every reading, then each part's cost over the base form. */
export const formatStylesheetScope = (
  readings: readonly StylesheetReading[],
  parts: readonly FormPartCost[]
): string =>
  `stylesheets (fresh) ${readings.map(formatStylesheetReading).join(', ')}; form parts over the ` +
  `base form (report-only) ${parts.map(formatFormPartCost).join(', ')}`

/** What `Performance Budget Drift` reads: every ceiling's findings, and its scope-line clause. */
export const readStylesheetGate = async (
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<{ readonly findings: readonly string[]; readonly scope: string }> => {
  const readings = await readStylesheetCeilings(env)
  const parts = await readFormPartCosts(env)
  return {
    findings: readings.flatMap((reading) => reading.findings),
    scope: formatStylesheetScope(readings, parts),
  }
}
