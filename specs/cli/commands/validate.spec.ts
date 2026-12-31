/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium validate` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/validate.md
 *
 * These tests cover the *invocation contract* of `sovrium validate`:
 * positional arg parsing, exit-code mapping, format-detection errors. CI
 * integration scripts rely on `exit 1` vs `exit 0` specifically, which is why
 * we assert exact codes (not just "non-zero").
 *
 * Behavioral coverage of which schema rules `validate` enforces, and how
 * multi-error reports are structured, lives in
 * specs/cli/config-validation.spec.ts under US-CLI-CONFIG-VALIDATION.
 */

const VALID_YAML = `name: validate-cmd-test
`

const VALID_JSON = JSON.stringify({ name: 'validate-cmd-test' })

const INVALID_YAML = `version: "1.0.0"\n# missing required name field\n`

/**
 * The three filenames auto-discovery probes, in the order it probes them.
 */
const CANDIDATE_FILENAMES = ['app.yaml', 'app.yml', 'app.ts'] as const

/**
 * Filenames auto-discovery must NEVER probe.
 *
 * `app.json` is the Heroku/Scalingo/Render deploy-manifest name — see
 * CLI-COMMANDS-START-011, which owns the behavioural half of this exclusion.
 * Here the concern is narrower and message-level: the refusal must not advertise
 * a filename the loader refuses to look at. Shrinking `CANDIDATE_FILENAMES`
 * cannot express that on its own, since the assertion below is a `toContain`
 * per entry and a shorter list only checks less.
 */
const NON_CANDIDATE_FILENAMES = ['app.json'] as const

/**
 * A throwaway working directory seeded with the given files.
 *
 * Every no-argument `validate` assertion below has to own its working directory.
 * Once `validate` auto-discovers a config, "no argument" stops being a complete
 * precondition — the outcome depends on what sits in the cwd. Inheriting the
 * harness cwd would make the refusal specs pass only because the repo root
 * happens to hold no `app.yaml`, which is a coincidence, not a contract.
 */
const makeWorkDir = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-cwd-'))
  await Promise.all(
    Object.entries(files).map(([name, body]) => writeFile(join(dir, name), body, 'utf-8'))
  )
  return dir
}

/** Validate `config` (JSON) from a temporary file, which is removed afterwards. */
const validateConfig = async (
  config: string
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(config, 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * The six controls of the studio page that move the reader on once their
 * action answers, by the name a refusal gives each.
 */
const STUDIO_CONTROLS = [
  'button',
  'row action',
  'menu item',
  'endpoint form',
  'file upload',
  'form',
] as const

type StudioControl = (typeof STUDIO_CONTROLS)[number]

/** The partner's thank-you page — another site. */
const PARTNER_ADDRESS = 'https://partner-ceramics.example/thanks'

/**
 * A pottery studio's bookings page: one of each control that answers an action
 * — a button, a table row action, a menu item, an endpoint form, a file upload
 * and an edit form — each moving the reader on once answered.
 *
 * `offSite` names the one control sent to a partner's site; every other one
 * moves to a path on this site. CLI-COMMANDS-VALIDATE-010 runs it once per control and
 * once with none, so each refusal is attributed to one control and nothing
 * else.
 */
const studioBookingsConfig = (offSite?: StudioControl): string => {
  const to = (control: StudioControl): string =>
    control === offSite ? PARTNER_ADDRESS : '/bookings/receipt'
  return JSON.stringify({
    name: 'pottery-studio',
    tables: [
      {
        id: 1,
        name: 'bookings',
        fields: [
          { id: 1, name: 'guest', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    buckets: [{ name: 'glaze-photos', permissions: { upload: 'all' } }],
    automations: [
      {
        name: 'confirm-booking',
        trigger: { type: 'manual' },
        actions: [
          { name: 'stamp', type: 'date', operator: 'now', props: { pattern: 'yyyy-MM-dd' } },
        ],
      },
    ],
    pages: [
      {
        name: 'bookings',
        path: '/bookings/:id',
        meta: { lang: 'en-GB', title: 'Bookings', description: 'Wheel-throwing class bookings' },
        components: [
          {
            type: 'button',
            content: 'Confirm the booking',
            action: {
              type: 'automation',
              name: 'confirm-booking',
              onSuccess: { navigate: to('button') },
            },
          },
          {
            type: 'table',
            dataSource: { table: 'bookings' },
            columns: [
              { field: 'guest', label: 'Guest' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Mark paid',
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'bookings',
                      data: { status: 'paid' },
                      onSuccess: { navigate: to('row action') },
                    },
                  },
                ],
              },
            ],
          },
          {
            type: 'dropdown-menu',
            triggerLabel: 'More',
            menuItems: [
              {
                label: 'Send the reminder',
                action: {
                  type: 'automation',
                  name: 'confirm-booking',
                  onSuccess: { navigate: to('menu item') },
                },
              },
            ],
          },
          {
            type: 'form',
            endpoint: {
              url: '/api/buckets/glaze-photos/files',
              method: 'POST',
              submitLabel: 'Request a slot',
              onSuccess: {
                type: 'toast',
                message: 'Slot requested',
                navigate: to('endpoint form'),
              },
            },
            fields: [{ field: 'guest', control: 'text', label: 'Your name' }],
          },
          {
            type: 'file-upload',
            uploadAction: '/api/buckets/glaze-photos/files',
            props: { label: 'Add a glaze photo' },
            onSuccess: { type: 'toast', message: 'Photo added', navigate: to('file upload') },
          },
          {
            type: 'form',
            action: {
              type: 'crud',
              operation: 'update',
              table: 'bookings',
              onSuccess: { toast: { message: 'Booking saved' }, navigate: to('form') },
            },
            dataSource: { table: 'bookings', mode: 'single', param: 'id' },
          },
        ],
      },
    ],
  })
}

/**
 * An off-site `onSuccess.navigate` is refused on each control of the studio
 * page in turn, the refusal naming the page, the control and the address and
 * saying what to write — and the page moving every control to a path on this
 * site validates.
 */
const expectOffSiteNavigateRefused = async (): Promise<void> => {
  for (const control of STUDIO_CONTROLS) {
    const { exitCode, stderr } = await validateConfig(studioBookingsConfig(control))
    expect(exitCode, `${control}: ${stderr}`).toBe(1)
    const refusal = stderr.split('\n').find((line) => line.includes(`"${PARTNER_ADDRESS}"`))
    expect(refusal, `${control}: ${stderr}`).toBeDefined()
    expect(refusal).toContain(
      `page "bookings": a${/^[aeiou]/.test(control) ? 'n' : ''} ${control}'s onSuccess`
    )
    expect(refusal).toContain('another site')
    expect(refusal).toContain('a path on this site')
    expect(refusal).toContain('use a link')
  }
  // Every control moving to a path on this site validates: the rule must not over-reject.
  const onSite = await validateConfig(studioBookingsConfig())
  expect(onSite.exitCode, onSite.stderr).toBe(0)
}

/**
 * A one-page site whose page nests `depth` containers, one inside the next,
 * each also holding a heading of text beside the container it wraps — so every
 * level is a real branch rather than a bare wrapper. The innermost container
 * declares `element: 'p'`, a value a container refuses.
 */
const nestedRefusalConfig = (depth: number): string => {
  const innermost: Record<string, unknown> = {
    type: 'container',
    element: 'p',
    children: [{ type: 'text', content: 'Opening hours: Tuesday to Saturday, 10:00-18:00' }],
  }
  const chain = Array.from({ length: depth - 1 }, (_unused, index) => depth - 1 - index).reduce<
    Record<string, unknown>
  >(
    (inner, level) => ({
      type: 'container',
      children: [{ type: 'text', content: `Section ${level} of the studio guide` }, inner],
    }),
    innermost
  )
  return JSON.stringify({
    name: 'studio-guide',
    pages: [{ name: 'guide', path: '/guide', components: [chain] }],
  })
}

/** The refusal of a container's `element`, as `validate` prints it. */
const ELEMENT_REFUSAL =
  'Expected "div" | "section" | "main" | "aside" | "nav" | "header" | "footer" | "article" | "ul" | "ol" | "li", got "p"'

/** The path line naming the innermost container of a `depth`-deep chain. */
const nestedElementPath = (depth: number): string =>
  `at ["pages"][0]["components"][0]${'["children"][1]'.repeat(depth - 1)}["element"]`

/** How long a refusal may take, however deep the refused value sits. */
const NESTED_REFUSAL_BUDGET_MS = 20_000

/**
 * Validate the 14-deep chain and assert it is refused promptly, with the same
 * message a shallow refusal prints. The run is killed at 25 s, so a hang fails on
 * the elapsed-time assertion, not on the harness.
 */
const expectDeepRefusalPromptAndNamed = async (): Promise<void> => {
  // The control: one level deep, refused at once, with the message the deep run must repeat
  const shallow = await validateConfig(nestedRefusalConfig(1))
  expect(shallow.exitCode, shallow.stderr).toBe(1)
  expect(shallow.stderr).toContain(ELEMENT_REFUSAL)
  expect(shallow.stderr).toContain(nestedElementPath(1))

  const configPath = await createTempConfigFile(nestedRefusalConfig(14), 'json')
  try {
    const started = Date.now()
    const { stderr, exitCode } = await captureCliCommand('validate', [configPath], {
      timeout: 25_000,
    })
    const elapsed = Date.now() - started
    expect(
      elapsed,
      `validate took ${Math.round(elapsed / 1000)}s on a 14-deep chain: ${stderr.slice(-400)}`
    ).toBeLessThan(NESTED_REFUSAL_BUDGET_MS)
    expect(exitCode, stderr).toBe(1)
    expect(stderr).toContain(ELEMENT_REFUSAL)
    expect(stderr).toContain(nestedElementPath(14))
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * A quote desk whose two agents each list one skill, by a path relative to the
 * config file — the anchor the boot resolves skills against.
 */
const QUOTE_DESK_YAML = `name: quote-desk
auth:
  strategies:
    - type: emailAndPassword
agents:
  - name: quote-agent
    role: member
    systemPrompt: You prepare and review quotes for Atelier Lumen.
    skills:
      - skills/quote-review
  - name: support-agent
    role: member
    systemPrompt: You answer customer questions.
    skills:
      - skills/refund-policy
`

const QUOTE_REVIEW_SKILL = `---
name: quote-review
description: How to review a quote before it is sent - margins, discounts and wording.
---

Check the margin is at least 35 percent on every line.
`

/**
 * A project directory holding the quote desk's `app.yaml` and the given skill
 * files, keyed by their path beside it.
 */
const makeQuoteDesk = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-skills-'))
  await writeFile(join(dir, 'app.yaml'), QUOTE_DESK_YAML, 'utf-8')
  for (const [path, body] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), body, 'utf-8')
  }
  return dir
}

/**
 * CLI-COMMANDS-VALIDATE-012's scenario, shared with the regression step: a desk
 * whose two agents list a broken skill each is refused naming both files in the
 * boot's words, and the same desk with sound skills validates.
 */
const expectSkillRefusalNamedAsBoot = async (): Promise<void> => {
  // GIVEN: a quote desk whose quote agent lists a skill directory holding
  //        only a README, and whose support agent lists a skill whose
  //        SKILL.md declares a name but no description — a config the
  //        server refuses to boot
  const broken = await makeQuoteDesk({
    'skills/quote-review/README.md': '# Quote review\n',
    'skills/refund-policy/SKILL.md': '---\nname: refund-policy\n---\n\nRefunds in 14 days.\n',
  })
  // GIVEN: the same desk with both skills well formed, so the refusal
  //        above cannot come from anything but the skills
  const sound = await makeQuoteDesk({
    'skills/quote-review/SKILL.md': QUOTE_REVIEW_SKILL,
    'skills/refund-policy/SKILL.md':
      '---\nname: refund-policy\ndescription: When and how a customer is refunded.\n---\n\nRefunds in 14 days.\n',
  })
  try {
    // WHEN: the validate command runs against the broken desk, from another
    //       directory, so the skills resolve beside the config file
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'validate',
      [join(broken, 'app.yaml')],
      { cwd: tmpdir() }
    )

    // THEN: it exits 1, naming both files in one run, with the agent and
    //       the problem in the words the boot refusal uses
    const output = stdout + stderr
    expect(exitCode, output).toBe(1)
    expect(output).toContain("agent 'quote-agent': skills/quote-review/SKILL.md does not exist")
    expect(output).toContain(
      "agent 'support-agent': skills/refund-policy/SKILL.md has no `description` in its frontmatter"
    )

    // WHEN: it runs against the sound desk
    const passing = await captureCliCommand('validate', [join(sound, 'app.yaml')], {
      cwd: tmpdir(),
    })

    // THEN: it validates
    expect(passing.exitCode, passing.stdout + passing.stderr).toBe(0)
  } finally {
    await rm(broken, { recursive: true, force: true })
    await rm(sound, { recursive: true, force: true })
  }
}

/** A studio site placing one header template, named `templateName`. */
const studioSite = (templateName: string) =>
  JSON.stringify({
    name: 'northwind-studio',
    components: [
      {
        name: templateName,
        type: 'container',
        element: 'header',
        children: [{ type: 'text', element: 'p', content: 'Northwind Studio' }],
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ component: templateName }],
      },
    ],
  })

/**
 * Validate the studio site with its header named `console-header`, then
 * `studio-header`: the first warns about the reserved prefix and still
 * validates, the second says nothing about it.
 */
const expectReservedPrefixWarning = async (): Promise<void> => {
  // GIVEN: a studio site whose header template is named `console-header`,
  //        beside the same site with the template named `studio-header`
  const reserved = await createTempConfigFile(studioSite('console-header'), 'json')
  const ordinary = await createTempConfigFile(studioSite('studio-header'), 'json')
  try {
    // WHEN: the validate command runs against the reserved name
    const flagged = await captureCliCommand('validate', [reserved])

    // THEN: it validates, exit code 0, and warns naming the template and the prefix
    const output = flagged.stdout + flagged.stderr
    expect(flagged.exitCode, output).toBe(0)
    expect(output).toMatch(/console-header[\s\S]*console-[\s\S]*reserved/)

    // AND: the same site with any other name validates with no such warning
    // (the control: the warning is about the prefix)
    const plain = await captureCliCommand('validate', [ordinary])
    expect(plain.exitCode, plain.stdout + plain.stderr).toBe(0)
    expect(plain.stdout + plain.stderr).not.toContain('reserved')
  } finally {
    await cleanupTempConfigFile(reserved)
    await cleanupTempConfigFile(ordinary)
  }
}

/**
 * CLI-COMMANDS-VALIDATE-014 — a page whose `markdown.file` names a file that
 * does not exist is a WARNING: `validate` exits 0 and names the page and the
 * path, so a typo does not ship a blank article in silence. A file that
 * exists, and a `contentDir` whose directory holds nothing yet, print nothing.
 */
const expectMissingMarkdownFileWarning = async (): Promise<void> => {
  // GIVEN: the journal, whose notes page names content/note.md (the file on
  //        disk is content/notes.md), beside a changelog page whose file
  //        exists and a French docs page whose directory is still empty
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-markdown-'))
  try {
    await mkdir(join(dir, 'content', 'docs', 'fr'), { recursive: true })
    await writeFile(join(dir, 'content', 'notes.md'), '# Workshop notes\n', 'utf-8')
    await writeFile(join(dir, 'content', 'changelog.md'), '# Changelog\n', 'utf-8')
    await writeFile(
      join(dir, 'app.yaml'),
      [
        'name: atelier-journal',
        'pages:',
        '  - name: notes',
        '    path: /notes',
        '    components: []',
        '    markdown: { file: content/note.md }',
        '  - name: changelog',
        '    path: /changelog',
        '    components: []',
        '    markdown: { file: content/changelog.md }',
        '  - name: docs-fr',
        '    path: /fr/docs/:slug',
        '    components: []',
        '    contentDir: { directory: content/docs/fr, slugFrom: filename }',
        '',
      ].join('\n'),
      'utf-8'
    )

    // WHEN: the validate command runs against it
    const result = await captureCliCommand('validate', [join(dir, 'app.yaml')])
    const output = `${result.stdout}\n${result.stderr}`

    // THEN: it validates, exit code 0
    expect(result.exitCode, output).toBe(0)

    // AND: one line warns, naming the page and the path it could not find
    const warning = output.split('\n').find((line) => line.includes('content/note.md'))
    expect(warning, `no line names the missing file:\n${output}`).toBeDefined()
    expect(warning).toMatch(/notes/)
    expect(warning).toMatch(/warn|not found|does not exist|missing/i)

    // AND: the existing file and the empty content directory print nothing
    expect(output).not.toContain('content/changelog.md')
    expect(output).not.toContain('content/docs/fr')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * An office-desks app: staff whose home address only admins and members may
 * read, badges only admins and members may read at all, and desks every signed
 * in role reads, copying the occupant's name, address and badge code through
 * lookups. `variant` changes one permission to build the controls.
 *
 * Every table declares a `permissions.fields` entry, so each field it does not
 * name inherits the table's read: without one, the built-in default rules hide
 * every lookup and every plain text column but `name`/`title` from `viewer`,
 * and the lookups would be hidden from it whatever they copy.
 */
const officeDesksConfig = (variant: 'hidden' | 'open-address' | 'hidden-lookup'): string =>
  [
    'name: office-desks',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    'tables:',
    '  - id: 1',
    '    name: staff',
    '    fields:',
    '      - { id: 1, name: full_name, type: single-line-text }',
    '      - { id: 2, name: home_address, type: single-line-text }',
    '    permissions:',
    '      read: authenticated',
    '      fields:',
    '        - { field: full_name, read: authenticated }',
    ...(variant === 'open-address'
      ? []
      : ['        - { field: home_address, read: [admin, member] }']),
    '  - id: 2',
    '    name: badges',
    '    fields:',
    '      - { id: 1, name: code, type: single-line-text }',
    '    permissions:',
    `      read: ${variant === 'open-address' ? 'authenticated' : '[admin, member]'}`,
    '      fields:',
    '        - { field: code, read: authenticated }',
    '  - id: 3',
    '    name: desks',
    '    fields:',
    '      - { id: 1, name: spot, type: single-line-text }',
    '      - { id: 2, name: occupant, type: relationship, relatedTable: staff, relationType: many-to-one }',
    '      - { id: 3, name: badge, type: relationship, relatedTable: badges, relationType: many-to-one }',
    '      - { id: 4, name: occupant_name, type: lookup, relationshipField: occupant, relatedField: full_name }',
    '      - { id: 5, name: occupant_address, type: lookup, relationshipField: occupant, relatedField: home_address }',
    '      - { id: 6, name: badge_code, type: lookup, relationshipField: badge, relatedField: code }',
    '    permissions:',
    '      read: authenticated',
    '      fields:',
    '        - { field: spot, read: authenticated }',
    ...(variant === 'hidden-lookup'
      ? [
          '        - { field: occupant_address, read: [admin, member] }',
          '        - { field: badge_code, read: [admin, member] }',
        ]
      : []),
    '',
  ].join('\n')

/** Write `body` as `app.yaml` in a fresh directory, run `validate <args>`, clean up. */
const validateYaml = async (
  body: string,
  args: readonly string[] = []
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-lookup-'))
  try {
    await writeFile(join(dir, 'app.yaml'), body, 'utf-8')
    return await captureCliCommand('validate', [join(dir, 'app.yaml'), ...args])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The lines of `output` that name `lookup`, the unit a notice is asserted on. */
const linesNaming = (output: string, lookup: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes(lookup))

/**
 * A task list whose `state` formula reads the clock over plain fields — stored
 * when the row is saved, so it never moves with the date on its own. `clock`
 * picks the formula: a clock read over plain fields (`stored`), the same read
 * through a lookup, which is computed when the row is read (`read-time`), or a
 * formula that reads no clock at all (`no-clock`).
 */
const taskStateConfig = (clock: 'stored' | 'read-time' | 'no-clock'): string => {
  const formula = {
    stored:
      "CASE WHEN days_between(due_at, CURRENT_DATE) < 0 THEN 'overdue' WHEN days_between(due_at, CURRENT_DATE) = 0 THEN 'today' ELSE 'upcoming' END",
    'read-time':
      "CASE WHEN days_between(due_at, CURRENT_DATE) < 0 OR client_name IS NULL THEN 'overdue' ELSE 'upcoming' END",
    'no-clock': 'UPPER(subject)',
  }[clock]
  return [
    'name: follow-ups',
    'tables:',
    '  - id: 1',
    '    name: clients',
    '    fields:',
    '      - { id: 1, name: name, type: single-line-text }',
    '  - id: 2',
    '    name: tasks',
    '    fields:',
    '      - { id: 1, name: subject, type: single-line-text }',
    '      - { id: 2, name: due_at, type: date }',
    '      - { id: 3, name: client, type: relationship, relatedTable: clients, relationType: many-to-one, displayField: name }',
    '      - { id: 4, name: client_name, type: lookup, relationshipField: client, relatedField: name }',
    '      - id: 5',
    '        name: state',
    '        type: formula',
    '        resultType: string',
    `        formula: "${formula}"`,
    '      - { id: 6, name: reminder_label, type: formula, resultType: string, formula: "CONCAT(subject, \' before \', CAST(CURRENT_TIMESTAMP AS TEXT))" }',
    '',
  ]
    .filter((line) => clock === 'stored' || !line.includes('reminder_label'))
    .join('\n')
}

/**
 * Workshops whose `availability` formula is granted `read: all` but counts
 * registrations, a table only admins read — so every other reader, the visitor
 * first, is served no availability at all. `variant` keeps that shape
 * (`narrowed`), or opens the registrations to every reader (`open-input`).
 */
const workshopAvailabilityConfig = (variant: 'narrowed' | 'open-input'): string =>
  [
    'name: workshop-desk',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    'tables:',
    '  - id: 1',
    '    name: workshops',
    '    fields:',
    '      - { id: 1, name: title, type: single-line-text }',
    '      - { id: 2, name: capacity, type: integer }',
    '      - { id: 3, name: registrations, type: relationship, relatedTable: registrations, relationType: one-to-many, foreignKey: workshop }',
    '      - { id: 4, name: registrations_count, type: count, relationshipField: registrations }',
    `      - { id: 5, name: availability, type: formula, resultType: string, formula: "CASE WHEN registrations_count >= capacity THEN 'full' ELSE 'places left' END" }`,
    '    permissions:',
    '      read: all',
    '      fields:',
    '        - { field: availability, read: all }',
    '  - id: 2',
    '    name: registrations',
    '    fields:',
    '      - { id: 1, name: attendee, type: single-line-text }',
    '      - { id: 2, name: workshop, type: relationship, relatedTable: workshops, relationType: many-to-one, displayField: title }',
    '    permissions:',
    `      read: ${variant === 'open-input' ? 'all' : '[admin]'}`,
    '',
  ].join('\n')

/**
 * A project-hours desk: each project sums the hours of its tasks and counts
 * them, and lists their titles through a lookup. With `rule: 'row-rule'` the
 * tasks table carries a row-level read rule, which `validate` names in a
 * notice on the total and on the count; `rule: 'no-rule'` drops the rule.
 */
const projectHoursConfig = (rule: 'row-rule' | 'no-rule'): string =>
  [
    'name: project-hours',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    'tables:',
    '  - id: 1',
    '    name: tasks',
    '    fields:',
    '      - { id: 1, name: title, type: single-line-text }',
    '      - { id: 2, name: hours, type: decimal }',
    '      - { id: 3, name: assignee, type: single-line-text }',
    '      - { id: 4, name: project, type: relationship, relatedTable: projects, relationType: many-to-one, displayField: name }',
    '    permissions:',
    '      read: authenticated',
    ...(rule === 'row-rule'
      ? [
          '    rowLevelPermissions:',
          '      read:',
          "        when: { field: assignee, operator: eq, value: '$currentUser.email' }",
        ]
      : []),
    '  - id: 2',
    '    name: projects',
    '    fields:',
    '      - { id: 1, name: name, type: single-line-text }',
    '      - { id: 2, name: tasks, type: relationship, relatedTable: tasks, relationType: one-to-many, foreignKey: project }',
    '      - { id: 3, name: hours_total, type: rollup, relationshipField: tasks, relatedField: hours, aggregation: SUM }',
    '      - { id: 4, name: task_count, type: count, relationshipField: tasks }',
    '      - { id: 5, name: task_titles, type: lookup, relationshipField: tasks, relatedField: title }',
    '    permissions:',
    '      read: authenticated',
    '',
  ].join('\n')

/** Each page key that names a file or a directory of the app, on an atelier's site. */
const PAGE_PATH_KEYS = [
  {
    key: 'htmlSrc',
    page: (path: string) => `components: [{ type: customHTML, htmlSrc: '${path}' }]`,
  },
  { key: 'markdown', page: (path: string) => `components: []\n    markdown: { file: '${path}' }` },
  { key: 'source', page: (path: string) => `components: []\n    source: { file: '${path}' }` },
  {
    key: 'contentDir',
    page: (path: string) =>
      `components: []\n    contentDir: { directory: '${path}', slugFrom: filename }`,
  },
] as const

/**
 * `validate` refuses a page path that leaves the app's folder, for each key
 * that takes one: the value is named, with where the file must be. The app
 * lists the neighbouring folder under `sharedFolders`, which changes nothing:
 * a file read by path stays in the app.
 */
const expectPagePathLeavingTheAppRefused = async (): Promise<void> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-validate-page-paths-'))
  const appDir = join(scratch, 'atelier-lumen')
  try {
    await mkdir(join(scratch, 'shared', 'notes'), { recursive: true })
    await mkdir(join(appDir, 'content'), { recursive: true })
    await writeFile(join(scratch, 'shared', 'notes', 'about.md'), '# About the atelier\n')
    await writeFile(join(appDir, 'content', 'about.md'), '# About the atelier\n')
    const validateWith = async (key: (typeof PAGE_PATH_KEYS)[number], path: string) => {
      const configPath = join(appDir, `${key.key}.yaml`)
      await writeFile(
        configPath,
        [
          'name: atelier-lumen',
          'sharedFolders: [../shared]',
          'pages:',
          '  - name: about',
          key.key === 'contentDir' ? '    path: /about/:slug' : '    path: /about',
          `    ${key.page(path)}`,
          '',
        ].join('\n')
      )
      const result = await captureCliCommand('validate', [configPath])
      return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
    }

    for (const key of PAGE_PATH_KEYS) {
      const inside = key.key === 'contentDir' ? './content/' : './content/about.md'
      const accepted = await validateWith(key, inside)
      expect(accepted.exitCode, `${key.key} ${inside}:\n${accepted.output}`).toBe(0)

      for (const path of ['../shared/notes/about.md', join(scratch, 'shared', 'notes')]) {
        const refused = await validateWith(key, path)
        const label = `${key.key} ${path}:\n${refused.output}`
        expect(refused.exitCode, label).toBe(1)
        expect(refused.output, label).toContain(path)
        expect(refused.output, label).toContain(key.key)
        expect(refused.output, label).toContain('must stay inside the app')
        expect(refused.output, label).toMatch(/relative to the folder that holds the config/)
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * `validate` warns, in one line each, about a `markdown.file` and a
 * `contentDir.directory` whose links lead outside the app's folder, since the
 * server treats both as missing; the ones that stay inside print nothing.
 */
const expectLinkedPagePathOutsideTheAppWarned = async (): Promise<void> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-validate-page-links-'))
  const appDir = join(scratch, 'atelier-lumen')
  try {
    await mkdir(join(scratch, 'neighbour'))
    await mkdir(join(appDir, 'content', 'notes'), { recursive: true })
    await writeFile(join(scratch, 'neighbour', 'planning.md'), '# Planning\n')
    await writeFile(join(appDir, 'content', 'about.md'), '# About the atelier\n')
    await symlink(join(appDir, 'content', 'about.md'), join(appDir, 'content', 'about-link.md'))
    await symlink(join(appDir, 'content', 'notes'), join(appDir, 'content', 'notes-link'))
    await symlink(
      join(scratch, 'neighbour', 'planning.md'),
      join(appDir, 'content', 'planning-link.md')
    )
    await symlink(join(scratch, 'neighbour'), join(appDir, 'content', 'neighbour-link'))
    await writeFile(
      join(appDir, 'app.yaml'),
      [
        'name: atelier-lumen',
        'pages:',
        '  - { name: about, path: /about, components: [], markdown: { file: content/about-link.md } }',
        '  - { name: planning, path: /planning, components: [], markdown: { file: content/planning-link.md } }',
        '  - { name: notes, path: "/notes/:slug", components: [], contentDir: { directory: content/notes-link, slugFrom: filename } }',
        '  - { name: neighbour, path: "/neighbour/:slug", components: [], contentDir: { directory: content/neighbour-link, slugFrom: filename } }',
        '',
      ].join('\n')
    )
    const result = await captureCliCommand('validate', [join(appDir, 'app.yaml')])
    const output = `${result.stdout}\n${result.stderr}`
    expect(result.exitCode, output).toBe(0)
    for (const outside of ['content/planning-link.md', 'content/neighbour-link']) {
      const lines = output.split('\n').filter((line) => line.includes(outside))
      expect(lines, output).toHaveLength(1)
      expect(lines[0]).toMatch(/outside the app/)
    }
    expect(output).not.toContain('content/about-link.md')
    expect(output).not.toContain('content/notes-link')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * `validate` warns, in one line each, about a page path that leads below a name
 * starting with a dot or into the data directory, links followed: the server
 * draws the page as if the file were missing. The data directory is the one the
 * app's own `.env` names. An ordinary path prints nothing, and neither does one
 * a page fills when it opens, which names no file yet.
 */
const expectHeldPagePathWarned = async (): Promise<void> => {
  const appDir = await mkdtemp(join(tmpdir(), 'sovrium-validate-held-paths-'))
  try {
    for (const folder of ['content', '.drafts', 'content/.Archive', 'storage/exports']) {
      await mkdir(join(appDir, folder), { recursive: true })
      await writeFile(join(appDir, folder, 'spring.md'), '# Spring prices\n')
      await writeFile(join(appDir, folder, 'spring.html'), '<p>Spring prices</p>\n')
    }
    await symlink(join(appDir, '.drafts'), join(appDir, 'content', 'drafts-link'))
    await writeFile(join(appDir, '.env'), 'SOVRIUM_DATA_DIR=./storage\n')
    const held = [
      ['.drafts', '.drafts'],
      ['content/.Archive', '.Archive'],
      ['storage/exports', 'storage'],
      ['content/drafts-link', '.drafts'],
    ] as const
    const configPath = join(appDir, 'app.yaml')
    for (const { key, page } of PAGE_PATH_KEYS) {
      const pathIn = (folder: string) =>
        key === 'contentDir' ? folder : `${folder}/spring.${key === 'htmlSrc' ? 'html' : 'md'}`
      const address = (name: string) => (key === 'contentDir' ? `/${name}/:slug` : `/${name}`)
      await writeFile(
        configPath,
        [
          'name: atelier-lumen',
          'pages:',
          `  - name: ordinary`,
          `    path: ${address('ordinary')}`,
          `    ${page(pathIn('content'))}`,
          `  - name: filled`,
          `    path: /filled/:season`,
          `    components: [{ type: customHTML, htmlSrc: '.drafts/$param.season.html' }]`,
          ...held.flatMap(([folder], index) => [
            `  - name: held-${index}`,
            `    path: ${address(`held-${index}`)}`,
            `    ${page(pathIn(folder))}`,
          ]),
          '',
        ].join('\n')
      )
      const result = await captureCliCommand('validate', [configPath])
      const output = `${result.stdout}\n${result.stderr}`
      expect(result.exitCode, output).toBe(0)
      for (const [index, [folder, location]] of held.entries()) {
        const lines = output.split('\n').filter((line) => line.includes(`"held-${index}"`))
        expect(lines, output).toHaveLength(1)
        expect(lines[0]).toContain(`reads ${pathIn(folder)} (${key}`)
        expect(lines[0]).toContain(`which is inside ${location}.`)
        expect(lines[0]).toContain('Move it to an ordinary folder of the app')
      }
      expect(output).not.toContain('"ordinary"')
      expect(output).not.toContain('"filled"')
    }
  } finally {
    await rm(appDir, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-VALIDATE: `sovrium validate` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-VALIDATE-001: valid YAML exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid YAML config
      const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
      try {
        // WHEN: `sovrium validate <config>` is invoked
        const { exitCode } = await captureCliCommand('validate', [configPath])

        // THEN: Exits 0
        expect(exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-002: valid JSON exits 0 (JSON format support)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid JSON config
      const configPath = await createTempConfigFile(VALID_JSON, 'json')
      try {
        // WHEN: `sovrium validate <config>` is invoked
        const { exitCode } = await captureCliCommand('validate', [configPath])

        // THEN: Exits 0
        expect(exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-003: invalid config exits EXACTLY code 1 (CI contract)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A YAML that fails AppSchema decode
      const configPath = await createTempConfigFile(INVALID_YAML, 'yaml')
      try {
        // WHEN: `sovrium validate <invalid-config>` is invoked
        const { exitCode } = await captureCliCommand('validate', [configPath])

        // THEN: Exits exactly 1 — CI scripts (pre-commit hooks, `|| exit 1`)
        // rely on this specific exit code, not just "non-zero".
        expect(exitCode).toBe(1)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-004: missing file exits non-zero with file-not-found error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A path to a non-existent file
      const missingPath = join(tmpdir(), `sovrium-validate-missing-${Date.now()}.yaml`)

      // WHEN: `sovrium validate <missing-file>` is invoked
      const { stderr, exitCode } = await captureCliCommand('validate', [missingPath])

      // THEN: Exits non-zero and stderr names the missing file
      expect(exitCode).not.toBe(0)
      expect(stderr.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-005: no argument and no discoverable config exits non-zero with a usage error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory — no config argument AND nothing for
      // auto-discovery to find. The second half of that precondition is not
      // optional: without an owned cwd this assertion would silently be checking
      // whatever the harness happened to be run from.
      const dir = await makeWorkDir({})
      try {
        // WHEN: `sovrium validate` is invoked without a config argument
        const { stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })

        // THEN: Exits non-zero and stderr explains what is missing
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
        expect(stderr.toLowerCase()).toMatch(/usage|config|argument|required|missing/)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-006: unsupported file extension exits non-zero with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A file with an unsupported extension
      const configPath = await createTempConfigFile('name: test', 'txt')
      try {
        // WHEN: `sovrium validate <file.txt>` is invoked
        const { stderr, exitCode } = await captureCliCommand('validate', [configPath])

        // THEN: Exits non-zero and stderr mentions unsupported / unknown format
        expect(exitCode).not.toBe(0)
        expect(stderr.toLowerCase()).toMatch(/format|extension|unsupported|json|yaml/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-007: error output never collapses to "An error has occurred"',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A deterministically invalid YAML
      const configPath = await createTempConfigFile(INVALID_YAML, 'yaml')
      try {
        // WHEN: `sovrium validate` is invoked against it
        const { stderr, stdout } = await captureCliCommand('validate', [configPath])

        // THEN: The output is properly formatted via formatRuntimeError; the
        // ParseError's underlying detail makes it to the user.
        const combined = stdout + stderr
        expect(combined).not.toMatch(/^An error has occurred\.?\s*$/m)
        expect(combined.length).toBeGreaterThan(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-008: no argument discovers `app.yaml` in the working directory and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory holding a valid `app.yaml`, as `sovrium init` scaffolds
      const dir = await makeWorkDir({ 'app.yaml': VALID_YAML })
      try {
        // WHEN: `sovrium validate` is invoked from it with no argument
        const { stdout, stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })

        // THEN: It validates the discovered file and exits 0 — the init → validate
        // flow works without the user retyping the filename
        expect(exitCode).toBe(0)

        // AND: It names the file it resolved, so a green exit is attributable to
        // a specific config rather than to an empty no-op
        expect(stdout + stderr).toContain('app.yaml')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-009: no argument and no candidate names the candidate filenames, exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory — nothing to discover
      const dir = await makeWorkDir({})
      try {
        // WHEN: `sovrium validate` is invoked from it with no argument
        const { stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })

        // THEN: Exits exactly 1 — CI scripts branch on this code specifically
        expect(exitCode).toBe(1)

        // AND: The usage error names every filename it looked for, so "no config"
        // is an actionable message rather than a dead end
        for (const filename of CANDIDATE_FILENAMES) {
          expect(stderr).toContain(filename)
        }

        // AND: It names ONLY those. `app.json` is not probed, so advertising it
        // would point the user at the one name that cannot resolve.
        for (const filename of NON_CANDIDATE_FILENAMES) {
          expect(stderr).not.toContain(filename)
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-010: refuses an onSuccess.navigate to another site on every control that answers an action',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a pottery studio's bookings page whose button, row action, menu
      //        item, endpoint form, file upload and edit form each move the reader
      //        to a partner's site once answered — an address the browser drops,
      //        so the reader would stay put with nothing said
      // WHEN: the validate command runs against it, one control at a time, then
      //       against the page moving every control to a path on this site
      // THEN: each is refused, naming the page, the control and the address and
      //       saying to write a path on this site or use a link; the last run
      //       validates
      await expectOffSiteNavigateRefused()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-011: refuses a value deep inside nested children promptly, with the same message as a shallow one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: a studio guide whose one page nests fourteen containers, each
      //        holding a heading beside the next, the innermost declaring
      //        `element: 'p'` — a value a container refuses
      // WHEN: the validate command runs against it
      // THEN: it is refused within 20 seconds, exit code 1, printing the same
      //       refusal a one-level page prints, at the innermost container's path
      await expectDeepRefusalPromptAndNamed()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-012: refuses an agent skill whose SKILL.md is missing or has no name or description, naming each file as the boot does',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a quote desk whose quote agent lists a skill directory holding
      //        only a README, and whose support agent lists a skill whose
      //        SKILL.md declares a name but no description, beside the same
      //        desk with both skills well formed
      // WHEN: the validate command runs against each, from another directory
      // THEN: the broken desk exits 1 naming both files in the boot's words;
      //       the sound desk validates
      await expectSkillRefusalNamedAsBoot()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-013: warns about a template named with the reserved console- prefix, and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a studio site whose header template is named `console-header`,
      //        beside the same site with the template named `studio-header`
      // WHEN: the validate command runs against each
      // THEN: the first validates and warns naming the template and the
      //       prefix; the second validates with no such warning
      await expectReservedPrefixWarning()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-014: warns about a page whose markdown.file does not exist, naming the page and the path, and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page whose markdown.file names a missing file, beside a page
      //        whose file exists and a contentDir page with an empty directory
      // WHEN: the validate command runs
      // THEN: it exits 0 and one line warns naming the page and the path; the
      //       existing file and the empty directory print nothing
      await expectMissingMarkdownFileWarning()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-015: notices a lookup that reads empty for a role that may read it, naming the lookup, the column and the role, and validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: desks every signed-in role reads, whose occupant_address copies
      //        a staff column and whose badge_code copies a badges table that
      //        only admins and members may read
      // WHEN: the validate command runs against it
      const flagged = await validateYaml(officeDesksConfig('hidden'))
      const output = `${flagged.stdout}\n${flagged.stderr}`

      // THEN: it validates, exit code 0
      expect(flagged.exitCode, output).toBe(0)
      expect(flagged.stdout).toContain('Valid configuration: office-desks')

      // AND: one notice names the address lookup, its table, the column it
      //      reads and the role it reads empty for — viewer, never member
      const address = linesNaming(output, 'occupant_address')
      expect(address, `no line names occupant_address:\n${output}`).toHaveLength(1)
      expect(address[0]).toContain('desks')
      expect(address[0]).toContain('home_address')
      expect(address[0]).toContain('viewer')
      expect(address[0]).not.toContain('member')
      expect(address[0]).toMatch(/empty/i)

      // AND: one notice names the badge lookup and the table viewer may not read
      const badge = linesNaming(output, 'badge_code')
      expect(badge, `no line names badge_code:\n${output}`).toHaveLength(1)
      expect(badge[0]).toContain('badges')
      expect(badge[0]).toContain('viewer')

      // AND: the lookup every role may follow is never named
      expect(output).not.toContain('occupant_name')

      // WHEN: every role may read what the lookups copy, or the roles that
      //       may not are also refused the lookups themselves
      for (const variant of ['open-address', 'hidden-lookup'] as const) {
        const quiet = await validateYaml(officeDesksConfig(variant))
        const quietOutput = `${quiet.stdout}\n${quiet.stderr}`

        // THEN: it validates with no such notice (the controls)
        expect(quiet.exitCode, `${variant}:\n${quietOutput}`).toBe(0)
        expect(quietOutput, variant).not.toContain('occupant_address')
        expect(quietOutput, variant).not.toContain('badge_code')
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-016: under --json the lookup notice is one entry of notices and the document stays valid',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same office-desks app, whose two lookups read empty for viewer
      // WHEN: the validate command runs with --json
      const result = await validateYaml(officeDesksConfig('hidden'), ['--json'])

      // THEN: it exits 0 and stdout is one JSON document that is still valid
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as {
        readonly valid: boolean
        readonly findings: readonly unknown[]
        readonly notices: readonly string[]
      }
      expect(report.valid).toBe(true)
      expect(report.findings).toEqual([])

      // AND: each lookup has exactly one notice, naming its column and viewer
      const address = report.notices.filter((notice) => notice.includes('occupant_address'))
      expect(address, JSON.stringify(report.notices)).toHaveLength(1)
      expect(address[0]).toContain('home_address')
      expect(address[0]).toContain('viewer')
      const badge = report.notices.filter((notice) => notice.includes('badge_code'))
      expect(badge, JSON.stringify(report.notices)).toHaveLength(1)
      expect(badge[0]).toContain('viewer')
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-017: notices each formula that reads the clock over plain fields, naming the formula and its table and saying it is computed when the row is saved, and validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: tasks whose `state` reads CURRENT_DATE and whose `reminder_label`
      //        reads CURRENT_TIMESTAMP, both over plain fields only
      // WHEN: the validate command runs against it
      const flagged = await validateYaml(taskStateConfig('stored'))
      const output = `${flagged.stdout}\n${flagged.stderr}`

      // THEN: it validates, exit code 0
      expect(flagged.exitCode, output).toBe(0)
      expect(flagged.stdout).toContain('Valid configuration: follow-ups')

      // AND: one notice names `state` and its table, and says the value is
      //      computed when the row is saved, so it does not follow the date
      const state = linesNaming(output, '"state"')
      expect(state, `no line names "state":\n${output}`).toHaveLength(1)
      expect(state[0]).toContain('tasks')
      expect(state[0]).toMatch(/saved/i)

      // AND: the CURRENT_TIMESTAMP formula is noticed the same way
      const reminder = linesNaming(output, 'reminder_label')
      expect(reminder, `no line names reminder_label:\n${output}`).toHaveLength(1)
      expect(reminder[0]).toMatch(/saved/i)

      // WHEN: the clock is read through a lookup (computed when the row is
      //       read), or the formula reads no clock at all
      for (const variant of ['read-time', 'no-clock'] as const) {
        const quiet = await validateYaml(taskStateConfig(variant))
        const quietOutput = `${quiet.stdout}\n${quiet.stderr}`

        // THEN: it validates with no such notice (the controls)
        expect(quiet.exitCode, `${variant}:\n${quietOutput}`).toBe(0)
        expect(linesNaming(quietOutput, '"state"'), variant).toEqual([])
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-018: notices a formula granted read: all that reads a value its readers may not read, naming the formula, the value it reads and who is left without it, and validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: workshops whose `availability` formula is granted `read: all`
      //        and reads `registrations_count`, which counts registrations only
      //        admins may read
      // WHEN: the validate command runs against it
      const flagged = await validateYaml(workshopAvailabilityConfig('narrowed'))
      const output = `${flagged.stdout}\n${flagged.stderr}`

      // THEN: it validates, exit code 0
      expect(flagged.exitCode, output).toBe(0)
      expect(flagged.stdout).toContain('Valid configuration: workshop-desk')

      // AND: one notice names the formula, its table, the value it reads, the
      //      table that value comes from, and the visitor it is withheld from
      const availability = linesNaming(output, 'availability')
      expect(availability, `no line names availability:\n${output}`).toHaveLength(1)
      expect(availability[0]).toContain('workshops')
      expect(availability[0]).toContain('registrations_count')
      expect(availability[0]).toContain('"registrations"')
      expect(availability[0]).toMatch(/visitor/i)
      expect(availability[0]).not.toMatch(/\badmin\b/)

      // WHEN: every reader may read the registrations it counts (a formula
      //       with no grant of its own gets the left-out notice instead,
      //       APP-TABLES-FIELD-TYPES-FORMULA-266)
      const quiet = await validateYaml(workshopAvailabilityConfig('open-input'))
      const quietOutput = `${quiet.stdout}\n${quiet.stderr}`

      // THEN: it validates with no such notice (the control)
      expect(quiet.exitCode, quietOutput).toBe(0)
      expect(linesNaming(quietOutput, 'availability')).toEqual([])
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-019: warns about a contentDir page whose directory does not exist, naming the page index and the directory, and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: bilingual notes whose English directory holds its index article
      //        and whose French directory was never created
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-content-dir-'))
      try {
        await mkdir(join(dir, 'content', 'notes', 'en'), { recursive: true })
        await writeFile(
          join(dir, 'content', 'notes', 'en', 'index.md'),
          '# Workshop notes\n',
          'utf-8'
        )
        await writeFile(
          join(dir, 'app.yaml'),
          [
            'name: atelier-notes',
            'pages:',
            '  - name: notes-en',
            '    path: /en/notes/:slug',
            '    components: []',
            '    contentDir: { directory: content/notes/en, slugFrom: filename, include: "*.md", index: index }',
            '  - name: notes-fr',
            '    path: /fr/notes/:slug',
            '    components: []',
            '    contentDir: { directory: content/notes/fr, slugFrom: filename, include: "*.md", index: index }',
            '',
          ].join('\n'),
          'utf-8'
        )

        // WHEN: the validate command runs against it
        const result = await captureCliCommand('validate', [join(dir, 'app.yaml')])
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: it validates, exit code 0
        expect(result.exitCode, output).toBe(0)

        // AND: one line warns, naming the page by its index and the directory
        const warnings = output.split('\n').filter((line) => line.includes('content/notes/fr'))
        expect(warnings, `no single line names the missing directory:\n${output}`).toHaveLength(1)
        expect(warnings[0]).toContain('pages[1].contentDir.directory')
        expect(warnings[0]).toMatch(/does not exist/)

        // AND: the directory that exists is not warned about
        expect(output).not.toContain('content/notes/en')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-020: notices a rollup and a count that read through a link into a table with a row-level read rule, naming the field and the related table, and validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: projects summing and counting their tasks, whose row-level read
      //        rule shows each member only the tasks assigned to her
      // WHEN: the validate command runs against it
      const flagged = await validateYaml(projectHoursConfig('row-rule'))
      const output = `${flagged.stdout}\n${flagged.stderr}`

      // THEN: it validates, exit code 0
      expect(flagged.exitCode, output).toBe(0)
      expect(flagged.stdout).toContain('Valid configuration: project-hours')

      // AND: one notice names the rollup, its table, the related table and its
      //      row-level read rule
      const total = linesNaming(output, 'hours_total')
      expect(total, `no line names hours_total:\n${output}`).toHaveLength(1)
      expect(total[0]).toContain('"projects"')
      expect(total[0]).toContain('"tasks"')
      expect(total[0]).toMatch(/row-level read rule/)
      expect(total[0]).toMatch(/every record/)

      // AND: one notice names the count the same way
      const count = linesNaming(output, 'task_count')
      expect(count, `no line names task_count:\n${output}`).toHaveLength(1)
      expect(count[0]).toContain('"tasks"')
      expect(count[0]).toMatch(/row-level read rule/)

      // AND: the lookup through the same link, which answers to the rule, is
      //      never named (the control)
      expect(output).not.toContain('task_titles')

      // AND: under --json both are entries of notices and the document is valid
      const json = await validateYaml(projectHoursConfig('row-rule'), ['--json'])
      expect(json.exitCode, json.stderr).toBe(0)
      const report = JSON.parse(json.stdout) as {
        readonly valid: boolean
        readonly notices: readonly string[]
      }
      expect(report.valid).toBe(true)
      expect(report.notices.filter((notice) => notice.includes('hours_total'))).toHaveLength(1)
      expect(report.notices.filter((notice) => notice.includes('task_count'))).toHaveLength(1)

      // WHEN: the tasks table declares no row-level read rule
      const quiet = await validateYaml(projectHoursConfig('no-rule'))
      const quietOutput = `${quiet.stdout}\n${quiet.stderr}`

      // THEN: it validates with no such notice (the control)
      expect(quiet.exitCode, quietOutput).toBe(0)
      expect(quietOutput).not.toContain('hours_total')
      expect(quietOutput).not.toContain('task_count')
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-021: refuses an htmlSrc, markdown.file, source.file or contentDir.directory that leaves the app folder, naming the value and what to write, a listed shared folder included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an atelier's site listing ../shared under sharedFolders, whose
      //        about page reads its content by each of the four keys in turn
      // WHEN: the validate command runs with a path inside the app, a ../ path
      //       into the shared folder, and an absolute path
      // THEN: the first validates; the others exit 1 naming the key, the value
      //       and the folder the path is written from
      await expectPagePathLeavingTheAppRefused()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-022: warns about a markdown.file or contentDir.directory whose links lead outside the app folder, and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: pages reading a linked file and a linked directory, one pair
      //        leading inside the app, one pair to a neighbouring folder
      // WHEN: the validate command runs
      // THEN: it exits 0; one line warns about each of the second pair, and the
      //       first pair prints nothing
      await expectLinkedPagePathOutsideTheAppWarned()
    }
  )

  test(
    'CLI-COMMANDS-VALIDATE-023: warns about an htmlSrc, markdown.file, source.file or contentDir.directory below a name starting with a dot or in the data directory, naming the page, the path and the location, and validates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: pages reading, for each key, a hidden folder, a hidden folder
      //        below an ordinary one, the data directory the app's .env names,
      //        and a link to a hidden folder, beside an ordinary path and one
      //        filled when the page opens
      // WHEN: the validate command runs
      // THEN: it exits 0; one line warns about each of the first four, and the
      //       last two print nothing
      await expectHeldPagePathWarned()
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-VALIDATE-REGRESSION: full `sovrium validate` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      await test.step('CLI-COMMANDS-VALIDATE-001: valid YAML exits 0', async () => {
        const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
        try {
          const { exitCode } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-002: valid JSON exits 0', async () => {
        const configPath = await createTempConfigFile(VALID_JSON, 'json')
        try {
          const { exitCode } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-003: invalid YAML exits exactly 1', async () => {
        const configPath = await createTempConfigFile(INVALID_YAML, 'yaml')
        try {
          const { exitCode } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-004: missing file exits non-zero', async () => {
        const missingPath = join(tmpdir(), `sovrium-validate-missing-reg-${Date.now()}.yaml`)
        const { stderr, exitCode } = await captureCliCommand('validate', [missingPath])
        expect(exitCode).not.toBe(0)
        expect(stderr.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
      })

      await test.step('CLI-COMMANDS-VALIDATE-005: no arg and nothing discoverable exits non-zero', async () => {
        const dir = await makeWorkDir({})
        try {
          const { stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })
          expect(exitCode).not.toBe(0)
          expect(stderr.toLowerCase()).toMatch(/usage|config|argument|required|missing/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-008: no arg discovers app.yaml and validates it', async () => {
        const dir = await makeWorkDir({ 'app.yaml': VALID_YAML })
        try {
          const { stdout, stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })
          expect(exitCode).toBe(0)
          expect(stdout + stderr).toContain('app.yaml')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-009: the refusal names the candidate filenames', async () => {
        const dir = await makeWorkDir({})
        try {
          const { stderr, exitCode } = await captureCliCommand('validate', [], { cwd: dir })
          expect(exitCode).toBe(1)
          for (const filename of CANDIDATE_FILENAMES) {
            expect(stderr).toContain(filename)
          }
          for (const filename of NON_CANDIDATE_FILENAMES) {
            expect(stderr).not.toContain(filename)
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-006: unsupported extension exits non-zero', async () => {
        const configPath = await createTempConfigFile('name: test', 'txt')
        try {
          const { stderr, exitCode } = await captureCliCommand('validate', [configPath])
          expect(exitCode).not.toBe(0)
          expect(stderr.toLowerCase()).toMatch(/format|extension|unsupported|json|yaml/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-007: no generic-error banner', async () => {
        const configPath = await createTempConfigFile(INVALID_YAML, 'yaml')
        try {
          const { stderr, stdout } = await captureCliCommand('validate', [configPath])
          const combined = stdout + stderr
          expect(combined).not.toMatch(/^An error has occurred\.?\s*$/m)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-010: an off-site navigate is refused on every control, a path on this site validates', async () => {
        await expectOffSiteNavigateRefused()
      })

      await test.step('CLI-COMMANDS-VALIDATE-011: a value deep inside nested children is refused promptly, named as a shallow one is', async () => {
        await expectDeepRefusalPromptAndNamed()
      })

      await test.step('CLI-COMMANDS-VALIDATE-012: a missing or undescribed agent skill is refused as the boot refuses it', async () => {
        await expectSkillRefusalNamedAsBoot()
      })

      await test.step('CLI-COMMANDS-VALIDATE-013: a template named with the reserved console- prefix is warned about, and validates', async () => {
        await expectReservedPrefixWarning()
      })

      await test.step('CLI-COMMANDS-VALIDATE-014: a page whose markdown.file does not exist is warned about by page and path, and validates', async () => {
        await expectMissingMarkdownFileWarning()
      })

      await test.step('CLI-COMMANDS-VALIDATE-015: a lookup that reads empty for a role allowed to read it is noticed, and validates', async () => {
        const flagged = await validateYaml(officeDesksConfig('hidden'))
        const output = `${flagged.stdout}\n${flagged.stderr}`
        expect(flagged.exitCode, output).toBe(0)
        const address = linesNaming(output, 'occupant_address')
        expect(address).toHaveLength(1)
        expect(address[0]).toContain('home_address')
        expect(address[0]).toContain('viewer')
        expect(address[0]).not.toContain('member')
        expect(linesNaming(output, 'badge_code')).toHaveLength(1)
        expect(output).not.toContain('occupant_name')
        const quiet = await validateYaml(officeDesksConfig('hidden-lookup'))
        expect(quiet.exitCode).toBe(0)
        expect(`${quiet.stdout}\n${quiet.stderr}`).not.toContain('occupant_address')
      })

      await test.step('CLI-COMMANDS-VALIDATE-016: under --json the lookup notice is one notices entry, the document valid', async () => {
        const result = await validateYaml(officeDesksConfig('hidden'), ['--json'])
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as {
          readonly valid: boolean
          readonly findings: readonly unknown[]
          readonly notices: readonly string[]
        }
        expect(report.valid).toBe(true)
        expect(report.findings).toEqual([])
        expect(report.notices.filter((n) => n.includes('occupant_address'))).toHaveLength(1)
        expect(report.notices.filter((n) => n.includes('badge_code'))).toHaveLength(1)
      })

      await test.step('CLI-COMMANDS-VALIDATE-017: a formula reading the clock over plain fields is noticed as computed when saved, and validates', async () => {
        const flagged = await validateYaml(taskStateConfig('stored'))
        const output = `${flagged.stdout}\n${flagged.stderr}`
        expect(flagged.exitCode, output).toBe(0)
        const state = linesNaming(output, '"state"')
        expect(state).toHaveLength(1)
        expect(state[0]).toContain('tasks')
        expect(state[0]).toMatch(/saved/i)
        expect(linesNaming(output, 'reminder_label')).toHaveLength(1)
        for (const variant of ['read-time', 'no-clock'] as const) {
          const quiet = await validateYaml(taskStateConfig(variant))
          expect(quiet.exitCode, variant).toBe(0)
          expect(linesNaming(`${quiet.stdout}\n${quiet.stderr}`, '"state"'), variant).toEqual([])
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-018: a formula granted read: all over a narrower input is noticed, and validates', async () => {
        const flagged = await validateYaml(workshopAvailabilityConfig('narrowed'))
        const output = `${flagged.stdout}\n${flagged.stderr}`
        expect(flagged.exitCode, output).toBe(0)
        const availability = linesNaming(output, 'availability')
        expect(availability).toHaveLength(1)
        expect(availability[0]).toContain('workshops')
        expect(availability[0]).toContain('registrations_count')
        expect(availability[0]).toContain('"registrations"')
        expect(availability[0]).toMatch(/visitor/i)
        expect(availability[0]).not.toMatch(/\badmin\b/)
        const quiet = await validateYaml(workshopAvailabilityConfig('open-input'))
        expect(quiet.exitCode).toBe(0)
        expect(linesNaming(`${quiet.stdout}\n${quiet.stderr}`, 'availability')).toEqual([])
      })

      await test.step('CLI-COMMANDS-VALIDATE-019: warns about a contentDir page whose directory does not exist, naming the page index and the directory, and validates it', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-validate-content-dir-'))
        try {
          await mkdir(join(dir, 'content', 'notes', 'en'), { recursive: true })
          await writeFile(join(dir, 'content', 'notes', 'en', 'index.md'), '# Workshop notes\n')
          await writeFile(
            join(dir, 'app.yaml'),
            [
              'name: atelier-notes',
              'pages:',
              '  - name: notes-en',
              '    path: /en/notes/:slug',
              '    components: []',
              '    contentDir: { directory: content/notes/en, slugFrom: filename, include: "*.md", index: index }',
              '  - name: notes-fr',
              '    path: /fr/notes/:slug',
              '    components: []',
              '    contentDir: { directory: content/notes/fr, slugFrom: filename, include: "*.md", index: index }',
              '',
            ].join('\n')
          )
          const result = await captureCliCommand('validate', [join(dir, 'app.yaml')])
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode, output).toBe(0)
          const warnings = output.split('\n').filter((line) => line.includes('content/notes/fr'))
          expect(warnings, output).toHaveLength(1)
          expect(warnings[0]).toContain('pages[1].contentDir.directory')
          expect(warnings[0]).toMatch(/does not exist/)
          expect(output).not.toContain('content/notes/en')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-VALIDATE-020: a rollup and a count reading past a row-level read rule are noticed, and validate', async () => {
        const flagged = await validateYaml(projectHoursConfig('row-rule'))
        const output = `${flagged.stdout}\n${flagged.stderr}`
        expect(flagged.exitCode, output).toBe(0)
        const total = linesNaming(output, 'hours_total')
        expect(total, output).toHaveLength(1)
        expect(total[0]).toContain('"tasks"')
        expect(total[0]).toMatch(/row-level read rule/)
        expect(linesNaming(output, 'task_count'), output).toHaveLength(1)
        expect(output).not.toContain('task_titles')
        const quiet = await validateYaml(projectHoursConfig('no-rule'))
        expect(quiet.exitCode).toBe(0)
        expect(`${quiet.stdout}\n${quiet.stderr}`).not.toContain('hours_total')
      })

      await test.step('CLI-COMMANDS-VALIDATE-021: a page path leaving the app folder is refused, naming the value and what to write', async () => {
        await expectPagePathLeavingTheAppRefused()
      })

      await test.step('CLI-COMMANDS-VALIDATE-022: a linked markdown file or content directory leading outside the app is warned about, and validates', async () => {
        await expectLinkedPagePathOutsideTheAppWarned()
      })

      await test.step('CLI-COMMANDS-VALIDATE-023: a page path below a hidden name or in the data directory is warned about, and validates', async () => {
        await expectHeldPagePathWarned()
      })
    }
  )
})
