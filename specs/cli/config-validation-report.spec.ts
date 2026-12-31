/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the CLI config report: every mistake in one run
 *
 * Source: docs/user-stories/as-developer/cli/config-validation-report.md
 *
 * The `--json` document shape and its reader below are the ones
 * `config-validation.spec.ts` asserts on; they are repeated here rather than
 * shared, because a spec file imported by another registers its tests twice.
 */

/** One structured finding, read defensively — the shape is what is under test. */
interface JsonFinding {
  readonly path?: unknown
  readonly message?: unknown
  readonly accepted?: readonly unknown[]
  readonly sourceFile?: unknown
  readonly severity?: unknown
}

/** The whole document `sovrium validate --json` writes to stdout. */
interface JsonReport {
  readonly valid?: unknown
  readonly files?: readonly unknown[]
  readonly findings?: readonly JsonFinding[]
  readonly notices?: readonly unknown[]
}

type CliResult = Awaited<ReturnType<typeof captureCliCommand>>

const nonEmptyLines = (stderr: string): readonly string[] =>
  stderr.split('\n').filter((line) => line.trim().length > 0)

/**
 * Assert that stdout is exactly one JSON document, and hand it back.
 *
 * This is the FIRST assertion of every `--json` criterion, deliberately. The
 * whole promise of the flag is that a program can read the verdict, and a
 * program's first act is `JSON.parse` — so "stdout did not parse" is the
 * failure that describes what is actually missing. Asserting the exit code
 * first would report `expected 0, received 1` and say nothing about why.
 *
 * Both streams ride along in the message because every interesting failure is
 * on the other one: a refused flag, a prose report where JSON belongs, a notice
 * that leaked off stderr. None of them is visible from the parse result alone.
 *
 * Named `expect*` deliberately — see `expectUnresolvedTableReport` above.
 */
const expectJsonReport = (result: CliResult, why: string): JsonReport => {
  const parsed = ((): JsonReport | undefined => {
    try {
      const value: unknown = JSON.parse(result.stdout)
      return typeof value === 'object' && value !== null ? (value as JsonReport) : undefined
    } catch {
      return undefined
    }
  })()

  expect(
    parsed,
    `${why}\n--- stdout ---\n${result.stdout || '(empty)'}\n--- stderr ---\n${result.stderr || '(empty)'}`
  ).toBeDefined()

  return parsed ?? {}
}

// ─── Every mistake in one run (CLI-VALIDATE-052..058) ────────────────────────

/**
 * Which of the three independent mistakes a CRM config carries.
 *
 * One mistake per section, each of a different kind, so a report that names
 * all three cannot be explained by one walk that happened to cross two of them:
 *
 * - `strategyTypo` — `auth.strategies[0].type: emailAndPasword`, a wrong value
 *   for a discriminated union, reported with its accepted variants;
 * - `missingFieldName` — `tables[0].fields[0]` without its required `name`;
 * - `propertyTypo` — `elemnt` on a `text` component, reported with `Did you
 *   mean 'element'?`.
 *
 * With none of them the config validates.
 */
interface CrmMistakes {
  readonly strategyTypo: boolean
  readonly missingFieldName: boolean
  readonly propertyTypo: boolean
}

const ALL_THREE_MISTAKES: CrmMistakes = {
  strategyTypo: true,
  missingFieldName: true,
  propertyTypo: true,
}

const NO_MISTAKES: CrmMistakes = {
  strategyTypo: false,
  missingFieldName: false,
  propertyTypo: false,
}

/** The home page, as the lines of its own YAML document. */
const crmHomePageLines = (propertyTypo: boolean): readonly string[] => [
  'name: home',
  'path: /',
  'components:',
  '  - type: text',
  `    ${propertyTypo ? 'elemnt' : 'element'}: h1`,
  '    content: Welcome to Acme CRM',
]

/**
 * Write a CRM project to a fresh directory and return its root config.
 *
 * `single` keeps the home page inline in `app.yaml`; `split` moves it to
 * `pages/home.yaml` behind an array-element `$ref` — the shape where the
 * resolved path `pages[0].components[0]` names a document the author never
 * opened, so the report has to say which file to open.
 */
const writeCrmProject = async (
  mistakes: CrmMistakes,
  layout: 'single' | 'split'
): Promise<{
  readonly dir: string
  readonly appPath: string
  readonly cleanup: () => Promise<void>
}> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-every-mistake-'))
  const pageLines =
    layout === 'split'
      ? ['pages:', '  - $ref: ./pages/home.yaml']
      : [
          'pages:',
          ...crmHomePageLines(mistakes.propertyTypo).map(
            (line, index) => `${index === 0 ? '  - ' : '    '}${line}`
          ),
        ]
  const appLines = [
    'name: acme-crm',
    'auth:',
    '  strategies:',
    `    - type: ${mistakes.strategyTypo ? 'emailAndPasword' : 'emailAndPassword'}`,
    'tables:',
    '  - id: 1',
    '    name: contacts',
    '    fields:',
    '      - id: 1',
    ...(mistakes.missingFieldName ? [] : ['        name: email']),
    '        type: email',
    ...pageLines,
  ]
  if (layout === 'split') {
    await mkdir(join(dir, 'pages'))
    await writeFile(
      join(dir, 'pages', 'home.yaml'),
      `${crmHomePageLines(mistakes.propertyTypo).join('\n')}\n`
    )
  }
  const appPath = join(dir, 'app.yaml')
  await writeFile(appPath, `${appLines.join('\n')}\n`)
  return { dir, appPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/**
 * `tables[0].fields[0].name` respelled the way the decoder's own fallback prints
 * it: `["tables"][0]["fields"][0]["name"]`.
 *
 * Two spellings of a location coexist in the report — the reporter's dotted path
 * and the decoder's bracketed one. These specs are about WHICH issues are
 * reported, so they accept either.
 */
const bracketedPath = (dotted: string): string => dotted.replace(/\.?([A-Za-z_$][\w$]*)/g, '["$1"]')

/** The position of `dotted` in `report` in either spelling, or -1. */
const locationIndex = (report: string, dotted: string): number => {
  const dottedAt = report.indexOf(dotted)
  return dottedAt >= 0 ? dottedAt : report.indexOf(bracketedPath(dotted))
}

/** Named `expect*` deliberately — see `expectUnresolvedTableReport` above. */
const expectLocated = (report: string, dotted: string, why: string): void => {
  expect(locationIndex(report, dotted), `${why}\n--- report ---\n${report}`).toBeGreaterThanOrEqual(
    0
  )
}

/**
 * Assert the prose report names all three CRM mistakes, each with its location
 * and the help it already earns when it is the only mistake in the file.
 */
const expectEveryCrmMistakeReported = (report: string): void => {
  expect(
    report,
    `the wrong strategy type was not reported — only the first mistake found was:\n${report}`
  ).toContain('Expected Auth Strategy')
  expect(report).toContain('Accepted variants: Email and Password Strategy')
  expectLocated(report, 'auth.strategies[0]', 'the wrong strategy type is not located')

  expect(report, `the missing field name was not reported:\n${report}`).toContain('Missing key')
  expectLocated(report, 'tables[0].fields[0].name', 'the missing field name is not located')

  expect(
    report,
    `the misspelled property was not reported — only the first mistake found was:\n${report}`
  ).toContain("Unknown property 'elemnt' on component type 'text'")
  expect(report).toContain("Did you mean 'element'?")
  expectLocated(report, 'pages[0].components[0]', 'the misspelled property is not located')
}

/**
 * The report a refusing command printed, minus the lines that name the command.
 *
 * `validate` heads its report `Error: Validation failed.`; `start` and `build`
 * head the same report with the action that did not happen and close it with a
 * pointer to `validate`. Everything between is the report itself, and that part
 * must be identical — "one validation, three commands" is the published promise.
 */
const reportBody = (output: string): readonly string[] =>
  nonEmptyLines(output)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('Error:') && !line.startsWith('Run `sovrium validate'))

/**
 * Assert that `command` refuses the split CRM project with the very report
 * `sovrium validate` prints for it, and starts or builds nothing.
 *
 * The data directory and the working directory are the project's own, so a
 * refusal that slipped past would write into a throwaway directory rather than
 * into the repository the suite runs from.
 */
const expectCommandToPrintTheValidateReport = async (
  command: 'start' | 'build',
  action: 'started' | 'built'
): Promise<void> => {
  const project = await writeCrmProject(ALL_THREE_MISTAKES, 'split')
  try {
    const validated = await captureCliCommand('validate', [project.appPath])
    const refused = await captureCliCommand(command, [project.appPath], {
      cwd: project.dir,
      env: { SOVRIUM_DATA_DIR: join(project.dir, '.sovrium'), PORT: '0' },
      timeout: 60_000,
    })
    const output = `${refused.stdout}\n${refused.stderr}`

    expect(
      refused.exitCode,
      `\`sovrium ${command}\` did not refuse a config with three mistakes:\n${output}`
    ).not.toBe(0)
    expect(refused.exitCode, `\`sovrium ${command}\` never exited — it booted`).not.toBeNull()
    expect(output).toContain(`nothing was ${action}`)
    expectEveryCrmMistakeReported(output)
    expect(output).toContain('pages/home.yaml')

    const missing = reportBody(validated.stderr).filter((line) => !output.includes(line))
    expect(
      missing,
      `\`sovrium ${command}\` printed a different report than \`sovrium validate\` — these ` +
        `validate lines are absent:\n${output}`
    ).toEqual([])
  } finally {
    await project.cleanup()
  }
}

/** How many tables the ceiling fixture breaks, one mistake each. */
const BROKEN_TABLE_COUNT = 60

/** The most problems the prose report lists before it summarises the rest. */
const REPORT_CEILING = 50

/**
 * A regional sales config whose sixty contact tables each forget the `name` of
 * their only field — sixty independent mistakes, one per table, in document
 * order.
 */
const sixtyBrokenTablesConfig = (): string =>
  [
    'name: regional-sales',
    'tables:',
    ...Array.from({ length: BROKEN_TABLE_COUNT }, (_, index) =>
      [
        `  - id: ${index + 1}`,
        `    name: region_${index + 1}_contacts`,
        '    fields:',
        '      - id: 1',
        '        type: email',
      ].join('\n')
    ),
  ].join('\n') + '\n'

/** The distinct `tables[N]` indices a prose report locates a problem at. */
const reportedTableIndices = (report: string): readonly number[] =>
  [
    ...new Set(
      [...report.matchAll(/(?:\btables|\["tables"\])\[(\d+)\]/g)].map((match) => Number(match[1]))
    ),
  ].sort((left, right) => left - right)

// ─── A mistyped record key named with its pattern (CLI-VALIDATE-059) ──────────

/**
 * A bilingual home page with two mistyped record keys and nothing else wrong:
 * `FR` under the hero's `i18n` (a language code is lowercase) and `2xl` under
 * its `props` (a prop key starts with a letter). `typos: false` spells them
 * `fr` and `size`, the control proving those two are the only mistakes.
 */
const bilingualHomeConfig = (typos: boolean): string => `name: maison-verlaine
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
      direction: ltr
    - code: fr
      locale: fr-FR
      label: Français
      direction: ltr
pages:
  - name: home
    path: /
    components:
      - type: text
        content: Handmade furniture from Lyon
        props:
          ${typos ? '2xl' : 'size'}: large
          className: text-3xl font-semibold
        i18n:
          ${typos ? 'FR' : 'fr'}:
            content: Mobilier artisanal lyonnais
`

/** The pattern a component `i18n` key must match, as the report prints it. */
const I18N_KEY_PATTERN = '^[a-z]{2}(-[A-Z]{2})?$'

/**
 * Validate a config whose ONLY mistake is one mistyped record key, and the
 * same config with the key spelled right.
 *
 * The broken one is refused under a count of one, the message quotes the key
 * and states the rule it breaks, it is located at the key's own path, and it
 * is never an unknown property with nothing accepted. The fixed one validates,
 * which is what makes the finding real rather than a side effect of the file.
 */
const expectRecordKeyRefusedWithItsRule = async (options: {
  readonly broken: string
  readonly fixed: string
  readonly key: string
  readonly rule: string
  readonly at: string
  readonly appName: string
}): Promise<void> => {
  const brokenPath = await createTempConfigFile(options.broken, 'yaml')
  try {
    const prose = await captureCliCommand('validate', [brokenPath])
    expect(prose.exitCode).toBe(1)
    expect(prose.stderr).toMatch(/\b1 problem\b/)
    expect(prose.stderr).toContain(`Key '${options.key}' is not accepted`)
    expect(prose.stderr).toContain(options.rule)
    expectLocated(prose.stderr, options.at, 'the refused key lost its path')
    expect(prose.stderr).not.toMatch(/Accepted here:\s*$/m)
  } finally {
    await cleanupTempConfigFile(brokenPath)
  }
  const fixedPath = await createTempConfigFile(options.fixed, 'yaml')
  try {
    const { exitCode, stdout } = await captureCliCommand('validate', [fixedPath])
    expect(exitCode).toBe(0)
    expect(stdout).toContain(`Valid configuration: ${options.appName}`)
  } finally {
    await cleanupTempConfigFile(fixedPath)
  }
}

/** A bilingual bakery whose translations catalogue carries one key. */
const bakeryTranslations = (languageKey: string, translationKey: string) => `name: boulangerie-lune
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English, direction: ltr }
    - { code: fr, locale: fr-FR, label: Français, direction: ltr }
  translations:
    en: { '${translationKey}': 'Fresh bread every morning' }
    ${languageKey}: { 'hero.title': 'Du pain frais chaque matin' }
pages:
  - name: home
    path: /
    components:
      - { type: text, element: h1, content: '$t:hero.title' }
`

/** A shop page whose head carries a font preconnect hint and per-language titles. */
const shopPageMeta = (i18nKey: string, attributeName: string) => `name: atelier-verre
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English, direction: ltr }
    - { code: fr, locale: fr-FR, label: Français, direction: ltr }
pages:
  - name: shop
    path: /shop
    meta:
      lang: en-US
      title: Glassware shop
      description: Hand-blown glassware from the workshop
      i18n:
        ${i18nKey}: { title: Boutique de verrerie }
      customElements:
        - type: link
          attrs: { rel: preconnect, ${attributeName}: https://fonts.example.com }
    components:
      - { type: text, element: h1, content: Glassware }
`

/** A product page that turns on a client-side feature flag. */
const productFeatures = (featureName: string) => `name: atelier-verre
pages:
  - name: product
    path: /product
    scripts:
      features:
        ${featureName}: true
    components:
      - { type: text, element: h1, content: Carafe }
`

/** A landing page whose hero restyles itself on tablets and reuses a banner block. */
const landingOverrides = (propKey: string, varKey: string) => `name: atelier-verre
components:
  - name: promo-banner
    type: text
    content: '$headline'
pages:
  - name: landing
    path: /
    components:
      - type: text
        element: h1
        content: Spring collection
        responsive:
          md:
            props: { ${propKey}: 'text-4xl' }
      - $ref: promo-banner
        vars:
          ${varKey}: Free delivery this week
`

/** A design whose type scale names its body face. */
const designFamilies = (familyKey: string) => `name: atelier-verre
design:
  typeScale:
    families:
      ${familyKey}: { family: Inter }
pages:
  - name: home
    path: /
    components:
      - { type: text, element: h1, content: Glassware }
`

test.describe('US-CLI-CONFIG-VALIDATION-REPORT: Every Configuration Mistake Reported in One Run', () => {
  test.describe('Report Every Mistake in One Run', () => {
    test(
      'CLI-VALIDATE-052: should report three independent mistakes in three sections in one run',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a CRM config with one mistake in each of three sections — a
        //        wrong strategy type under `auth`, a field without its required
        //        `name` under `tables`, and a misspelled component property under
        //        `pages`
        const broken = await writeCrmProject(ALL_THREE_MISTAKES, 'single')
        try {
          // WHEN: `sovrium validate` runs once, then once more with `--json`
          const prose = await captureCliCommand('validate', [broken.appPath])
          const json = await captureCliCommand('validate', [broken.appPath, '--json'])

          // THEN: the prose report names all three, each located and with the
          //       help it earns on its own, under a count of the problems
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toContain('Validation failed')
          expectEveryCrmMistakeReported(prose.stderr)
          expect(prose.stderr).toContain('3 problems')

          // AND: the machine-readable channel carries exactly those three
          //      findings — no union branch the decoder tried and abandoned
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          const paths = (report.findings ?? []).map((finding) => String(finding.path))
          expect(paths, `findings were ${JSON.stringify(report.findings)}`).toHaveLength(3)
          expect(paths.some((path) => path.startsWith('auth.strategies[0]'))).toBe(true)
          expect(paths.some((path) => path.startsWith('tables[0].fields[0]'))).toBe(true)
          expect(paths.some((path) => path.startsWith('pages[0].components[0]'))).toBe(true)
          expect(json.exitCode).toBe(1)
        } finally {
          await broken.cleanup()
        }

        // AND: the same config with the three corrected validates — so the three
        //      are the only mistakes it holds, and each finding above is real
        const fixed = await writeCrmProject(NO_MISTAKES, 'single')
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [fixed.appPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid configuration: acme-crm')
        } finally {
          await fixed.cleanup()
        }
      }
    )

    test(
      'CLI-VALIDATE-053: should attribute a mistake inside a $ref partial to that file by its path',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a split CRM project whose only mistake is the misspelled
        //        property, inside `pages/home.yaml`
        const project = await writeCrmProject({ ...NO_MISTAKES, propertyTypo: true }, 'split')
        try {
          // WHEN: `sovrium validate` runs against the root `app.yaml`
          const { exitCode, stderr } = await captureCliCommand('validate', [project.appPath])

          // THEN: the problem is listed under a heading naming the partial by its path
          //       from the root config's directory — not its bare file name, which two
          //       partials in two folders can share — with its wording and suggestion.
          //       No line number is printed, so none is required.
          expect(exitCode).toBe(1)
          const lines = nonEmptyLines(stderr).map((line) => line.trim())
          const heading = lines.indexOf('pages/home.yaml')
          expect(
            heading,
            `no heading line names pages/home.yaml:\n${stderr}`
          ).toBeGreaterThanOrEqual(0)
          const message = lines.findIndex((line) =>
            line.startsWith("Unknown property 'elemnt' on component type 'text'")
          )
          expect(message, `the problem is not listed under its file:\n${stderr}`).toBeGreaterThan(
            heading
          )
          expect(stderr).toContain("Did you mean 'element'?")
          expectLocated(stderr, 'pages[0].components[0]', 'the problem lost its path')
        } finally {
          await project.cleanup()
        }
      }
    )

    test(
      'CLI-VALIDATE-054: should report a mistake in a $ref partial and mistakes in the root together, grouped by file',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the split CRM project with all three mistakes — two in
        //        `app.yaml`, one in `pages/home.yaml`
        const project = await writeCrmProject(ALL_THREE_MISTAKES, 'split')
        try {
          // WHEN: `sovrium validate` runs once against the root
          const { exitCode, stderr } = await captureCliCommand('validate', [project.appPath])

          // THEN: all three are reported, under one heading per file, the root
          //       first; within a file, in the order the keys appear in it
          expect(exitCode).toBe(1)
          expectEveryCrmMistakeReported(stderr)
          expect(stderr).toContain('3 problems')

          const lines = nonEmptyLines(stderr).map((line) => line.trim())
          const rootHeading = lines.indexOf('app.yaml')
          const partialHeading = lines.indexOf('pages/home.yaml')
          const strategy = lines.findIndex((line) => line.startsWith('Expected Auth Strategy'))
          const missingName = lines.findIndex((line) => line.startsWith('Missing key'))
          const typo = lines.findIndex((line) => line.startsWith("Unknown property 'elemnt'"))

          expect(rootHeading, `no heading line names app.yaml:\n${stderr}`).toBeGreaterThanOrEqual(
            0
          )
          expect(
            partialHeading,
            `the partial's heading is missing or precedes the root's:\n${stderr}`
          ).toBeGreaterThan(rootHeading)
          expect(strategy, `the auth problem is not under app.yaml:\n${stderr}`).toBeGreaterThan(
            rootHeading
          )
          expect(
            missingName,
            `the tables problem is not after the auth one:\n${stderr}`
          ).toBeGreaterThan(strategy)
          expect(missingName, `the tables problem is not under app.yaml:\n${stderr}`).toBeLessThan(
            partialHeading
          )
          expect(
            typo,
            `the partial's problem is not under its heading:\n${stderr}`
          ).toBeGreaterThan(partialHeading)
        } finally {
          await project.cleanup()
        }

        // AND: the same split project corrected validates — the `$ref` resolves
        //      and the three are the only mistakes
        const fixed = await writeCrmProject(NO_MISTAKES, 'split')
        try {
          const { exitCode } = await captureCliCommand('validate', [fixed.appPath])
          expect(exitCode).toBe(0)
        } finally {
          await fixed.cleanup()
        }
      }
    )

    test(
      'CLI-VALIDATE-055: should report a single mistake exactly once, without noise from the union branches it ruled out',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a site whose only mistake is `element: h7` on a `text`
        //        component — a value outside a closed list
        const headingConfig = [
          'name: acme-site',
          'pages:',
          '  - name: home',
          '    path: /',
          '    components:',
          '      - type: text',
          '        element: h7',
          '        content: Welcome',
          '',
        ].join('\n')
        const configPath = await createTempConfigFile(headingConfig, 'yaml')
        try {
          // WHEN: `sovrium validate` runs, in prose and in JSON
          const prose = await captureCliCommand('validate', [configPath])
          const json = await captureCliCommand('validate', [configPath, '--json'])

          // THEN: one problem — the rejected value with the values it may take — and nothing about
          //       its sibling keys. A component branch the decoder tried and ruled out leaves no
          //       `Unexpected key with value "text"` line behind.
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toContain('"h7"')
          expect(prose.stderr).toContain('"h6"')
          expect(
            prose.stderr,
            `a sibling key was blamed for the bad value:\n${prose.stderr}`
          ).not.toContain('Unexpected key')
          expect(prose.stderr).toMatch(/\b1 problem\b/)
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          expect(report.findings, JSON.stringify(report.findings)).toHaveLength(1)
        } finally {
          await cleanupTempConfigFile(configPath)
        }

        // AND: a single missing required field is reported once — not twice,
        //      and not again as an unrecognised field type
        const missingName = await writeCrmProject(
          { ...NO_MISTAKES, missingFieldName: true },
          'single'
        )
        try {
          const prose = await captureCliCommand('validate', [missingName.appPath])
          const json = await captureCliCommand('validate', [missingName.appPath, '--json'])
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr.split('Missing key').length - 1, prose.stderr).toBe(1)
          expect(prose.stderr).not.toContain('unknown field type')
          expect(prose.stderr).toMatch(/\b1 problem\b/)
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          expect(report.findings, JSON.stringify(report.findings)).toHaveLength(1)
        } finally {
          await missingName.cleanup()
        }
      }
    )

    test(
      'CLI-VALIDATE-056: should list the first 50 problems and summarise the rest',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: sixty tables, each with a field missing its `name`
        const configPath = await createTempConfigFile(sixtyBrokenTablesConfig(), 'yaml')
        try {
          // WHEN: `sovrium validate` runs, in prose and in JSON
          const prose = await captureCliCommand('validate', [configPath])
          const json = await captureCliCommand('validate', [configPath, '--json'])

          // THEN: the prose report lists the first fifty in document order, then
          //       one line counting the ten it did not print
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toContain(`${BROKEN_TABLE_COUNT} problems`)
          expect(reportedTableIndices(prose.stderr)).toEqual(
            Array.from({ length: REPORT_CEILING }, (_, index) => index)
          )
          expect(prose.stderr).toMatch(
            new RegExp(`and ${BROKEN_TABLE_COUNT - REPORT_CEILING} more problems`)
          )

          // AND: the JSON channel is for programs, and carries every finding
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          expect(report.findings ?? []).toHaveLength(BROKEN_TABLE_COUNT)
          expect(json.exitCode).toBe(1)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-057: should make sovrium start refuse with the same report and boot nothing',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the split CRM project with all three mistakes
        // WHEN: `sovrium start` is run on it, and `sovrium validate` too
        // THEN: start exits non-zero without booting, says nothing was started,
        //       and prints every line of the report validate prints — the three
        //       problems, their help, and the `pages/home.yaml` heading
        await expectCommandToPrintTheValidateReport('start', 'started')
      }
    )

    test(
      'CLI-VALIDATE-058: should make sovrium build refuse with the same report and build nothing',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the split CRM project with all three mistakes
        // WHEN: `sovrium build` is run on it, and `sovrium validate` too
        // THEN: build exits non-zero, says nothing was built, and prints every
        //       line of the report validate prints
        await expectCommandToPrintTheValidateReport('build', 'built')
      }
    )
  })

  test.describe('Name a Mistyped Record Key With Its Pattern', () => {
    test(
      'CLI-VALIDATE-059: should report a mistyped i18n language key and a mistyped prop key in one run, each named with the pattern it must match',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a bilingual home page whose hero spells its French entry `FR`
        //        and one of its props `2xl` — the only two mistakes in the file
        const configPath = await createTempConfigFile(bilingualHomeConfig(true), 'yaml')
        try {
          // WHEN: `sovrium validate` runs once, then once more with `--json`
          const prose = await captureCliCommand('validate', [configPath])
          const json = await captureCliCommand('validate', [configPath, '--json'])

          // THEN: both are reported in the same run, under a count of two
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toMatch(/\b2 problems\b/)

          // AND: each message names the offending key itself, quoted — not only
          //      the path — so the author reads WHICH spelling was refused
          expect(prose.stderr).toContain("'FR'")
          expect(prose.stderr).toContain("'2xl'")

          // AND: each names the spelling it must match: the language-code
          //      pattern with the languages this app declares, and the prop-key
          //      shapes
          expect(prose.stderr).toContain(I18N_KEY_PATTERN)
          expect(prose.stderr).toMatch(/en, fr/)
          expect(prose.stderr).toContain('data-/aria-')

          // AND: each is located on the component, in either path spelling
          expectLocated(prose.stderr, 'pages[0].components[0].i18n', 'the i18n key lost its path')
          expectLocated(prose.stderr, 'pages[0].components[0].props', 'the prop key lost its path')

          // AND: never as an unexplained unknown property with nothing accepted
          expect(prose.stderr).not.toMatch(/Accepted here:\s*$/m)

          // AND: the machine-readable channel carries exactly those two findings
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          const findings = report.findings ?? []
          expect(findings, JSON.stringify(findings)).toHaveLength(2)
          const messages = findings.map((finding) => String(finding.message))
          expect(messages.some((message) => message.includes("'FR'"))).toBe(true)
          expect(messages.some((message) => message.includes("'2xl'"))).toBe(true)
          expect(json.exitCode).toBe(1)
        } finally {
          await cleanupTempConfigFile(configPath)
        }

        // AND: the same file with `fr` and `size` validates — so the two keys are
        //      the only mistakes, and each finding above is real
        const fixedPath = await createTempConfigFile(bilingualHomeConfig(false), 'yaml')
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [fixedPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid configuration: maison-verlaine')
        } finally {
          await cleanupTempConfigFile(fixedPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-061: reports a mistyped translations language code and a mistyped translation key, each with the rule it breaks',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a bilingual bakery whose catalogue spells its French entry `FR`
        // WHEN: `sovrium validate` runs
        // THEN: the language code is refused by name, with the two-letter rule
        await expectRecordKeyRefusedWithItsRule({
          broken: bakeryTranslations('FR', 'hero.title'),
          fixed: bakeryTranslations('fr', 'hero.title'),
          key: 'FR',
          rule: 'Language code must be 2 lowercase letters',
          at: 'languages.translations',
          appName: 'boulangerie-lune',
        })
        // AND: a translation key with a space is refused the same way
        await expectRecordKeyRefusedWithItsRule({
          broken: bakeryTranslations('fr', 'Hero Title'),
          fixed: bakeryTranslations('fr', 'hero.title'),
          key: 'Hero Title',
          rule: 'Translation key must contain only alphanumeric characters',
          at: 'languages.translations.en',
          appName: 'boulangerie-lune',
        })
      }
    )

    test(
      'CLI-VALIDATE-062: reports a mistyped page-meta language and a mistyped head attribute, each with the rule it breaks',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a shop page whose French title is filed under `FR`
        // WHEN: `sovrium validate` runs
        // THEN: the language is refused by name, with the language-code rule
        await expectRecordKeyRefusedWithItsRule({
          broken: shopPageMeta('FR', 'href'),
          fixed: shopPageMeta('fr', 'href'),
          key: 'FR',
          rule: 'Language code must be ISO 639-1 format',
          at: 'pages[0].meta.i18n',
          appName: 'atelier-verre',
        })
        // AND: a head attribute starting with a digit is refused the same way
        await expectRecordKeyRefusedWithItsRule({
          broken: shopPageMeta('fr', '2href'),
          fixed: shopPageMeta('fr', 'href'),
          key: '2href',
          rule: 'Attribute name must start with a letter',
          at: 'pages[0].meta.customElements[0].attrs',
          appName: 'atelier-verre',
        })
      }
    )

    test(
      'CLI-VALIDATE-063: reports a mistyped page feature flag with the rule it breaks',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a product page turning on a feature named `live-chat`
        // WHEN: `sovrium validate` runs
        // THEN: the flag is refused by name, with the camelCase rule
        await expectRecordKeyRefusedWithItsRule({
          broken: productFeatures('live-chat'),
          fixed: productFeatures('liveChat'),
          key: 'live-chat',
          rule: 'Feature name must be camelCase starting with a letter',
          at: 'pages[0].scripts.features',
          appName: 'atelier-verre',
        })
      }
    )

    test(
      'CLI-VALIDATE-064: reports a mistyped breakpoint prop and a mistyped component variable, each with the rule it breaks',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a hero whose tablet override names a prop `class-name`
        // WHEN: `sovrium validate` runs
        // THEN: the prop is refused by name, with the camelCase rule
        await expectRecordKeyRefusedWithItsRule({
          broken: landingOverrides('class-name', 'headline'),
          fixed: landingOverrides('className', 'headline'),
          key: 'class-name',
          rule: 'Property key must be camelCase starting with a letter',
          at: 'pages[0].components[0].responsive.md.props',
          appName: 'atelier-verre',
        })
        // AND: a block variable written `head line` is refused the same way
        await expectRecordKeyRefusedWithItsRule({
          broken: landingOverrides('className', 'head line'),
          fixed: landingOverrides('className', 'headline'),
          key: 'head line',
          rule: 'Component variable key must start with a letter',
          at: 'pages[0].components[1].vars',
          appName: 'atelier-verre',
        })
      }
    )

    test(
      'CLI-VALIDATE-065: reports a mistyped type-scale family with the rule it breaks',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a design whose body face is filed under `body-text`
        // WHEN: `sovrium validate` runs
        // THEN: the family is refused by name, with the alphabetic-key rule
        await expectRecordKeyRefusedWithItsRule({
          broken: designFamilies('body-text'),
          fixed: designFamilies('body'),
          key: 'body-text',
          rule: 'Font category key must contain only alphabetic characters',
          at: 'design.typeScale.families',
          appName: 'atelier-verre',
        })
      }
    )
  })

  test(
    'CLI-CONFIG-VALIDATION-REGRESSION-11: every mistake of a config is reported in one run, grouped by file, by validate, start and build',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // The steps boot `start` and run `build` on a refused config.
      test.setTimeout(360_000)

      await test.step('CLI-VALIDATE-052: three independent mistakes in three sections are reported in one run', async () => {
        const broken = await writeCrmProject(ALL_THREE_MISTAKES, 'single')
        try {
          const prose = await captureCliCommand('validate', [broken.appPath])
          expect(prose.exitCode).toBe(1)
          expectEveryCrmMistakeReported(prose.stderr)
          expect(prose.stderr).toContain('3 problems')
          const json = await captureCliCommand('validate', [broken.appPath, '--json'])
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          expect(report.findings ?? []).toHaveLength(3)
        } finally {
          await broken.cleanup()
        }
      })

      await test.step('CLI-VALIDATE-053: a mistake in a $ref partial is listed under its path from the root', async () => {
        const project = await writeCrmProject({ ...NO_MISTAKES, propertyTypo: true }, 'split')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [project.appPath])
          expect(exitCode).toBe(1)
          const lines = nonEmptyLines(stderr).map((line) => line.trim())
          const heading = lines.indexOf('pages/home.yaml')
          expect(heading, stderr).toBeGreaterThanOrEqual(0)
          expect(
            lines.findIndex((line) => line.startsWith("Unknown property 'elemnt'")),
            stderr
          ).toBeGreaterThan(heading)
        } finally {
          await project.cleanup()
        }
      })

      await test.step('CLI-VALIDATE-054: mistakes in the root and in a partial are reported together, root first', async () => {
        const project = await writeCrmProject(ALL_THREE_MISTAKES, 'split')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [project.appPath])
          expect(exitCode).toBe(1)
          expectEveryCrmMistakeReported(stderr)
          const lines = nonEmptyLines(stderr).map((line) => line.trim())
          const rootHeading = lines.indexOf('app.yaml')
          const partialHeading = lines.indexOf('pages/home.yaml')
          expect(rootHeading, stderr).toBeGreaterThanOrEqual(0)
          expect(partialHeading, stderr).toBeGreaterThan(rootHeading)
          expect(
            lines.findIndex((line) => line.startsWith('Missing key')),
            stderr
          ).toBeLessThan(partialHeading)
        } finally {
          await project.cleanup()
        }
      })

      await test.step('CLI-VALIDATE-055: a single bad value is reported once, without sibling-key noise', async () => {
        const configPath = await createTempConfigFile(
          [
            'name: acme-site',
            'pages:',
            '  - name: home',
            '    path: /',
            '    components:',
            '      - type: text',
            '        element: h7',
            '        content: Welcome',
            '',
          ].join('\n'),
          'yaml'
        )
        try {
          const prose = await captureCliCommand('validate', [configPath])
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toContain('"h7"')
          expect(prose.stderr).not.toContain('Unexpected key')
          expect(prose.stderr).toMatch(/\b1 problem\b/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-056: the prose report lists 50 problems and counts the rest', async () => {
        const configPath = await createTempConfigFile(sixtyBrokenTablesConfig(), 'yaml')
        try {
          const prose = await captureCliCommand('validate', [configPath])
          expect(prose.exitCode).toBe(1)
          expect(reportedTableIndices(prose.stderr)).toEqual(
            Array.from({ length: REPORT_CEILING }, (_, index) => index)
          )
          expect(prose.stderr).toMatch(
            new RegExp(`and ${BROKEN_TABLE_COUNT - REPORT_CEILING} more problems`)
          )
          const json = await captureCliCommand('validate', [configPath, '--json'])
          const report = expectJsonReport(json, 'stdout is not a JSON document')
          expect(report.findings ?? []).toHaveLength(BROKEN_TABLE_COUNT)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-057: sovrium start refuses with the validate report and boots nothing', async () => {
        await expectCommandToPrintTheValidateReport('start', 'started')
      })

      await test.step('CLI-VALIDATE-058: sovrium build refuses with the validate report and builds nothing', async () => {
        await expectCommandToPrintTheValidateReport('build', 'built')
      })

      await test.step('CLI-VALIDATE-059: a mistyped i18n key and a mistyped prop key are reported in one run with their patterns', async () => {
        const configPath = await createTempConfigFile(bilingualHomeConfig(true), 'yaml')
        try {
          const prose = await captureCliCommand('validate', [configPath])
          expect(prose.exitCode).toBe(1)
          expect(prose.stderr).toMatch(/\b2 problems\b/)
          expect(prose.stderr).toContain("'FR'")
          expect(prose.stderr).toContain("'2xl'")
          expect(prose.stderr).toContain(I18N_KEY_PATTERN)
          expect(prose.stderr).toMatch(/en, fr/)
          expect(prose.stderr).toContain('data-/aria-')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-061: a mistyped translations language code is refused with its rule', async () => {
        await expectRecordKeyRefusedWithItsRule({
          broken: bakeryTranslations('FR', 'hero.title'),
          fixed: bakeryTranslations('fr', 'hero.title'),
          key: 'FR',
          rule: 'Language code must be 2 lowercase letters',
          at: 'languages.translations',
          appName: 'boulangerie-lune',
        })
      })

      await test.step('CLI-VALIDATE-062: a mistyped head attribute is refused with its rule', async () => {
        await expectRecordKeyRefusedWithItsRule({
          broken: shopPageMeta('fr', '2href'),
          fixed: shopPageMeta('fr', 'href'),
          key: '2href',
          rule: 'Attribute name must start with a letter',
          at: 'pages[0].meta.customElements[0].attrs',
          appName: 'atelier-verre',
        })
      })

      await test.step('CLI-VALIDATE-063: a mistyped feature flag is refused with its rule', async () => {
        await expectRecordKeyRefusedWithItsRule({
          broken: productFeatures('live-chat'),
          fixed: productFeatures('liveChat'),
          key: 'live-chat',
          rule: 'Feature name must be camelCase starting with a letter',
          at: 'pages[0].scripts.features',
          appName: 'atelier-verre',
        })
      })

      await test.step('CLI-VALIDATE-064: a mistyped component variable is refused with its rule', async () => {
        await expectRecordKeyRefusedWithItsRule({
          broken: landingOverrides('className', 'head line'),
          fixed: landingOverrides('className', 'headline'),
          key: 'head line',
          rule: 'Component variable key must start with a letter',
          at: 'pages[0].components[1].vars',
          appName: 'atelier-verre',
        })
      })

      await test.step('CLI-VALIDATE-065: a mistyped type-scale family is refused with its rule', async () => {
        await expectRecordKeyRefusedWithItsRule({
          broken: designFamilies('body-text'),
          fixed: designFamilies('body'),
          key: 'body-text',
          rule: 'Font category key must contain only alphabetic characters',
          at: 'design.typeScale.families',
          appName: 'atelier-verre',
        })
      })
    }
  )
})
