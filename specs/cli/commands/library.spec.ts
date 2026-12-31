/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium library` — browse and install ready-made blocks,
 * connections and automation recipes.
 *
 * Source: docs/user-stories/as-developer/cli/commands/library.md
 * User Story: US-CLI-COMMANDS-LIBRARY
 *
 * THE INSTALL MODEL UNDER TEST. `library add` copies an entry into the
 * operator's project as a fragment the operator owns
 * (`library/<kind>/<slug>.yaml`), then wires it into a YAML root by inserting
 * exactly ONE line — `- $ref: ./library/<kind>/<slug>.yaml` — under the target
 * key. The root is never re-serialised, so the specs below assert on the
 * BYTES of `app.yaml` before and after: every line the operator wrote,
 * comments included, must survive, and the only difference is the inserted
 * line. A spec that only re-validated the config would pass against an
 * implementation that rewrote the whole file and dropped the comments.
 *
 * THE CATALOGUE THESE SPECS NAME. Four real entries, chosen because each
 * exercises a different install path:
 *
 *   - `block/hero-centered`   → `components`, declares parameters
 *   - `connection/qonto`      → `connections`, reads two secrets
 *   - `connection/brevo`      → `connections`, required by the recipe below
 *   - `recipe/form-to-brevo`  → `automations`, requires `connection/brevo`
 *
 * EVERY REFUSAL CARRIES A POSITIVE CONTROL. An unknown command exits 1 too, so
 * a refusal spec that only asserted "exits 1" would prove nothing. Each
 * refusal first proves the verb accepts good input, then that it refuses the
 * bad input by NAME.
 *
 * Every spec runs in its own temporary project directory and passes it as
 * `cwd`: config discovery reads the working directory, and a spec that forgot
 * would install into the repository checkout.
 */

/**
 * A realistic operator config: a small bookbinding workshop's site, with a
 * reusable component, a table and a form. The COMMENTS are load-bearing —
 * auto-wiring must leave them in place, and a serialiser would drop them.
 */
const WORKSHOP_APP_YAML = `# Atelier Marceau — site vitrine de l'atelier de reliure
name: atelier-marceau

# The variables the connections installed below read: a config may reference
# only the variables it declares
env:
  - key: QONTO_LOGIN
  - key: QONTO_SECRET_KEY
  - key: BREVO_API_KEY
  - key: SLACK_BOT_TOKEN

components:
  # Carte de témoignage, réutilisée sur l'accueil
  - name: testimonial-card
    type: container
    children:
      - type: text
        content: "« Un travail d'une rare finesse. »"

tables:
  - id: 1
    name: subscribers
    fields:
      - id: 1
        name: email
        type: email

forms:
  # Inscription à la lettre d'information mensuelle
  - id: 1
    name: newsletter
    title: Recevoir la lettre de l'atelier
    submitTo:
      table: subscribers
    fields:
      - kind: table-field
        column: email

pages:
  - name: Accueil
    path: /
    components:
      - component: testimonial-card
        vars: {}
`

/** The workshop app before it declares any variable: no `env` block at all. */
const WORKSHOP_APP_YAML_WITHOUT_ENV = WORKSHOP_APP_YAML.replace(
  /\n# The variables the connections[\s\S]*? {2}- key: SLACK_BOT_TOKEN\n/,
  ''
)

/** The lines the refusal tells the operator to add for the Qonto connection. */
const QONTO_ENV_LINES = '    env:\n      - key: QONTO_LOGIN\n      - key: QONTO_SECRET_KEY\n'

/** The same app as a TypeScript config, for the paste-only path. */
const WORKSHOP_APP_TS = `import type { AppConfig } from 'sovrium'

// Atelier Marceau — site vitrine de l'atelier de reliure
const app: AppConfig = {
  name: 'atelier-marceau',
  pages: [{ name: 'Accueil', path: '/', components: [] }],
}

export default app
`

/**
 * A members desk: a `members` table (name, email) and one form already
 * declared, so the form a block ships has to take the next free id.
 */
const MEMBERS_APP_YAML = `name: club-reliure

tables:
  - id: 1
    name: members
    fields:
      - id: 1
        name: name
        type: single-line-text
      - id: 2
        name: email
        type: email

forms:
  - id: 1
    name: contact
    title: Nous écrire
    submitTo:
      table: members
    fields:
      - kind: table-field
        column: email

components:
  - name: club-banner
    type: text
    content: Club de reliure du jeudi

pages:
  - name: Membres
    path: /
    components:
      - component: club-banner
        vars: {}
`

/** The line `library add block/hero-centered` inserts into a YAML root. */
const HERO_REF_LINE = '  - $ref: ./library/block/hero-centered.yaml'

/**
 * The hero fragment an older Sovrium installed, then edited by hand: what
 * `library add` refuses to overwrite and `--update` replaces.
 */
const EDITED_HERO_FRAGMENT = `# sovrium-library: block/hero-centered@0.26.0
name: hero-centered
type: container
children:
  - type: text
    content: Reliure, dorure et restauration depuis 1987
`

/** The workshop app with the hero fragment already wired. */
const HERO_WIRED_APP_YAML = WORKSHOP_APP_YAML.replace(
  `        content: "« Un travail d'une rare finesse. »"\n`,
  `        content: "« Un travail d'une rare finesse. »"\n${HERO_REF_LINE}\n`
)

/** The provenance header every fragment opens with. */
const PROVENANCE = /^# sovrium-library: [a-z]+\/[a-z0-9-]+@\d+\.\d+\.\d+/

/** Create a throwaway project holding the given files, run `fn`, clean up. */
async function withProject(
  files: Readonly<Record<string, string>>,
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-'))
  try {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), content, 'utf-8')
    }
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Every file under `dir`, relative, sorted — to prove a run wrote nothing. */
async function listFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort()
}

/** Lines present in `after` and absent from `before`, in order. */
function addedLines(before: string, after: string): readonly string[] {
  const remaining = [...before.split('\n')]
  return after.split('\n').filter((line) => {
    const index = remaining.indexOf(line)
    if (index === -1) return true
    remaining.splice(index, 1)
    return false
  })
}

/**
 * The app of GitHub issue #154: email-and-password sign-in, nothing else. The
 * password-reset block installs `auth-password-reset-new` as its requirement.
 */
const SIGN_IN_APP_YAML = `name: lib-repro
auth:
  strategies:
    - type: emailAndPassword
`

const RESET_NEW_FRAGMENT = 'library/block/auth-password-reset-new.yaml'

test.describe('US-CLI-COMMANDS-LIBRARY: Browse and Install Library Entries Into My Config', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-001: lists every entry with its kind and title, and narrows the list with --kind',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: The catalogue compiled into the binary
        // WHEN: A developer lists it
        const all = await captureCliCommand('library', ['list'], { cwd: dir })

        // THEN: Blocks, connections and recipes all appear, each with its kind
        expect(all.exitCode).toBe(0)
        expect(all.stdout).toContain('block/hero-centered')
        expect(all.stdout).toContain('connection/qonto')
        expect(all.stdout).toContain('recipe/form-to-brevo')
        expect(all.stdout).toMatch(/connection\/qonto\s+connection\s+\S+\s+\S.*Qonto/)

        // WHEN: The list is narrowed to connections
        const connections = await captureCliCommand('library', ['list', '--kind', 'connection'], {
          cwd: dir,
        })

        // THEN: Connections stay, blocks and recipes go — so `--kind` filters
        // rather than merely being accepted and ignored.
        expect(connections.exitCode).toBe(0)
        expect(connections.stdout).toContain('connection/qonto')
        expect(connections.stdout).toContain('connection/brevo')
        expect(connections.stdout).not.toContain('block/hero-centered')
        expect(connections.stdout).not.toContain('recipe/form-to-brevo')
      })
    }
  )

  test(
    'CLI-LIBRARY-002: prints the catalogue as a parseable array carrying each entry id, kind, requirements and secret names',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: A tool that wants the catalogue as data, not prose
        // WHEN: The list is requested as JSON
        const result = await captureCliCommand('library', ['list', '--format', 'json'], {
          cwd: dir,
        })

        // THEN: stdout is ONE parseable array — no banner, no notice mixed in
        expect(result.exitCode).toBe(0)
        const entries = JSON.parse(result.stdout) as ReadonlyArray<{
          readonly id: string
          readonly kind: string
          readonly requires: readonly string[]
          readonly env: readonly string[]
        }>
        expect(Array.isArray(entries)).toBe(true)

        // THEN: The Qonto connection names both secrets it reads, and nothing
        // it requires — the two facts `library add` acts on for `.env.example`
        // and for installing dependencies.
        const qonto = entries.find((entry) => entry.id === 'connection/qonto')
        expect(qonto?.kind).toBe('connection')
        expect([...(qonto?.env ?? [])].sort()).toEqual(['QONTO_LOGIN', 'QONTO_SECRET_KEY'])
        expect(qonto?.requires).toEqual([])

        // THEN: The recipe declares the connection it cannot run without
        const recipe = entries.find((entry) => entry.id === 'recipe/form-to-brevo')
        expect(recipe?.kind).toBe('recipe')
        expect(recipe?.requires).toEqual(['connection/brevo'])
      })
    }
  )

  test(
    'CLI-LIBRARY-003: returns the matching entry first when searching by provider name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: A catalogue in which several entries mention newsletters,
        // but only one IS the Brevo connection
        // WHEN: A developer searches for the provider by name
        const result = await captureCliCommand('library', ['search', 'brevo'], { cwd: dir })

        // THEN: The Brevo connection is the first result, and the recipe that
        // requires it is found too — search reaches beyond the id.
        expect(result.exitCode).toBe(0)
        const ids = result.stdout.match(/[a-z]+\/[a-z0-9-]+/g) ?? []
        expect(ids[0]).toBe('connection/brevo')
        expect(ids).toContain('recipe/form-to-brevo')

        // THEN: An unrelated entry is not returned — a search that printed the
        // whole catalogue would pass the two assertions above.
        expect(ids).not.toContain('block/hero-centered')
      })
    }
  )

  test(
    'CLI-LIBRARY-004: shows the secrets, verification date, install command and manual address of one entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: The Qonto connection entry
        // WHEN: A developer inspects it before installing
        const result = await captureCliCommand('library', ['show', 'connection/qonto'], {
          cwd: dir,
        })

        // THEN: It names both secrets the operator must provide — names only
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('QONTO_LOGIN')
        expect(result.stdout).toContain('QONTO_SECRET_KEY')

        // THEN: It says when the entry was last checked against Qonto's API,
        // so a reader can judge whether the provider may have drifted since
        expect(result.stdout).toMatch(/verified[^\n]*\d{4}-\d{2}-\d{2}/i)

        // THEN: It prints the exact command to install it and the manual
        // article to read next
        expect(result.stdout).toContain('sovrium library add connection/qonto')
        expect(result.stdout).toContain('sovrium docs library/connection-qonto')
      })
    }
  )

  test(
    'CLI-LIBRARY-005: prints the planned fragment and wiring line on --dry-run and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop project, before anything is installed
        const filesBefore = await listFiles(dir)

        // WHEN: The developer previews installing the Qonto connection
        const result = await captureCliCommand(
          'library',
          ['add', 'connection/qonto', '--dry-run'],
          { cwd: dir }
        )

        // THEN: The preview names the fragment, the exact line it would add
        // under `connections`, and the secret names it would list
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('library/connection/qonto.yaml')
        expect(result.stdout).toContain('- $ref: ./library/connection/qonto.yaml')
        expect(result.stdout).toContain('connections')
        expect(result.stdout).toContain('QONTO_LOGIN')
        expect(result.stdout).toContain('QONTO_SECRET_KEY')

        // THEN: Nothing was written — no fragment, no `.env.example`, and the
        // config is byte-identical
        expect(await listFiles(dir)).toEqual(filesBefore)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
      })
    }
  )

  test(
    'CLI-LIBRARY-006: writes the block fragment and adds exactly one $ref line under components, leaving every other byte in place, and the config validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop config, commented, with one component already
        // WHEN: The developer installs the centered hero block
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })
        expect(result.exitCode).toBe(0)

        // THEN: The fragment exists beside the config, opens with its
        // provenance header, and defines the component under the entry's name
        const fragment = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
        expect(fragment).toMatch(PROVENANCE)
        expect(fragment).toContain('block/hero-centered@')
        expect(fragment).toMatch(/^name: hero-centered$/m)

        // THEN: The config gained exactly one line and lost none — the
        // operator's comments and ordering survive, which a re-serialised
        // file would not.
        const after = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(addedLines(WORKSHOP_APP_YAML, after)).toEqual([HERO_REF_LINE])
        expect(after.split('\n')).toHaveLength(WORKSHOP_APP_YAML.split('\n').length + 1)
        expect(after).toContain("# Carte de témoignage, réutilisée sur l'accueil")

        // THEN: The line sits inside the `components` sequence — after the
        // existing component and before the next root key
        const lines = after.split('\n')
        const refIndex = lines.indexOf(HERO_REF_LINE)
        expect(refIndex).toBeGreaterThan(lines.indexOf('components:'))
        expect(refIndex).toBeLessThan(lines.indexOf('tables:'))

        // THEN: The wired config is a valid config — the whole point of
        // validating before writing
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-007: fills a declared parameter given with --set into the installed fragment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The hero block declares a `headline` parameter
        // WHEN: The developer installs it with the workshop's own headline
        const result = await captureCliCommand(
          'library',
          [
            'add',
            'block/hero-centered',
            '--set',
            'headline=Des reliures faites pour durer',
            '--set',
            'ctaHref=/contact',
          ],
          { cwd: dir }
        )

        // THEN: Both values are substituted into the fragment the operator owns
        expect(result.exitCode).toBe(0)
        const fragment = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
        expect(fragment).toContain('Des reliures faites pour durer')
        expect(fragment).toContain('/contact')

        // THEN: The substituted fragment still validates inside the app
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-008: refuses an unknown --set key or a missing required parameter by name, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop project
        const filesBefore = await listFiles(dir)

        // Positive control: a DECLARED parameter is accepted. Without it the
        // refusals below pass against a binary that has no `library` verb.
        const accepted = await captureCliCommand(
          'library',
          ['add', 'block/hero-centered', '--set', 'headline=Reliure sur mesure', '--dry-run'],
          { cwd: dir }
        )
        expect(accepted.exitCode).toBe(0)

        // WHEN: A parameter the block does not declare is set
        const unknown = await captureCliCommand(
          'library',
          ['add', 'block/hero-centered', '--set', 'colour=bordeaux'],
          { cwd: dir }
        )

        // THEN: Refused, naming the bad key and the keys that ARE accepted
        expect(unknown.exitCode).toBe(1)
        expect(unknown.stderr).toContain('colour')
        expect(unknown.stderr).toContain('headline')

        // WHEN: The recipe is installed without the form it must listen to
        const missing = await captureCliCommand('library', ['add', 'recipe/form-to-brevo'], {
          cwd: dir,
        })

        // THEN: Refused, naming the required parameter left unset
        expect(missing.exitCode).toBe(1)
        expect(missing.stderr).toMatch(/\bform\b/)
        expect(missing.stderr.toLowerCase()).toContain('required')

        // THEN: Neither refusal wrote anything
        expect(await listFiles(dir)).toEqual(filesBefore)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
      })
    }
  )

  test(
    'CLI-LIBRARY-009: refuses an entry whose name is already defined in the config, and installs it under another name with --as',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config whose operator already wrote a component called
      // `hero-centered` by hand
      const withOwnHero = WORKSHOP_APP_YAML.replace(
        'components:\n',
        'components:\n  - name: hero-centered\n    type: container\n    children:\n      - type: text\n        content: Reliure et dorure à la main\n'
      )
      await withProject({ 'app.yaml': withOwnHero }, async (dir) => {
        const filesBefore = await listFiles(dir)

        // WHEN: The library block of the same name is installed
        const collision = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: Refused by name, pointing at `--as` — and nothing was written,
        // so the operator's own component is not shadowed or duplicated
        expect(collision.exitCode).toBe(1)
        expect(collision.stderr).toContain('hero-centered')
        expect(collision.stderr).toContain('--as')
        expect(await listFiles(dir)).toEqual(filesBefore)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(withOwnHero)

        // WHEN: The developer installs it under another name
        const renamed = await captureCliCommand(
          'library',
          ['add', 'block/hero-centered', '--as', 'hero-home'],
          { cwd: dir }
        )

        // THEN: The fragment, its component name and the wired line all carry
        // the new name, and both heroes coexist in a valid config
        expect(renamed.exitCode).toBe(0)
        const fragment = await readFile(join(dir, 'library/block/hero-home.yaml'), 'utf-8')
        expect(fragment).toMatch(/^name: hero-home$/m)
        expect(existsSync(join(dir, 'library/block/hero-centered.yaml'))).toBe(false)
        const after = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(addedLines(withOwnHero, after)).toEqual(['  - $ref: ./library/block/hero-home.yaml'])
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-010: changes nothing and exits 0 when an installed, unedited entry is added again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The hero block, installed once
        const first = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })
        expect(first.exitCode).toBe(0)
        const configAfterFirst = await readFile(join(dir, 'app.yaml'), 'utf-8')
        const fragmentAfterFirst = await readFile(
          join(dir, 'library/block/hero-centered.yaml'),
          'utf-8'
        )

        // WHEN: The same command is run again — as a script re-run would
        const second = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: It succeeds, says so, and changes neither file: no second
        // `$ref` line, no rewritten fragment
        expect(second.exitCode).toBe(0)
        expect(second.stdout.toLowerCase()).toContain('already installed')
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(configAfterFirst)
        expect(await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')).toBe(
          fragmentAfterFirst
        )
        expect(configAfterFirst.split(HERO_REF_LINE).length - 1).toBe(1)
      })
    }
  )

  test(
    'CLI-LIBRARY-011: never overwrites an installed fragment the operator edited',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A hero fragment installed earlier and then edited by hand — the
      // provenance header survives, the content is the operator's own now
      const editedFragment = `# sovrium-library: block/hero-centered@0.26.0
name: hero-centered
type: container
children:
  - type: text
    content: Reliure, dorure et restauration depuis 1987
`
      const wiredConfig = WORKSHOP_APP_YAML.replace(
        `        content: "« Un travail d'une rare finesse. »"\n`,
        `        content: "« Un travail d'une rare finesse. »"\n${HERO_REF_LINE}\n`
      )
      await withProject(
        { 'app.yaml': wiredConfig, 'library/block/hero-centered.yaml': editedFragment },
        async (dir) => {
          // Positive control: the verb installs other entries in this project
          const control = await captureCliCommand(
            'library',
            ['add', 'connection/qonto', '--dry-run'],
            { cwd: dir }
          )
          expect(control.exitCode).toBe(0)

          // WHEN: The hero block is added again
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })

          // THEN: Refused, naming the fragment it will not overwrite
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('library/block/hero-centered.yaml')

          // THEN: The operator's edit is intact, byte for byte
          expect(await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')).toBe(
            editedFragment
          )
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(wiredConfig)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-012: appends each missing secret name to .env.example once, with no value, and never touches .env',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose `.env.example` already lists one of Qonto's two
      // variables, and whose `.env` holds a real secret
      const envExample = 'DATABASE_URL=\nQONTO_LOGIN=\n'
      const env = 'QONTO_LOGIN=atelier-marceau-4821\n'
      await withProject(
        { 'app.yaml': WORKSHOP_APP_YAML, '.env.example': envExample, '.env': env },
        async (dir) => {
          // WHEN: The Qonto connection is installed
          const result = await captureCliCommand('library', ['add', 'connection/qonto'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)

          // THEN: Only the missing name was appended, with an empty value
          const after = await readFile(join(dir, '.env.example'), 'utf-8')
          expect(after.startsWith(envExample)).toBe(true)
          expect(after.match(/^QONTO_LOGIN=/gm)).toHaveLength(1)
          expect(after).toMatch(/^QONTO_SECRET_KEY=$/m)
          expect(after).not.toMatch(/^QONTO_[A-Z_]+=\S/m)

          // THEN: `.env` — where real secrets live — is untouched
          expect(await readFile(join(dir, '.env'), 'utf-8')).toBe(env)

          // THEN: The next steps name both variables the operator must set
          expect(result.stdout).toContain('QONTO_LOGIN')
          expect(result.stdout).toContain('QONTO_SECRET_KEY')

          // THEN: The connection is wired under a `connections` key the
          // config did not have yet, and the config still validates
          const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
          expect(addedLines(WORKSHOP_APP_YAML, config)).toContain(
            '  - $ref: ./library/connection/qonto.yaml'
          )
          expect(config).toMatch(/^connections:$/m)
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode).toBe(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-013: installs the connection a recipe requires and wires both',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop's `newsletter` form, and no Brevo connection yet
        // WHEN: The recipe that forwards each sign-up to a Brevo list is
        // installed, pointed at that form and at list 7
        const result = await captureCliCommand(
          'library',
          ['add', 'recipe/form-to-brevo', '--set', 'form=newsletter', '--set', 'listId=7'],
          { cwd: dir }
        )

        // THEN: Both the recipe and the connection it requires were written,
        // and the output says the requirement was installed with it
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('connection/brevo')
        expect(existsSync(join(dir, 'library/recipe/form-to-brevo.yaml'))).toBe(true)
        expect(existsSync(join(dir, 'library/connection/brevo.yaml'))).toBe(true)
        const recipe = await readFile(join(dir, 'library/recipe/form-to-brevo.yaml'), 'utf-8')
        expect(recipe).toContain('newsletter')
        expect(recipe).toContain('brevo')

        // THEN: Each is wired under its own key, and the Brevo key's name is
        // listed for the operator
        const added = addedLines(WORKSHOP_APP_YAML, await readFile(join(dir, 'app.yaml'), 'utf-8'))
        expect(added).toContain('  - $ref: ./library/connection/brevo.yaml')
        expect(added).toContain('  - $ref: ./library/recipe/form-to-brevo.yaml')
        expect(await readFile(join(dir, '.env.example'), 'utf-8')).toMatch(/^BREVO_API_KEY=$/m)

        // THEN: The automation's references resolve — the config validates, so
        // the recipe names a connection and a form that both exist
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-014: writes a TypeScript fragment, prints the import to paste and leaves app.ts unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.ts': WORKSHOP_APP_TS }, async (dir) => {
        // GIVEN: The workshop configured in TypeScript
        // WHEN: The hero block is installed
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: The fragment is TypeScript, with the provenance header as a
        // line comment — a `#` line would not parse
        expect(result.exitCode).toBe(0)
        const fragment = await readFile(join(dir, 'library/block/hero-centered.ts'), 'utf-8')
        expect(fragment).toMatch(/^\/\/ sovrium-library: block\/hero-centered@\d+\.\d+\.\d+/)
        expect(existsSync(join(dir, 'library/block/hero-centered.yaml'))).toBe(false)

        // THEN: `app.ts` is never edited; the import to paste is printed instead,
        // naming the fragment it imports
        expect(await readFile(join(dir, 'app.ts'), 'utf-8')).toBe(WORKSHOP_APP_TS)
        expect(result.stdout).toMatch(/import .+ from '\.\/library\/block\/hero-centered'/)
        expect(result.stdout).toContain('components')
      })
    }
  )

  test(
    'CLI-LIBRARY-015: writes the fragment and prints the wiring line without editing the config on --no-wire',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: An operator who wires fragments by hand
        // WHEN: The hero block is installed with --no-wire
        const result = await captureCliCommand(
          'library',
          ['add', 'block/hero-centered', '--no-wire'],
          { cwd: dir }
        )

        // THEN: The fragment is written ...
        expect(result.exitCode).toBe(0)
        expect(existsSync(join(dir, 'library/block/hero-centered.yaml'))).toBe(true)

        // THEN: ... the config is not, and the line to add is printed with the
        // key it belongs under
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
        expect(result.stdout).toContain('- $ref: ./library/block/hero-centered.yaml')
        expect(result.stdout).toContain('components')
      })
    }
  )

  test(
    'CLI-LIBRARY-016: does not wire a target key written as a non-empty flow sequence, leaving the config unchanged and printing the line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config whose `components` key is an inline flow sequence that
      // already holds a component — appending a block-style line under it
      // would corrupt the YAML, and rewriting it would re-serialise the
      // operator's own entry
      const flowConfig = `# Atelier Marceau — page d'attente
name: atelier-marceau
components: [{ name: opening-notice, type: container, children: [{ type: text, content: Réouverture le 3 novembre }] }]
pages:
  - name: Accueil
    path: /
    components: []
`
      await withProject({ 'app.yaml': flowConfig }, async (dir) => {
        // WHEN: The hero block is installed
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: The install itself succeeds — the fragment is written ...
        expect(result.exitCode).toBe(0)
        expect(existsSync(join(dir, 'library/block/hero-centered.yaml'))).toBe(true)

        // THEN: ... but Sovrium does not guess at the edit: the config is
        // byte-identical and the line to add by hand is printed
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(flowConfig)
        expect(result.stdout).toContain('$ref: ./library/block/hero-centered.yaml')
        expect(result.stdout).toContain('components')

        // THEN: The untouched config is still the valid config it was
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-017: refuses to install into a config that does not validate before the change, leaving it byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config that is already invalid — a component named with a
      // space and an accent, which is not a kebab-case name
      const invalidConfig = WORKSHOP_APP_YAML.replace(
        '  - name: testimonial-card',
        '  - name: Carte Témoignage'
      )
      await withProject({ 'app.yaml': invalidConfig }, async (dir) => {
        const filesBefore = await listFiles(dir)

        // Positive control: the config really is invalid, so the refusal
        // below is about the config and not about the verb
        const before = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(before.exitCode).toBe(1)

        // WHEN: A block is installed into it
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: Refused — an edit cannot be judged against a config that did
        // not decode in the first place — reporting the existing problem the
        // way `validate` does, at its path
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('kebab-case')
        expect(result.stderr).toContain('components')

        // THEN: Nothing was written; the operator fixes their config first
        expect(await listFiles(dir)).toEqual(filesBefore)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(invalidConfig)
      })
    }
  )

  test(
    'CLI-LIBRARY-018: refuses an unknown entry id by name and points to library search',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop project
        const filesBefore = await listFiles(dir)

        // Positive control: the correctly spelled id is accepted
        const control = await captureCliCommand(
          'library',
          ['add', 'block/hero-centered', '--dry-run'],
          { cwd: dir }
        )
        expect(control.exitCode).toBe(0)

        // WHEN: The id is mistyped (British spelling of "centered")
        const result = await captureCliCommand('library', ['add', 'block/hero-centred'], {
          cwd: dir,
        })

        // THEN: Refused, naming the id it could not find and how to find the
        // right one — and nothing was written
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('block/hero-centred')
        expect(result.stderr).toContain('sovrium library search')
        expect(await listFiles(dir)).toEqual(filesBefore)
      })
    }
  )

  test(
    'CLI-LIBRARY-019: refuses an unknown --kind or --format by name, listing the accepted values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: The catalogue, read from an empty directory
        // Positive control: an accepted kind and an accepted format both work
        const control = await captureCliCommand(
          'library',
          ['list', '--kind', 'recipe', '--format', 'json'],
          { cwd: dir }
        )
        expect(control.exitCode).toBe(0)

        // WHEN: A kind the catalogue does not have is asked for
        const kind = await captureCliCommand('library', ['list', '--kind', 'widget'], {
          cwd: dir,
        })

        // THEN: Refused — silently listing nothing would read as "the library
        // has no such entries" — naming the bad value and the three kinds
        expect(kind.exitCode).toBe(1)
        expect(kind.stderr).toContain('widget')
        for (const accepted of ['block', 'connection', 'recipe']) {
          expect(kind.stderr).toContain(accepted)
        }

        // WHEN: An output format the verb does not produce is asked for
        const format = await captureCliCommand('library', ['list', '--format', 'yaml'], {
          cwd: dir,
        })

        // THEN: Refused rather than silently printing markdown to a tool that
        // will parse it as YAML, naming both accepted formats
        expect(format.exitCode).toBe(1)
        expect(format.stderr).toContain('yaml')
        expect(format.stderr).toContain('md')
        expect(format.stderr).toContain('json')
      })
    }
  )

  test(
    'CLI-LIBRARY-020: refuses an --into path outside the working directory before writing anything',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project `site/` holding a nested app, and a sibling project
      // `outside/` the command has no business writing into
      await withProject(
        { 'site/apps/vitrine/app.yaml': WORKSHOP_APP_YAML, 'outside/app.yaml': WORKSHOP_APP_YAML },
        async (dir) => {
          const site = join(dir, 'site')
          const outside = join(dir, 'outside')

          // Positive control: `--into` a config INSIDE the working directory
          // installs beside that config, not beside the working directory
          const inside = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--into', 'apps/vitrine/app.yaml'],
            { cwd: site }
          )
          expect(inside.exitCode).toBe(0)
          expect(existsSync(join(site, 'apps/vitrine/library/block/hero-centered.yaml'))).toBe(true)

          // WHEN: `--into` climbs out of the working directory
          const escaped = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--into', '../outside/app.yaml'],
            { cwd: site }
          )

          // THEN: Refused, naming the path, before anything is read or written
          expect(escaped.exitCode).toBe(1)
          expect(escaped.stderr).toContain('../outside/app.yaml')
          expect(await listFiles(outside)).toEqual(['app.yaml'])
          expect(await readFile(join(outside, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-021: refuses to install when no config is found, naming sovrium init',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: A directory holding no app config at all
        // Positive control: browsing needs no config, so the verb works here
        const control = await captureCliCommand('library', ['list'], { cwd: dir })
        expect(control.exitCode).toBe(0)

        // WHEN: An install is attempted in a directory with no app config
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: Refused, telling the developer how to get a config — rather
        // than creating a stray `library/` folder that no config references
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('sovrium init')
        expect(await listFiles(dir)).toEqual([])
      })
    }
  )

  test(
    'CLI-LIBRARY-022: lists the tables an entry reads in library show, with the parameter that rebinds each one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: A recipe that fires on new records of one of the operator's
        // tables — it reads a table it never creates
        // WHEN: A developer looks at it before installing
        const result = await captureCliCommand('library', ['show', 'recipe/record-to-slack'], {
          cwd: dir,
        })

        // THEN: The table and the field it reads are listed by their default
        // names, with the --set that points each at the developer's own
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Expects these tables in your config:')
        expect(result.stdout).toMatch(/tasks \(--set table=<your table>\)/)
        expect(result.stdout).toMatch(/title \(single-line-text\) — --set titleField=<your field>/)

        // AND: An entry reading no table says nothing about tables — the section
        // is the entry's declaration, not boilerplate
        const connection = await captureCliCommand('library', ['show', 'connection/qonto'], {
          cwd: dir,
        })
        expect(connection.exitCode).toBe(0)
        expect(connection.stdout).not.toContain('Expects these tables')
      })
    }
  )

  test(
    'CLI-LIBRARY-023: refuses to install an entry whose table the config does not define, naming the table and its fields and writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app, whose only table is `subscribers`, and a
        // recipe reading the table `tasks` by default
        // WHEN: The recipe is installed without rebinding its table
        const result = await captureCliCommand(
          'library',
          ['add', 'recipe/record-to-slack', '--set', 'channel=atelier'],
          { cwd: dir }
        )

        // THEN: Refused before anything is written, naming the missing table,
        // the field it reads with its type, and the --set that rebinds it
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('"tasks"')
        expect(result.stderr).toContain('title (single-line-text)')
        expect(result.stderr).toContain('--set table=')
        expect(await listFiles(dir)).toEqual(['app.yaml'])
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)

        // AND: The same install rebound to the workshop's own table and field
        // goes through — so the refusal is about the table, not the recipe
        const rebound = await captureCliCommand(
          'library',
          [
            'add',
            'recipe/record-to-slack',
            '--set',
            'channel=atelier',
            '--set',
            'table=subscribers',
            '--set',
            'titleField=email',
          ],
          { cwd: dir }
        )
        expect(rebound.exitCode).toBe(0)
        const fragment = await readFile(join(dir, 'library/recipe/record-to-slack.yaml'), 'utf-8')
        expect(fragment).toContain('table: subscribers')
        expect(fragment).toContain('{{trigger.data.record.email}}')
      })
    }
  )

  test(
    'CLI-LIBRARY-024: refuses an entry reading a field its table lacks, naming the field, and rebinding the field installs it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The recipe pointed at the workshop's `subscribers` table, which
        // has an `email` field but no `title`
        // WHEN: It is installed with its field left at the default
        const result = await captureCliCommand(
          'library',
          [
            'add',
            'recipe/record-to-slack',
            '--set',
            'channel=atelier',
            '--set',
            'table=subscribers',
          ],
          { cwd: dir }
        )

        // THEN: Refused, naming the field and the table it is missing from
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('title (single-line-text)')
        expect(result.stderr).toContain('"subscribers"')
        expect(await listFiles(dir)).toEqual(['app.yaml'])

        // AND: Rebound to the field the table has, it installs and the app
        // still validates
        const rebound = await captureCliCommand(
          'library',
          [
            'add',
            'recipe/record-to-slack',
            '--set',
            'channel=atelier',
            '--set',
            'table=subscribers',
            '--set',
            'titleField=email',
          ],
          { cwd: dir }
        )
        expect(rebound.exitCode).toBe(0)
        const validated = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validated.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-025: refuses to install an entry reading a variable the config does not declare, printing the env lines to add and writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML_WITHOUT_ENV }, async (dir) => {
        // GIVEN: The workshop app, which declares no environment variable, and
        // the Qonto connection, whose credentials read QONTO_LOGIN and
        // QONTO_SECRET_KEY
        expect(WORKSHOP_APP_YAML_WITHOUT_ENV).not.toContain('env:')

        // WHEN: The connection is installed, then previewed
        const result = await captureCliCommand('library', ['add', 'connection/qonto'], {
          cwd: dir,
        })
        const preview = await captureCliCommand(
          'library',
          ['add', 'connection/qonto', '--dry-run'],
          { cwd: dir }
        )

        // THEN: Both are refused, naming the variables and the exact lines to add
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain(
          'connection/qonto reads the environment variables QONTO_LOGIN, QONTO_SECRET_KEY, which app.yaml does not declare in env.'
        )
        expect(result.stderr).toContain(`Add to app.yaml:\n\n${QONTO_ENV_LINES}`)
        expect(preview.exitCode).toBe(1)
        expect(preview.stderr).toContain('QONTO_SECRET_KEY')

        // THEN: Nothing was written — no fragment, no `.env.example`, the config
        // byte-identical
        expect(await listFiles(dir)).toEqual(['app.yaml'])
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML_WITHOUT_ENV)

        // AND: Once the app declares them, the same install goes through and the
        // app validates — so the refusal is about the declarations, not the entry
        await writeFile(
          join(dir, 'app.yaml'),
          `${WORKSHOP_APP_YAML_WITHOUT_ENV}env:\n  - key: QONTO_LOGIN\n  - key: QONTO_SECRET_KEY\n`,
          'utf-8'
        )
        const declared = await captureCliCommand('library', ['add', 'connection/qonto'], {
          cwd: dir,
        })
        expect(declared.exitCode).toBe(0)
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-026: installs a block that adds a record together with the form it places, wiring both and writing the form only once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': MEMBERS_APP_YAML }, async (dir) => {
        // GIVEN: A members desk with a `members` table and one form of its own
        expect(MEMBERS_APP_YAML).toContain('name: contact')

        // WHEN: The block that opens a form in a dialog is installed
        const result = await captureCliCommand('library', ['add', 'block/modal-form'], {
          cwd: dir,
        })

        // THEN: It writes the component AND the form it places, each opening
        // with the provenance line
        expect(result.exitCode).toBe(0)
        const block = await readFile(join(dir, 'library/block/modal-form.yaml'), 'utf-8')
        const form = await readFile(join(dir, 'library/form/modal-form.yaml'), 'utf-8')
        expect(block).toMatch(PROVENANCE)
        expect(form).toMatch(PROVENANCE)
        expect(form).toContain('block/modal-form@')

        // THEN: The component places the form with formRef — no page form of
        // its own adds the record
        expect(block).toContain('formRef: modal-form')
        expect(block).not.toContain('operation: create')

        // THEN: The form adds to the members table under the next free id
        expect(form).toMatch(/^id: 2$/m)
        expect(form).toMatch(/^name: modal-form$/m)
        expect(form).toContain('table: members')

        // THEN: The config gains exactly the two lines that wire them
        const after = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(addedLines(MEMBERS_APP_YAML, after)).toEqual([
          '  - $ref: ./library/form/modal-form.yaml',
          '  - $ref: ./library/block/modal-form.yaml',
        ])
        expect((await captureCliCommand('validate', ['app.yaml'], { cwd: dir })).exitCode).toBe(0)

        // WHEN: The same block is installed again
        const again = await captureCliCommand('library', ['add', 'block/modal-form'], {
          cwd: dir,
        })

        // THEN: Nothing changes — the form keeps its id and is not written twice
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain('already installed and wired')
        expect(await readFile(join(dir, 'library/form/modal-form.yaml'), 'utf-8')).toBe(form)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(after)
      })
    }
  )

  test(
    'CLI-LIBRARY-027: wires into a target key written as an empty flow sequence, turning it into a block list and keeping its comment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A fresh config whose `components` key is still the empty inline
      // list a new project starts with, annotated by the operator — the page's
      // own `components: []` sits under a page, not at the root
      const emptyListConfig = `# Atelier Marceau — page d'attente
name: atelier-marceau
components: []  # les blocs de l'atelier
pages:
  - name: Accueil
    path: /
    components: []
`
      await withProject({ 'app.yaml': emptyListConfig }, async (dir) => {
        // WHEN: The hero block is installed
        const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })

        // THEN: The root key loses its empty `[]`, keeps the comment, and holds
        // exactly the one `$ref` line — every other byte, the page's own
        // empty list included, is where it was
        expect(result.exitCode).toBe(0)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(
          emptyListConfig.replace(
            "components: []  # les blocs de l'atelier\n",
            "components:  # les blocs de l'atelier\n  - $ref: ./library/block/hero-centered.yaml\n"
          )
        )

        // THEN: The wired config validates
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────
  // ONE workflow over one workshop project, plus small side projects for the
  // cases whose GIVEN is a different config (TypeScript, flow sequence,
  // invalid, nested, empty, a block shipping a form). Generated from the 27
  // @spec tests above.

  test(
    'CLI-LIBRARY-028: re-adding an unedited fragment with new parameters rewrites it, says which changed, and records them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
        // GIVEN: The password-reset block installed with its sign-in path set,
        // which also installs its requirement with that block's defaults —
        // the reproduction of GitHub issue #154
        const first = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset', '--set', 'signInPath=/connexion'],
          { cwd: dir }
        )
        expect(first.exitCode, first.stderr).toBe(0)
        const installed = await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')
        expect(installed).toMatch(/navigate: \/sign-in$/m)
        const configAfterFirst = await readFile(join(dir, 'app.yaml'), 'utf-8')

        // WHEN: The requirement is added again with another parameter, the file untouched
        const second = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
          { cwd: dir }
        )

        // THEN: It is rewritten with the new parameter — nobody edited it
        expect(second.exitCode, second.stderr).toBe(0)
        expect(second.stderr).not.toContain('edited')
        const rewritten = await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')
        expect(rewritten).toMatch(/navigate: \/$/m)

        // AND: The CLI names the parameter that changed, from and to
        expect(second.stdout).toContain('successPath')
        expect(second.stdout).toContain('/sign-in → /')

        // AND: The provenance records the parameters the file was written with
        expect(rewritten).toMatch(/^# sovrium-library-params: .*successPath=%2F(&|$)/m)

        // AND: The config is not wired a second time
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(configAfterFirst)
      })
    }
  )

  test(
    'CLI-LIBRARY-029: re-adding an edited fragment with new parameters is still refused as an edit, the file kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // A control: telling an untouched file from an edited one must not cost the
      // guarantee CLI-LIBRARY-011 gives: an edit is never overwritten, whatever the
      // parameters asked.
      await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
        // GIVEN: The requirement installed, then edited by hand
        const first = await captureCliCommand('library', ['add', 'block/auth-password-reset'], {
          cwd: dir,
        })
        expect(first.exitCode, first.stderr).toBe(0)
        const edited = (await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).replace(
          'Choose a new password',
          'Choisissez un nouveau mot de passe'
        )
        expect(edited).toContain('Choisissez un nouveau mot de passe')
        await writeFile(join(dir, RESET_NEW_FRAGMENT), edited, 'utf-8')

        // WHEN: It is added again with another parameter
        const second = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
          { cwd: dir }
        )

        // THEN: Refused as an edit, naming the file, which is kept byte for byte
        expect(second.exitCode).toBe(1)
        expect(second.stderr).toContain(RESET_NEW_FRAGMENT)
        expect(second.stderr).toContain('edited')
        expect(await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).toBe(edited)
      })
    }
  )

  test(
    'CLI-LIBRARY-030: --update replaces an edited fragment in place with what this version writes, and names what it replaced',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The hero block installed by an older Sovrium, wired, then edited
      // by hand — the case CLI-LIBRARY-011 refuses without the flag
      const editedFragment = EDITED_HERO_FRAGMENT
      const wiredConfig = HERO_WIRED_APP_YAML
      const version = (await captureCliCommand('--version')).stdout.match(/\d+\.\d+\.\d+/)?.[0]
      expect(version).toBeDefined()

      // The bytes a fresh install of the block writes with this binary — the
      // oracle the replaced file must equal
      let freshFragment = ''
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        const fresh = await captureCliCommand('library', ['add', 'block/hero-centered'], {
          cwd: dir,
        })
        expect(fresh.exitCode, fresh.stderr).toBe(0)
        freshFragment = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
      })
      expect(freshFragment).toMatch(
        new RegExp(`^# sovrium-library: block/hero-centered@${version}$`, 'm')
      )

      await withProject(
        { 'app.yaml': wiredConfig, 'library/block/hero-centered.yaml': editedFragment },
        async (dir) => {
          // WHEN: The block is added again with --update
          const result = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--update'],
            { cwd: dir }
          )

          // THEN: It succeeds and the fragment is exactly what this version writes,
          // its provenance line naming the running version
          expect(result.exitCode, result.stderr).toBe(0)
          const replaced = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
          expect(replaced).toBe(freshFragment)
          expect(replaced).not.toContain('Reliure, dorure et restauration depuis 1987')

          // AND: The CLI says what it replaced — the file, the version it carried,
          // that it had been edited — and the version it now carries
          expect(result.stdout).toContain('Replaced library/block/hero-centered.yaml')
          expect(result.stdout).toContain('block/hero-centered@0.26.0')
          expect(result.stdout).toContain('edited')
          expect(result.stdout).toContain(`@${version}`)

          // AND: The config, already wired, is not wired a second time, and still validates
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(wiredConfig)
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-031: the refusal to overwrite an edited fragment names --update as the way to replace it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An edited hero fragment, installed and wired
      const editedFragment = EDITED_HERO_FRAGMENT
      const wiredConfig = HERO_WIRED_APP_YAML
      await withProject(
        { 'app.yaml': wiredConfig, 'library/block/hero-centered.yaml': editedFragment },
        async (dir) => {
          // WHEN: The block is added again without --update
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })

          // THEN: Still refused, the file named and kept byte for byte
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('library/block/hero-centered.yaml')
          expect(await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')).toBe(
            editedFragment
          )

          // AND: The refusal prints the command that replaces it
          expect(result.stderr).toContain('sovrium library add block/hero-centered --update')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-032: --update keeps the parameters the fragment records, and a --set given with it wins',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
        // GIVEN: The reset screen installed, rewritten with successPath=/ (its
        // header records it), then edited by hand
        const first = await captureCliCommand('library', ['add', 'block/auth-password-reset'], {
          cwd: dir,
        })
        expect(first.exitCode, first.stderr).toBe(0)
        const second = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
          { cwd: dir }
        )
        expect(second.exitCode, second.stderr).toBe(0)
        const edited = (await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).replace(
          'Choose a new password',
          'Choisissez un nouveau mot de passe'
        )
        expect(edited).toContain('Choisissez un nouveau mot de passe')
        await writeFile(join(dir, RESET_NEW_FRAGMENT), edited, 'utf-8')

        // WHEN: It is updated with no --set
        const updated = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset-new', '--update'],
          { cwd: dir }
        )

        // THEN: The edit is gone and the recorded parameter is kept, not reset to its default
        expect(updated.exitCode, updated.stderr).toBe(0)
        const afterUpdate = await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')
        expect(afterUpdate).not.toContain('Choisissez un nouveau mot de passe')
        expect(afterUpdate).toContain('Choose a new password')
        expect(afterUpdate).toMatch(/navigate: \/$/m)
        expect(afterUpdate).toMatch(/^# sovrium-library-params: .*successPath=%2F(&|$)/m)

        // WHEN: It is updated again with another value for that parameter
        const overridden = await captureCliCommand(
          'library',
          ['add', 'block/auth-password-reset-new', '--update', '--set', 'successPath=/merci'],
          { cwd: dir }
        )

        // THEN: The --set value wins and is the one recorded
        expect(overridden.exitCode, overridden.stderr).toBe(0)
        const afterOverride = await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')
        expect(afterOverride).toMatch(/navigate: \/merci$/m)
        expect(afterOverride).toMatch(/^# sovrium-library-params: .*successPath=%2Fmerci(&|$)/m)
      })
    }
  )

  test(
    'CLI-LIBRARY-033: --update --dry-run says which fragment it would replace and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An edited hero fragment, installed and wired
      const editedFragment = EDITED_HERO_FRAGMENT
      const wiredConfig = HERO_WIRED_APP_YAML
      await withProject(
        { 'app.yaml': wiredConfig, 'library/block/hero-centered.yaml': editedFragment },
        async (dir) => {
          const before = await listFiles(dir)

          // WHEN: The update is previewed
          const result = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--update', '--dry-run'],
            { cwd: dir }
          )

          // THEN: It names the fragment it would replace and the version it carries
          expect(result.exitCode, result.stderr).toBe(0)
          expect(result.stdout).toContain('Would replace library/block/hero-centered.yaml')
          expect(result.stdout).toContain('block/hero-centered@0.26.0')

          // AND: Nothing on disk changed
          expect(await listFiles(dir)).toEqual(before)
          expect(await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')).toBe(
            editedFragment
          )
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(wiredConfig)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-034: an installed Brevo operation is addressed under the versioned API root the connection declares',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app, which declares BREVO_API_KEY, and no Brevo
        // connection yet
        // WHEN: The developer installs the Brevo connection, then the operation
        // that reads the account behind the key
        const connection = await captureCliCommand('library', ['add', 'connection/brevo'], {
          cwd: dir,
        })
        expect(connection.exitCode).toBe(0)
        const operation = await captureCliCommand('library', ['add', 'brevo/get-account'], {
          cwd: dir,
        })
        expect(operation.exitCode).toBe(0)

        // THEN: The connection's API root is Brevo's versioned one, since Brevo
        // serves its API under /v3 and answers 404 on the bare host
        const fragment = await readFile(join(dir, 'library/connection/brevo.yaml'), 'utf-8')
        const baseUrl = fragment.match(/^baseUrl: (\S+)$/m)?.[1]
        expect(baseUrl).toBe('https://api.brevo.com/v3')

        // THEN: The installed operation keeps its path relative to that root,
        // so the address it calls is the real endpoint, /v3/account, and the
        // version is not written twice
        const path = fragment.match(/^ {4}path: (\S+)$/m)?.[1]
        expect(path).toBe('/account')
        expect(`${baseUrl}${path}`).toBe('https://api.brevo.com/v3/account')

        // THEN: The config still validates with the corrected connection
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-REGRESSION: a developer can find, preview and install a block, a connection and a recipe into one app, which still validates',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await withProject(
        { 'app.yaml': WORKSHOP_APP_YAML, '.env': 'QONTO_LOGIN=atelier-4821\n' },
        async (dir) => {
          await test.step('CLI-LIBRARY-001: List entries and narrows by kind', async () => {
            const all = await captureCliCommand('library', ['list'], { cwd: dir })
            expect(all.exitCode).toBe(0)
            expect(all.stdout).toContain('block/hero-centered')
            expect(all.stdout).toContain('recipe/form-to-brevo')
            const connections = await captureCliCommand(
              'library',
              ['list', '--kind', 'connection'],
              {
                cwd: dir,
              }
            )
            expect(connections.stdout).toContain('connection/qonto')
            expect(connections.stdout).not.toContain('block/hero-centered')
          })

          await test.step('CLI-LIBRARY-002: Print the catalogue as JSON', async () => {
            const result = await captureCliCommand('library', ['list', '--format', 'json'], {
              cwd: dir,
            })
            const entries = JSON.parse(result.stdout) as ReadonlyArray<{
              readonly id: string
              readonly requires: readonly string[]
              readonly env: readonly string[]
            }>
            const qonto = entries.find((entry) => entry.id === 'connection/qonto')
            expect([...(qonto?.env ?? [])].sort()).toEqual(['QONTO_LOGIN', 'QONTO_SECRET_KEY'])
            const recipe = entries.find((entry) => entry.id === 'recipe/form-to-brevo')
            expect(recipe?.requires).toEqual(['connection/brevo'])
          })

          await test.step('CLI-LIBRARY-003: Search by provider name', async () => {
            const result = await captureCliCommand('library', ['search', 'brevo'], { cwd: dir })
            const ids = result.stdout.match(/[a-z]+\/[a-z0-9-]+/g) ?? []
            expect(ids[0]).toBe('connection/brevo')
            expect(ids).not.toContain('block/hero-centered')
          })

          await test.step('CLI-LIBRARY-004: Show one entry', async () => {
            const result = await captureCliCommand('library', ['show', 'connection/qonto'], {
              cwd: dir,
            })
            expect(result.exitCode).toBe(0)
            expect(result.stdout).toContain('QONTO_SECRET_KEY')
            expect(result.stdout).toMatch(/verified[^\n]*\d{4}-\d{2}-\d{2}/i)
            expect(result.stdout).toContain('sovrium docs library/connection-qonto')
          })

          await test.step('CLI-LIBRARY-005: Preview an install with --dry-run', async () => {
            const filesBefore = await listFiles(dir)
            const result = await captureCliCommand(
              'library',
              ['add', 'connection/qonto', '--dry-run'],
              {
                cwd: dir,
              }
            )
            expect(result.exitCode).toBe(0)
            expect(result.stdout).toContain('- $ref: ./library/connection/qonto.yaml')
            expect(await listFiles(dir)).toEqual(filesBefore)
          })

          await test.step('CLI-LIBRARY-018: Refuse an unknown entry id', async () => {
            const result = await captureCliCommand('library', ['add', 'block/hero-centred'], {
              cwd: dir,
            })
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('block/hero-centred')
            expect(result.stderr).toContain('sovrium library search')
          })

          await test.step('CLI-LIBRARY-019: Refuse an unknown kind or format', async () => {
            const kind = await captureCliCommand('library', ['list', '--kind', 'widget'], {
              cwd: dir,
            })
            expect(kind.exitCode).toBe(1)
            expect(kind.stderr).toContain('connection')
            const format = await captureCliCommand('library', ['list', '--format', 'yaml'], {
              cwd: dir,
            })
            expect(format.exitCode).toBe(1)
            expect(format.stderr).toContain('json')
          })

          await test.step('CLI-LIBRARY-008: Refuse an unknown or missing parameter', async () => {
            const filesBefore = await listFiles(dir)
            const unknown = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--set', 'colour=bordeaux'],
              { cwd: dir }
            )
            expect(unknown.exitCode).toBe(1)
            expect(unknown.stderr).toContain('headline')
            const missing = await captureCliCommand('library', ['add', 'recipe/form-to-brevo'], {
              cwd: dir,
            })
            expect(missing.exitCode).toBe(1)
            expect(missing.stderr).toMatch(/\bform\b/)
            expect(await listFiles(dir)).toEqual(filesBefore)
          })

          await test.step('CLI-LIBRARY-007: Fill a declared parameter with --set', async () => {
            const result = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--set', 'headline=Des reliures faites pour durer'],
              { cwd: dir }
            )
            expect(result.exitCode).toBe(0)
            const fragment = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
            expect(fragment).toContain('Des reliures faites pour durer')
          })

          await test.step('CLI-LIBRARY-006: Install a block with one wired $ref line', async () => {
            const fragment = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
            expect(fragment).toMatch(PROVENANCE)
            expect(fragment).toContain('Des reliures faites pour durer')
            const after = await readFile(join(dir, 'app.yaml'), 'utf-8')
            expect(addedLines(WORKSHOP_APP_YAML, after)).toEqual([HERO_REF_LINE])
            expect(after.split('\n')).toHaveLength(WORKSHOP_APP_YAML.split('\n').length + 1)
          })

          await test.step('CLI-LIBRARY-010: Re-adding the same entry is a no-op', async () => {
            const configBefore = await readFile(join(dir, 'app.yaml'), 'utf-8')
            const result = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--set', 'headline=Des reliures faites pour durer'],
              { cwd: dir }
            )
            expect(result.exitCode).toBe(0)
            expect(result.stdout.toLowerCase()).toContain('already installed')
            expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(configBefore)
          })

          await test.step('CLI-LIBRARY-011: Never overwrite an edited fragment', async () => {
            const path = join(dir, 'library/block/hero-centered.yaml')
            const edited = `${await readFile(path, 'utf-8')}# Relu par Claire le 12 octobre\n`
            await writeFile(path, edited, 'utf-8')
            const result = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--set', 'headline=Des reliures faites pour durer'],
              { cwd: dir }
            )
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('library/block/hero-centered.yaml')
            expect(await readFile(path, 'utf-8')).toBe(edited)
          })

          await test.step('CLI-LIBRARY-012: List secret names in .env.example, never touch .env', async () => {
            const result = await captureCliCommand('library', ['add', 'connection/qonto'], {
              cwd: dir,
            })
            expect(result.exitCode).toBe(0)
            const envExample = await readFile(join(dir, '.env.example'), 'utf-8')
            expect(envExample).toMatch(/^QONTO_LOGIN=$/m)
            expect(envExample).toMatch(/^QONTO_SECRET_KEY=$/m)
            expect(await readFile(join(dir, '.env'), 'utf-8')).toBe('QONTO_LOGIN=atelier-4821\n')
          })

          await test.step('CLI-LIBRARY-013: Install a recipe and the connection it requires', async () => {
            const result = await captureCliCommand(
              'library',
              ['add', 'recipe/form-to-brevo', '--set', 'form=newsletter', '--set', 'listId=7'],
              { cwd: dir }
            )
            expect(result.exitCode).toBe(0)
            const added = addedLines(
              WORKSHOP_APP_YAML,
              await readFile(join(dir, 'app.yaml'), 'utf-8')
            )
            expect(added).toContain('  - $ref: ./library/connection/brevo.yaml')
            expect(added).toContain('  - $ref: ./library/recipe/form-to-brevo.yaml')
            expect(await readFile(join(dir, '.env.example'), 'utf-8')).toMatch(/^BREVO_API_KEY=$/m)
          })

          await test.step('Workflow end: the app with every install still validates', async () => {
            const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
            expect(validation.exitCode).toBe(0)
          })
        }
      )

      await test.step('CLI-LIBRARY-025: Refuse an entry reading an undeclared variable, naming the lines', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML_WITHOUT_ENV }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'connection/qonto'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain(QONTO_ENV_LINES)
          expect(await listFiles(dir)).toEqual(['app.yaml'])
        })
      })

      await test.step('CLI-LIBRARY-026: Install a block together with the form it places', async () => {
        await withProject({ 'app.yaml': MEMBERS_APP_YAML }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/modal-form'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          const form = await readFile(join(dir, 'library/form/modal-form.yaml'), 'utf-8')
          expect(form).toMatch(PROVENANCE)
          expect(form).toMatch(/^id: 2$/m)
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toContain(
            '  - $ref: ./library/form/modal-form.yaml'
          )
          expect((await captureCliCommand('validate', ['app.yaml'], { cwd: dir })).exitCode).toBe(0)
        })
      })

      await test.step('CLI-LIBRARY-027: Wire into an empty flow-sequence key', async () => {
        const emptyListConfig = 'name: atelier-marceau\ncomponents: []\n'
        await withProject({ 'app.yaml': emptyListConfig }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(
            'name: atelier-marceau\ncomponents:\n  - $ref: ./library/block/hero-centered.yaml\n'
          )
          expect((await captureCliCommand('validate', ['app.yaml'], { cwd: dir })).exitCode).toBe(0)
        })
      })

      await test.step('CLI-LIBRARY-009: Refuse a name collision, install with --as', async () => {
        const withOwnHero = WORKSHOP_APP_YAML.replace(
          'components:\n',
          'components:\n  - name: hero-centered\n    type: container\n'
        )
        await withProject({ 'app.yaml': withOwnHero }, async (dir) => {
          const collision = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(collision.exitCode).toBe(1)
          expect(collision.stderr).toContain('--as')
          const renamed = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--as', 'hero-home'],
            { cwd: dir }
          )
          expect(renamed.exitCode).toBe(0)
          expect(await readFile(join(dir, 'library/block/hero-home.yaml'), 'utf-8')).toMatch(
            /^name: hero-home$/m
          )
        })
      })

      await test.step('CLI-LIBRARY-009: A connection installed --as reads its own secrets', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
          const refused = await captureCliCommand(
            'library',
            ['add', 'connection/brevo', '--as', 'brevo-2'],
            { cwd: dir }
          )
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('- key: BREVO_2_API_KEY')
          const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
          await writeFile(
            join(dir, 'app.yaml'),
            config.replace(
              '  - key: BREVO_API_KEY\n',
              '  - key: BREVO_API_KEY\n  - key: BREVO_2_API_KEY\n'
            ),
            'utf-8'
          )
          for (const name of ['brevo', 'brevo-2']) {
            const added = await captureCliCommand(
              'library',
              ['add', 'connection/brevo', ...(name === 'brevo' ? [] : ['--as', name])],
              { cwd: dir }
            )
            expect(added.exitCode, added.stderr).toBe(0)
          }
          expect(await readFile(join(dir, 'library/connection/brevo.yaml'), 'utf-8')).toContain(
            '$env.BREVO_API_KEY'
          )
          const second = await readFile(join(dir, 'library/connection/brevo-2.yaml'), 'utf-8')
          expect(second).toContain('$env.BREVO_2_API_KEY')
          expect(second).not.toContain('$env.BREVO_API_KEY')
          const envExample = await readFile(join(dir, '.env.example'), 'utf-8')
          expect(envExample).toMatch(/^BREVO_API_KEY=$/m)
          expect(envExample).toMatch(/^BREVO_2_API_KEY=$/m)
          expect((await captureCliCommand('validate', ['app.yaml'], { cwd: dir })).exitCode).toBe(0)
        })
      })

      await test.step('CLI-LIBRARY-014: Paste-only install into app.ts', async () => {
        await withProject({ 'app.ts': WORKSHOP_APP_TS }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(existsSync(join(dir, 'library/block/hero-centered.ts'))).toBe(true)
          expect(await readFile(join(dir, 'app.ts'), 'utf-8')).toBe(WORKSHOP_APP_TS)
          expect(result.stdout).toMatch(/import .+ from '\.\/library\/block\/hero-centered'/)
        })
      })

      await test.step('CLI-LIBRARY-015: Write the fragment only with --no-wire', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
          const result = await captureCliCommand(
            'library',
            ['add', 'block/hero-centered', '--no-wire'],
            { cwd: dir }
          )
          expect(result.exitCode).toBe(0)
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
          expect(result.stdout).toContain('- $ref: ./library/block/hero-centered.yaml')
        })
      })

      await test.step('CLI-LIBRARY-016: Leave a non-empty flow-sequence key unwired', async () => {
        const flowConfig =
          'name: atelier-marceau\ncomponents: [{ name: opening-notice, type: container, children: [{ type: text, content: Réouverture le 3 novembre }] }]\n'
        await withProject({ 'app.yaml': flowConfig }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(flowConfig)
          expect(result.stdout).toContain('$ref: ./library/block/hero-centered.yaml')
        })
      })

      await test.step('CLI-LIBRARY-017: Refuse a config that is already invalid', async () => {
        const invalidConfig = WORKSHOP_APP_YAML.replace(
          '  - name: testimonial-card',
          '  - name: Carte Témoignage'
        )
        await withProject({ 'app.yaml': invalidConfig }, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('kebab-case')
          expect(await listFiles(dir)).toEqual(['app.yaml'])
        })
      })

      await test.step('CLI-LIBRARY-020: Refuse an --into path outside the project', async () => {
        await withProject(
          { 'site/app.yaml': WORKSHOP_APP_YAML, 'outside/app.yaml': WORKSHOP_APP_YAML },
          async (dir) => {
            const escaped = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--into', '../outside/app.yaml'],
              { cwd: join(dir, 'site') }
            )
            expect(escaped.exitCode).toBe(1)
            expect(await listFiles(join(dir, 'outside'))).toEqual(['app.yaml'])
          }
        )
      })

      await test.step('CLI-LIBRARY-021: Refuse to install with no config', async () => {
        await withProject({}, async (dir) => {
          const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('sovrium init')
          expect(await listFiles(dir)).toEqual([])
        })
      })

      await test.step('CLI-LIBRARY-022: Show the tables an entry reads', async () => {
        await withProject({}, async (dir) => {
          const result = await captureCliCommand('library', ['show', 'recipe/record-to-slack'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toMatch(/tasks \(--set table=<your table>\)/)
        })
      })

      await test.step('CLI-LIBRARY-023: Refuse an entry whose table is missing', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
          const result = await captureCliCommand(
            'library',
            ['add', 'recipe/record-to-slack', '--set', 'channel=atelier'],
            { cwd: dir }
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('"tasks"')
          expect(await listFiles(dir)).toEqual(['app.yaml'])
        })
      })

      await test.step('CLI-LIBRARY-024: Refuse a missing field, install once rebound', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
          const base = ['add', 'recipe/record-to-slack', '--set', 'channel=atelier']
          const missing = await captureCliCommand(
            'library',
            [...base, '--set', 'table=subscribers'],
            { cwd: dir }
          )
          expect(missing.exitCode).toBe(1)
          expect(missing.stderr).toContain('title (single-line-text)')
          const rebound = await captureCliCommand(
            'library',
            [...base, '--set', 'table=subscribers', '--set', 'titleField=email'],
            { cwd: dir }
          )
          expect(rebound.exitCode).toBe(0)
        })
      })

      await test.step('CLI-LIBRARY-029: Refuse an edited fragment re-added with new parameters', async () => {
        await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
          const first = await captureCliCommand('library', ['add', 'block/auth-password-reset'], {
            cwd: dir,
          })
          expect(first.exitCode, first.stderr).toBe(0)
          const edited = (await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).replace(
            'Choose a new password',
            'Choisissez un nouveau mot de passe'
          )
          await writeFile(join(dir, RESET_NEW_FRAGMENT), edited, 'utf-8')
          const second = await captureCliCommand(
            'library',
            ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
            { cwd: dir }
          )
          expect(second.exitCode).toBe(1)
          expect(second.stderr).toContain(RESET_NEW_FRAGMENT)
          expect(await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).toBe(edited)
        })
      })

      await test.step('CLI-LIBRARY-REGRESSION-2: a developer re-adds an installed block with new parameters and gets the new file — CLI-LIBRARY-028: Rewrite an unedited fragment with the new parameters and say so', async () => {
        await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
          const first = await captureCliCommand(
            'library',
            ['add', 'block/auth-password-reset', '--set', 'signInPath=/connexion'],
            { cwd: dir }
          )
          expect(first.exitCode, first.stderr).toBe(0)
          const second = await captureCliCommand(
            'library',
            ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
            { cwd: dir }
          )
          expect(second.exitCode, second.stderr).toBe(0)
          expect(second.stdout).toContain('/sign-in → /')
          expect(await readFile(join(dir, RESET_NEW_FRAGMENT), 'utf-8')).toMatch(/navigate: \/$/m)
        })
      })

      await test.step('CLI-LIBRARY-031: The edit refusal names --update', async () => {
        await withProject(
          {
            'app.yaml': HERO_WIRED_APP_YAML,
            'library/block/hero-centered.yaml': EDITED_HERO_FRAGMENT,
          },
          async (dir) => {
            const result = await captureCliCommand('library', ['add', 'block/hero-centered'], {
              cwd: dir,
            })
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('sovrium library add block/hero-centered --update')
          }
        )
      })

      await test.step('CLI-LIBRARY-033: Preview the replacement, writing nothing', async () => {
        await withProject(
          {
            'app.yaml': HERO_WIRED_APP_YAML,
            'library/block/hero-centered.yaml': EDITED_HERO_FRAGMENT,
          },
          async (dir) => {
            const result = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--update', '--dry-run'],
              { cwd: dir }
            )
            expect(result.exitCode, result.stderr).toBe(0)
            expect(result.stdout).toContain('Would replace library/block/hero-centered.yaml')
            expect(await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')).toBe(
              EDITED_HERO_FRAGMENT
            )
          }
        )
      })

      await test.step('CLI-LIBRARY-030: Replace the edited fragment in place and say so', async () => {
        await withProject(
          {
            'app.yaml': HERO_WIRED_APP_YAML,
            'library/block/hero-centered.yaml': EDITED_HERO_FRAGMENT,
          },
          async (dir) => {
            const result = await captureCliCommand(
              'library',
              ['add', 'block/hero-centered', '--update'],
              { cwd: dir }
            )
            expect(result.exitCode, result.stderr).toBe(0)
            expect(result.stdout).toContain('Replaced library/block/hero-centered.yaml')
            expect(result.stdout).toContain('block/hero-centered@0.26.0')
            const replaced = await readFile(join(dir, 'library/block/hero-centered.yaml'), 'utf-8')
            expect(replaced).not.toContain('@0.26.0')
            expect(replaced).not.toContain('Reliure, dorure et restauration depuis 1987')
            expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(HERO_WIRED_APP_YAML)
          }
        )
      })

      await test.step('CLI-LIBRARY-032: Keep the recorded parameters, a --set winning', async () => {
        await withProject({ 'app.yaml': SIGN_IN_APP_YAML }, async (dir) => {
          expect(
            (await captureCliCommand('library', ['add', 'block/auth-password-reset'], { cwd: dir }))
              .exitCode
          ).toBe(0)
          expect(
            (
              await captureCliCommand(
                'library',
                ['add', 'block/auth-password-reset-new', '--set', 'successPath=/'],
                { cwd: dir }
              )
            ).exitCode
          ).toBe(0)
          const path = join(dir, RESET_NEW_FRAGMENT)
          await writeFile(
            path,
            (await readFile(path, 'utf-8')).replace(
              'Choose a new password',
              'Choisissez un nouveau mot de passe'
            ),
            'utf-8'
          )
          const updated = await captureCliCommand(
            'library',
            ['add', 'block/auth-password-reset-new', '--update'],
            { cwd: dir }
          )
          expect(updated.exitCode, updated.stderr).toBe(0)
          expect(await readFile(path, 'utf-8')).toMatch(/navigate: \/$/m)
          const overridden = await captureCliCommand(
            'library',
            ['add', 'block/auth-password-reset-new', '--update', '--set', 'successPath=/merci'],
            { cwd: dir }
          )
          expect(overridden.exitCode, overridden.stderr).toBe(0)
          expect(await readFile(path, 'utf-8')).toMatch(/navigate: \/merci$/m)
        })
      })

      await test.step('CLI-LIBRARY-034: Address an installed Brevo operation under the versioned API root', async () => {
        await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
          const connection = await captureCliCommand('library', ['add', 'connection/brevo'], {
            cwd: dir,
          })
          expect(connection.exitCode, connection.stderr).toBe(0)
          const operation = await captureCliCommand('library', ['add', 'brevo/get-account'], {
            cwd: dir,
          })
          expect(operation.exitCode, operation.stderr).toBe(0)
          const fragment = await readFile(join(dir, 'library/connection/brevo.yaml'), 'utf-8')
          const baseUrl = fragment.match(/^baseUrl: (\S+)$/m)?.[1]
          expect(baseUrl).toBe('https://api.brevo.com/v3')
          const path = fragment.match(/^ {4}path: (\S+)$/m)?.[1]
          expect(`${baseUrl}${path}`).toBe('https://api.brevo.com/v3/account')
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode).toBe(0)
        })
      })
    }
  )
})
