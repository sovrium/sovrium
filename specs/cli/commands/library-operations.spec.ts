/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for installing the endpoints of a service one by one —
 * `sovrium library add <provider>/<operation>`, `--tag`, `--all`, and finding
 * them with `library search` / `library show` and the manual.
 *
 * Source: docs/user-stories/as-developer/cli/commands/library-operations.md
 * User Story: US-CLI-COMMANDS-LIBRARY-OPERATIONS
 *
 * THE SETS THESE SPECS NAME are real ones the binary ships, generated from the
 * vendors' own API descriptions:
 *
 *   - `lemlist` — 157 operations; its `campaigns` group holds 16, among them
 *     `get-campaigns` (GET /campaigns) and `post-campaigns-campaign-id-pause`,
 *     and `get-contacts` (GET /contacts) sits in another group.
 *   - `lucca` — 51 operations, the smallest set, and still above the 50 that
 *     `--all` installs without confirmation.
 *
 * WHERE AN OPERATION LANDS. In the connection's own fragment,
 * `library/connection/<provider>.yaml`, under `operations`. The specs read
 * that file's bytes: the config gains no line, so an implementation writing
 * the operation anywhere else fails here even if the app still validates.
 *
 * EVERY REFUSAL CARRIES A POSITIVE CONTROL, as in `library.spec.ts`: an
 * unknown id exits 1 on its own, so "exits 1" alone proves nothing.
 */

/**
 * A workshop app with no connection yet, declaring the variables the Lemlist
 * and Lucca connections read: a config may reference only what it declares.
 */
const WORKSHOP_APP_YAML = `# Atelier Marceau — site de l'atelier de reliure
name: atelier-marceau
env:
  - key: LEMLIST_API_KEY
  - key: LUCCA_CLIENT_ID
  - key: LUCCA_CLIENT_SECRET
  - key: LUCCA_BASE_URL
`

const LEMLIST_FRAGMENT = 'library/connection/lemlist.yaml'
const LUCCA_FRAGMENT = 'library/connection/lucca.yaml'

/** Create a throwaway project holding the given files, run `fn`, clean up. */
async function withProject(
  files: Readonly<Record<string, string>>,
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-ops-'))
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

/** The operation names a connection fragment declares, in file order. */
function operationNames(fragment: string): readonly string[] {
  const section = fragment.split(/^operations:\s*$/m)[1] ?? ''
  return [...section.matchAll(/^ {2}- name: (\S+)\s*$/gm)].map((match) => match[1] ?? '')
}

test.describe('US-CLI-COMMANDS-LIBRARY-OPERATIONS: Install Individual Service Operations', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    "CLI-LIBRARY-OPS-001: installs the provider's connection and writes the operation into its fragment when the config has no such connection",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: A workshop app that has no lemlist connection yet
        // WHEN: The developer installs one lemlist endpoint
        const result = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
          cwd: dir,
        })

        // THEN: The lemlist connection is installed and wired once
        expect(result.exitCode).toBe(0)
        const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(config).toContain('- $ref: ./library/connection/lemlist.yaml')

        // AND: The endpoint is declared in the connection's own fragment, with
        // the method and path the vendor's API description gives it
        const fragment = await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')
        expect(operationNames(fragment)).toEqual(['get-campaigns'])
        expect(fragment).toMatch(/method: GET/)
        expect(fragment).toMatch(/path: \/campaigns/)

        // AND: The connection's secret is named for the operator
        expect(await readFile(join(dir, '.env.example'), 'utf-8')).toContain('LEMLIST_API_KEY')

        // AND: The app still validates
        const validated = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validated.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-002: appends a second operation to an installed connection fragment, leaving the operations already there in place',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app with lemlist installed and one endpoint on it
        const first = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
          cwd: dir,
        })
        expect(first.exitCode).toBe(0)
        const configBefore = await readFile(join(dir, 'app.yaml'), 'utf-8')

        // WHEN: A second endpoint of the same service is installed
        const second = await captureCliCommand('library', ['add', 'lemlist/get-contacts'], {
          cwd: dir,
        })

        // THEN: It is appended after the first, which is still there
        expect(second.exitCode).toBe(0)
        const fragment = await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')
        expect(operationNames(fragment)).toEqual(['get-campaigns', 'get-contacts'])

        // AND: The config is untouched — the connection was already wired
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(configBefore)

        // AND: The app still validates with both endpoints declared
        const validated = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validated.exitCode).toBe(0)
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-003: changes nothing when the operation is already declared identically',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: lemlist installed with get-campaigns
        const first = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
          cwd: dir,
        })
        expect(first.exitCode).toBe(0)
        const fragmentBefore = await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')
        const configBefore = await readFile(join(dir, 'app.yaml'), 'utf-8')

        // WHEN: The same endpoint is installed again
        const again = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
          cwd: dir,
        })

        // THEN: Nothing changes, the command succeeds and says so
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toMatch(/already/i)
        expect(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')).toBe(fragmentBefore)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(configBefore)
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-004: never rewrites a connection fragment the operator edited, printing the operation to paste instead',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: lemlist installed, then its fragment edited by the operator —
        // a comment explaining which account the key belongs to
        const installed = await captureCliCommand('library', ['add', 'connection/lemlist'], {
          cwd: dir,
        })
        expect(installed.exitCode).toBe(0)
        const edited = `${await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')}# Clé du compte prospection de Camille\n`
        await writeFile(join(dir, LEMLIST_FRAGMENT), edited, 'utf-8')

        // WHEN: An endpoint is installed onto that connection
        const result = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
          cwd: dir,
        })

        // THEN: The edited fragment is left byte-identical
        expect(result.exitCode).toBe(0)
        expect(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')).toBe(edited)

        // AND: The operation is printed, ready to paste under `operations`
        expect(result.stdout).toContain('operations')
        expect(result.stdout).toContain('name: get-campaigns')
        expect(result.stdout).toContain('path: /campaigns')
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-005: refuses an unknown provider or an unknown operation by name, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app
        // Positive control: a real operation id is accepted (previewed only)
        const control = await captureCliCommand(
          'library',
          ['add', 'lemlist/get-campaigns', '--dry-run'],
          { cwd: dir }
        )
        expect(control.exitCode).toBe(0)

        // WHEN: A provider that ships no operations is named
        const provider = await captureCliCommand('library', ['add', 'acme/list-widgets'], {
          cwd: dir,
        })

        // THEN: Refused by name, listing the providers that do ship operations
        expect(provider.exitCode).toBe(1)
        expect(provider.stderr).toContain('acme')
        expect(provider.stderr).toContain('lemlist')

        // WHEN: An operation lemlist does not have is named
        const operation = await captureCliCommand('library', ['add', 'lemlist/get-unicorns'], {
          cwd: dir,
        })

        // THEN: Refused by name, pointing at the search that finds the right one
        expect(operation.exitCode).toBe(1)
        expect(operation.stderr).toContain('get-unicorns')
        expect(operation.stderr).toContain('sovrium library search lemlist')

        // AND: Nothing was written by any of the three runs
        expect(await listFiles(dir)).toEqual(['app.yaml'])
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-006: installs every operation of one group with --tag, and only that group',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app, and lemlist's `campaigns` group of 16 endpoints
        // WHEN: The developer installs the group
        const result = await captureCliCommand(
          'library',
          ['add', 'lemlist', '--tag', 'campaigns'],
          {
            cwd: dir,
          }
        )

        // THEN: The sixteen campaign endpoints are declared on the connection
        expect(result.exitCode).toBe(0)
        const names = operationNames(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8'))
        expect(names).toHaveLength(16)
        expect(names).toContain('get-campaigns')
        expect(names).toContain('post-campaigns-campaign-id-pause')

        // AND: No endpoint of another group came with them
        expect(names).not.toContain('get-contacts')

        // AND: An unknown group is refused by name, listing the real ones
        const unknown = await captureCliCommand(
          'library',
          ['add', 'lemlist', '--tag', 'unicorns'],
          {
            cwd: dir,
          }
        )
        expect(unknown.exitCode).toBe(1)
        expect(unknown.stderr).toContain('unicorns')
        expect(unknown.stderr).toContain('campaigns')
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-007: refuses --all above 50 operations without --yes, naming the count, and installs them all with --yes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app, and Lucca's set of 51 operations
        // WHEN: The developer asks for all of them without confirming
        const unconfirmed = await captureCliCommand('library', ['add', 'lucca', '--all'], {
          cwd: dir,
        })

        // THEN: Refused, naming the count and the flag that confirms it
        expect(unconfirmed.exitCode).toBe(1)
        expect(unconfirmed.stderr).toContain('51')
        expect(unconfirmed.stderr).toContain('--yes')
        expect(await listFiles(dir)).toEqual(['app.yaml'])

        // WHEN: The developer confirms
        const confirmed = await captureCliCommand('library', ['add', 'lucca', '--all', '--yes'], {
          cwd: dir,
        })

        // THEN: All 51 operations are declared on the Lucca connection
        expect(confirmed.exitCode).toBe(0)
        const names = operationNames(await readFile(join(dir, LUCCA_FRAGMENT), 'utf-8'))
        expect(names).toHaveLength(51)
        expect(new Set(names).size).toBe(51)
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-008: prints the operations an install would add with --dry-run and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        // GIVEN: The workshop app
        // WHEN: The developer previews installing the campaigns group
        const result = await captureCliCommand(
          'library',
          ['add', 'lemlist', '--tag', 'campaigns', '--dry-run'],
          { cwd: dir }
        )

        // THEN: The preview names the fragment, the connection it installs and
        // the operations it would add
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain(LEMLIST_FRAGMENT)
        expect(result.stdout).toContain('get-campaigns')
        expect(result.stdout).toContain('post-campaigns-campaign-id-pause')

        // AND: Nothing is written
        expect(await listFiles(dir)).toEqual(['app.yaml'])
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toBe(WORKSHOP_APP_YAML)
      })
    }
  )

  test(
    'CLI-LIBRARY-OPS-009: lists matching operations in library search grouped by provider, at most 20 unless --limit says otherwise',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: The operation sets compiled into the binary, where "campaign"
        // matches far more than 20 endpoints across lemlist, Brevo and others
        // WHEN: A developer searches for it
        const result = await captureCliCommand('library', ['search', 'campaign'], { cwd: dir })

        // THEN: Installable operation ids are listed, lemlist's among them
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('lemlist/get-campaigns')
        const ids = result.stdout.match(/\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/g) ?? []
        expect(ids.length).toBeGreaterThan(10)
        expect(ids.length).toBeLessThanOrEqual(20)

        // AND: They are grouped under the provider they belong to
        expect(result.stdout).toMatch(/^#* ?lemlist\b/im)

        // WHEN: The developer asks for three
        const limited = await captureCliCommand('library', ['search', 'campaign', '--limit', '3'], {
          cwd: dir,
        })

        // THEN: At most three ids are printed
        expect(limited.exitCode).toBe(0)
        const limitedIds = limited.stdout.match(/\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/g) ?? []
        expect(limitedIds.length).toBeGreaterThanOrEqual(1)
        expect(limitedIds.length).toBeLessThanOrEqual(3)
      })
    }
  )

  test(
    "CLI-LIBRARY-OPS-010: prints one operation's method, path, parameters and documentation link in library show",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      await withProject({}, async (dir) => {
        // GIVEN: lemlist's get-campaigns endpoint, which filters campaigns by
        // a `status` query parameter
        // WHEN: A developer looks at it before installing
        const result = await captureCliCommand('library', ['show', 'lemlist/get-campaigns'], {
          cwd: dir,
        })

        // THEN: Its method and path, a parameter with where it goes, the
        // vendor's documentation and the install command are printed
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('GET')
        expect(result.stdout).toContain('/campaigns')
        expect(result.stdout).toMatch(/status.*query/)
        expect(result.stdout).toMatch(/https:\/\/\S*lemlist/)
        expect(result.stdout).toContain('sovrium library add lemlist/get-campaigns')
      })
    }
  )

  test(
    "CLI-LIBRARY-OPS-011: carries the provider's operations, grouped by tag, in its connection's manual article",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The lemlist connection's article in the manual
      // WHEN: A developer reads it
      const result = await captureCliCommand('docs', ['library/connection-lemlist'])

      // THEN: It carries an Operations section, a heading per group, and a row
      // per operation with its method and path
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toMatch(/^#+ Operations/m)
      expect(result.stdout).toMatch(/^#+ .*campaigns/m)
      expect(result.stdout).toMatch(/get-campaigns.*GET.*\/campaigns/)
      expect(result.stdout).toMatch(/get-contacts.*GET.*\/contacts/)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-OPS-REGRESSION: a developer finds an endpoint of a service, installs it and its group into a connection, and the app still validates',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await withProject({ 'app.yaml': WORKSHOP_APP_YAML }, async (dir) => {
        await test.step('CLI-LIBRARY-OPS-009: Search for an endpoint', async () => {
          const result = await captureCliCommand('library', ['search', 'campaign'], { cwd: dir })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('lemlist/get-campaigns')
        })

        await test.step('CLI-LIBRARY-OPS-010: Show it before installing', async () => {
          const result = await captureCliCommand('library', ['show', 'lemlist/get-campaigns'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('/campaigns')
        })

        await test.step('CLI-LIBRARY-OPS-011: Read the provider article', async () => {
          const result = await captureCliCommand('docs', ['library/connection-lemlist'])
          expect(result.stdout).toMatch(/^#+ Operations/m)
        })

        await test.step('CLI-LIBRARY-OPS-005: Refuse an unknown operation', async () => {
          const result = await captureCliCommand('library', ['add', 'lemlist/get-unicorns'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(await listFiles(dir)).toEqual(['app.yaml'])
        })

        await test.step('CLI-LIBRARY-OPS-008: Preview the group', async () => {
          const result = await captureCliCommand(
            'library',
            ['add', 'lemlist', '--tag', 'campaigns', '--dry-run'],
            { cwd: dir }
          )
          expect(result.exitCode).toBe(0)
          expect(await listFiles(dir)).toEqual(['app.yaml'])
        })

        await test.step('CLI-LIBRARY-OPS-001: Install one endpoint with its connection', async () => {
          const result = await captureCliCommand('library', ['add', 'lemlist/get-contacts'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(operationNames(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8'))).toEqual([
            'get-contacts',
          ])
        })

        await test.step('CLI-LIBRARY-OPS-006: Install a group', async () => {
          const result = await captureCliCommand(
            'library',
            ['add', 'lemlist', '--tag', 'campaigns'],
            { cwd: dir }
          )
          expect(result.exitCode).toBe(0)
        })

        await test.step('CLI-LIBRARY-OPS-002: The earlier endpoint stays, the group follows it', async () => {
          const names = operationNames(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8'))
          expect(names[0]).toBe('get-contacts')
          expect(names).toHaveLength(17)
        })

        await test.step('CLI-LIBRARY-OPS-003: Re-adding an endpoint is a no-op', async () => {
          const before = await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')
          const result = await captureCliCommand('library', ['add', 'lemlist/get-campaigns'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')).toBe(before)
        })

        await test.step('CLI-LIBRARY-OPS-004: An edited fragment is printed to, not rewritten', async () => {
          const edited = `${await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')}# Clé du compte prospection\n`
          await writeFile(join(dir, LEMLIST_FRAGMENT), edited, 'utf-8')
          const result = await captureCliCommand('library', ['add', 'lemlist/get-activities'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(0)
          expect(await readFile(join(dir, LEMLIST_FRAGMENT), 'utf-8')).toBe(edited)
        })

        await test.step('CLI-LIBRARY-OPS-007: --all asks for confirmation above 50', async () => {
          const result = await captureCliCommand('library', ['add', 'lucca', '--all'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('51')
        })

        await test.step('Workflow end: the app still validates', async () => {
          const result = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(result.exitCode).toBe(0)
        })
      })
    }
  )
})
