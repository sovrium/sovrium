/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'

/**
 * E2E Tests for access grants seeded by `sovrium seed`
 *
 * User Story: US-CLI-SEEDING-GRANTS
 * Schema: src/domain/models/seed/seed-users.ts (`grants`)
 *
 * A client portal lists `projects` in `auth.scopeTables`: who sees which project
 * is decided by grants. Seeding the accounts and the projects without the
 * grants seeds a portal in which every client sees nothing, so the grants are
 * part of the data set — written in `seed/users.yaml`, beside the account they
 * belong to, naming projects by the same `@projects.<key>` references the
 * table files use.
 *
 * Every spec runs the real `sovrium seed` against a zero-config SQLite file,
 * then serves the app from that file where it needs a client to sign in.
 */

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly env: Record<string, string>
  readonly db: SqliteTestManager
}

/**
 * The portal: `projects` is scoped and readable only through a grant, `notes`
 * is an ordinary table, and `clients` is a table no grant may cover.
 */
const PORTAL_CONFIG = `name: quayside-portal
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: client
  scopeTables:
    - projects
tables:
  - id: 1
    name: projects
    fields:
      - id: 1
        name: name
        type: single-line-text
        unique: true
    permissions:
      read: [admin, client]
    rowLevelPermissions:
      read:
        when:
          field: id
          operator: in
          value: $currentUser.assignments.projects
  - id: 2
    name: notes
    fields:
      - id: 1
        name: body
        type: single-line-text
  - id: 3
    name: clients
    fields:
      - id: 1
        name: name
        type: single-line-text
`

/** Three projects; Nadia will be granted the first two. */
const SEED_PROJECTS = `mergeOn: [name]
records:
  - key: harbour-refit
    fields:
      name: Harbour refit
  - key: quay-lighting
    fields:
      name: Quayside lighting
  - key: slipway
    fields:
      name: Slipway survey
`

const SEED_NOTES = `mergeOn: [body]
records:
  - key: kickoff
    fields:
      body: Kick-off on the quay, Monday 9:00
`

const SEED_CLIENTS = `mergeOn: [name]
records:
  - key: quayside
    fields:
      name: Quayside Group
`

const NADIA_PASSWORD = 'Quayside-Client-2026!'

/** Margot runs the portal; Nadia is a client granted two projects. */
const usersWithGrants = (grants: string): string => `users:
  - email: margot@harbourworks.example
    name: Margot Lefèvre
    role: admin
    password: 'Harbour-Works-Admin-42'
  - email: nadia@quayside.example
    name: Nadia Benali
    role: member
    password: '${NADIA_PASSWORD}'
    grants:
${grants}`

const NADIA_GRANTS = `      - table: projects
        records: ['@projects.harbour-refit', '@projects.quay-lighting']
        role: client
`

const AUTH_ENV: Readonly<Record<string, string>> = {
  AUTH_SECRET: 'seed-grants-spec-auth-secret-at-least-16-chars',
}

const makeWorkspace = async (files: Readonly<Record<string, string>>): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-grants-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, PORTAL_CONFIG, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await Promise.all(
    Object.entries(files).map(([name, content]) =>
      writeFile(join(dir, 'seed', name), content, 'utf-8')
    )
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    dataDir,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir, ...AUTH_ENV },
    db: new SqliteTestManager(dbPath),
  }
}

const teardown = async (ws: Workspace): Promise<void> => {
  await rm(ws.dir, { recursive: true, force: true })
}

const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env, timeout: 60_000 })

const rows = async (ws: Workspace, sql: string): Promise<readonly Record<string, unknown>[]> =>
  (await ws.db.executeQuery(sql)).rows as Record<string, unknown>[]

/** Every grant in the workspace, by account email, with its record ids read back as names. */
const grantsByEmail = async (
  ws: Workspace
): Promise<readonly { email: string; table: string; projects: string[]; role: string }[]> => {
  const grants = await rows(
    ws,
    `SELECT u.email AS email, g.table_slug AS table_slug, g.record_ids AS record_ids, g.role AS role
       FROM system_user_access g JOIN auth_user u ON u.id = g.user_id
      ORDER BY u.email, g.table_slug`
  )
  const projects = await rows(ws, 'SELECT id, name FROM projects')
  const nameOf = new Map(projects.map((project) => [String(project.id), String(project.name)]))
  return grants.map((grant) => ({
    email: String(grant.email),
    table: String(grant.table_slug),
    projects: (JSON.parse(String(grant.record_ids)) as string[])
      .map((id) => nameOf.get(id) ?? `<unknown ${id}>`)
      .toSorted(),
    role: String(grant.role),
  }))
}

/** Rows of a table, or none when the table was never created because the run was refused. */
const countOrNone = async (ws: Workspace, table: string): Promise<number> =>
  (await rows(ws, `SELECT COUNT(*) AS n FROM ${table}`).catch(() => [{ n: 0 }]))[0]?.n as number

test.describe('US-CLI-SEEDING-GRANTS: Seed access grants', () => {
  test(
    'CLI-SEED-GRANT-001: an account seeded with grants reads exactly the records they name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: three projects, and Nadia granted the refit and the lighting project
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(NADIA_GRANTS),
        'projects.yaml': SEED_PROJECTS,
        'notes.yaml': SEED_NOTES,
        'clients.yaml': SEED_CLIENTS,
      })
      try {
        // WHEN: the operator seeds the portal
        const { stderr, exitCode } = await seed(ws)

        // THEN: the run succeeds, and Nadia holds one grant naming those two
        // projects by the ids the database gave them
        expect(stderr).toBe('')
        expect(exitCode).toBe(0)
        expect(await grantsByEmail(ws)).toEqual([
          {
            email: 'nadia@quayside.example',
            table: 'projects',
            projects: ['Harbour refit', 'Quayside lighting'],
            role: 'client',
          },
        ])

        // AND: signed in on the served portal, Nadia lists exactly those two
        // projects — the grant means what it says, not merely that a row exists
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.dataDir,
          env: ws.env,
        })
        try {
          const signedIn = await fetch(`${server.url}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: server.url },
            body: JSON.stringify({ email: 'nadia@quayside.example', password: NADIA_PASSWORD }),
          })
          expect(signedIn.status).toBe(200)
          const cookie = signedIn.headers.getSetCookie().join('; ')
          const listed = await fetch(`${server.url}/api/tables/projects/records`, {
            headers: { Cookie: cookie },
          })
          expect(listed.status).toBe(200)
          const { records } = (await listed.json()) as {
            records: ReadonlyArray<{ fields: { name?: string } }>
          }
          expect(records.map((record) => record.fields.name).toSorted()).toEqual([
            'Harbour refit',
            'Quayside lighting',
          ])
        } finally {
          await server.cleanup()
        }
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-002: a grant naming a record no seed file defines is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: Nadia's grant names `@projects.harbour-refti` — a misspelling of
      // a key the projects file defines
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refti']
        role: client
`),
        'projects.yaml': SEED_PROJECTS,
      })
      try {
        // WHEN: the operator seeds the portal
        const { stderr, exitCode } = await seed(ws)

        // THEN: it refuses, naming the accounts file, the account and the reference
        expect(exitCode).toBe(1)
        expect(stderr).toContain('users.yaml')
        expect(stderr).toContain('nadia@quayside.example')
        expect(stderr).toContain('@projects.harbour-refti')

        // AND: nothing was written — no account, no project, no grant
        expect(await countOrNone(ws, 'auth_user')).toBe(0)
        expect(await countOrNone(ws, 'projects')).toBe(0)
        expect(await countOrNone(ws, 'system_user_access')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-003: a grant over a table that is not a scope table, or under a role the app does not declare, is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      for (const [grant, named] of [
        [
          `      - table: clients
        records: ['@clients.quayside']
        role: client
`,
          'clients',
        ],
        [
          `      - table: projects
        records: ['@projects.harbour-refit']
        role: partner
`,
          'partner',
        ],
      ] as const) {
        // GIVEN: Nadia's grant covers `clients`, which `auth.scopeTables` does
        // not list — or names the role `partner`, which `auth.roles` does not declare
        const ws = await makeWorkspace({
          'users.yaml': usersWithGrants(grant),
          'projects.yaml': SEED_PROJECTS,
          'clients.yaml': SEED_CLIENTS,
        })
        try {
          // WHEN: the operator seeds the portal
          const { stderr, exitCode } = await seed(ws)

          // THEN: it refuses, naming the account and what is wrong with the grant
          expect(exitCode).toBe(1)
          expect(stderr).toContain('nadia@quayside.example')
          expect(stderr).toContain(named)

          // AND: nothing was written
          expect(await countOrNone(ws, 'auth_user')).toBe(0)
          expect(await countOrNone(ws, 'system_user_access')).toBe(0)
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    'CLI-SEED-GRANT-004: seeding again in upsert mode leaves each grant once, naming the same records',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: the portal seeded once with Nadia's grant
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(NADIA_GRANTS),
        'projects.yaml': SEED_PROJECTS,
      })
      try {
        const first = await seed(ws)
        expect(first.exitCode).toBe(0)
        const once = await grantsByEmail(ws)
        expect(once).toHaveLength(1)

        // WHEN: the operator replays the data set over it — the nightly reset of a demo
        const again = await seed(ws, ['--mode', 'upsert'])

        // THEN: the replay succeeds and Nadia still holds one grant over the same
        // two projects — not a second copy of it
        expect(again.stderr).toBe('')
        expect(again.exitCode).toBe(0)
        expect(await grantsByEmail(ws)).toEqual(once)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-005: a run restricted to other tables writes no grant over a table it does not seed, and is not refused for it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: Nadia's grant over projects, and a run restricted to the notes
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(NADIA_GRANTS),
        'projects.yaml': SEED_PROJECTS,
        'notes.yaml': SEED_NOTES,
      })
      try {
        // WHEN: the operator seeds only the notes
        const { stderr, exitCode } = await seed(ws, ['--table', 'notes'])

        // THEN: the run succeeds — the grant's references point into a table this
        // run does not seed, which is not an error — and writes the accounts and
        // the notes, but no grant and no project
        expect(stderr).toBe('')
        expect(exitCode).toBe(0)
        expect(await countOrNone(ws, 'notes')).toBe(1)
        expect(
          (await rows(ws, 'SELECT email FROM auth_user ORDER BY email')).map((row) => row.email)
        ).toEqual(['margot@harbourworks.example', 'nadia@quayside.example'])
        expect(await countOrNone(ws, 'projects')).toBe(0)
        expect(await countOrNone(ws, 'system_user_access')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-006: several grant entries of one account with the same table and role combine into one grant naming every record they list',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: Nadia's roster written one line per project, as an export from
      // another tool writes it — two entries over projects, both as a client
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refit']
        role: client
      - table: projects
        records: ['@projects.quay-lighting']
        role: client
`),
        'projects.yaml': SEED_PROJECTS,
      })
      try {
        // WHEN: the operator seeds the portal
        const first = await seed(ws)

        // THEN: the run succeeds, and Nadia holds ONE grant naming both projects —
        // the second entry did not replace the first
        expect(first.stderr).toBe('')
        expect(first.exitCode).toBe(0)
        const combined = [
          {
            email: 'nadia@quayside.example',
            table: 'projects',
            projects: ['Harbour refit', 'Quayside lighting'],
            role: 'client',
          },
        ]
        expect(await grantsByEmail(ws)).toEqual(combined)

        // WHEN: the same data set is replayed — the nightly reset of a demo
        const again = await seed(ws, ['--mode', 'upsert'])

        // THEN: the replay keeps exactly that one grant over the two projects
        expect(again.stderr).toBe('')
        expect(again.exitCode).toBe(0)
        expect(await grantsByEmail(ws)).toEqual(combined)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-007: a grant naming a record that is in the trash is refused, naming the account and the reference, and the grant already held is left as it was',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: the portal seeded once — Nadia holds the refit and the lighting
      // project — and the slipway survey then moved to the trash
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(NADIA_GRANTS),
        'projects.yaml': SEED_PROJECTS,
      })
      try {
        const first = await seed(ws)
        expect(first.exitCode).toBe(0)
        const held = await grantsByEmail(ws)
        expect(held).toEqual([
          {
            email: 'nadia@quayside.example',
            table: 'projects',
            projects: ['Harbour refit', 'Quayside lighting'],
            role: 'client',
          },
        ])
        await ws.db.executeQuery(
          "UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE name = 'Slipway survey'"
        )

        // AND: the accounts file now grants Nadia the refit and the slipway survey
        await writeFile(
          join(ws.dir, 'seed', 'users.yaml'),
          usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refit', '@projects.slipway']
        role: client
`),
          'utf-8'
        )

        // WHEN: the operator seeds again — the projects already hold rows, so
        // the default mode leaves them alone and the references are looked up
        const again = await seed(ws)

        // THEN: it refuses, naming the account, the reference and the trash
        expect(again.exitCode).toBe(1)
        expect(again.stderr).toContain('nadia@quayside.example')
        expect(again.stderr).toContain('@projects.slipway')
        expect(again.stderr).toContain('trash')

        // AND: the grant Nadia held is left as it was — the record in the trash
        // was not granted, and the refit and the lighting project were not dropped
        expect(await grantsByEmail(ws)).toEqual(held)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-GRANT-REGRESSION: an operator seeds a client portal whose clients see exactly the projects granted to them',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      const ws = await makeWorkspace({
        'users.yaml': usersWithGrants(NADIA_GRANTS),
        'projects.yaml': SEED_PROJECTS,
        'notes.yaml': SEED_NOTES,
        'clients.yaml': SEED_CLIENTS,
      })
      try {
        await test.step('CLI-SEED-GRANT-005: a run restricted to the notes writes no grant', async () => {
          const { exitCode } = await seed(ws, ['--table', 'notes'])
          expect(exitCode).toBe(0)
          expect(await countOrNone(ws, 'system_user_access')).toBe(0)
        })

        await test.step('CLI-SEED-GRANT-001: a full run grants Nadia the two projects', async () => {
          const { stderr, exitCode } = await seed(ws)
          expect(stderr).toBe('')
          expect(exitCode).toBe(0)
          expect(await grantsByEmail(ws)).toEqual([
            {
              email: 'nadia@quayside.example',
              table: 'projects',
              projects: ['Harbour refit', 'Quayside lighting'],
              role: 'client',
            },
          ])
        })

        await test.step('CLI-SEED-GRANT-004: an upsert replay keeps the one grant', async () => {
          const before = await grantsByEmail(ws)
          const { exitCode } = await seed(ws, ['--mode', 'upsert'])
          expect(exitCode).toBe(0)
          expect(await grantsByEmail(ws)).toEqual(before)
        })

        await test.step('CLI-SEED-GRANT-006: entries with the same table and role combine into the one grant', async () => {
          const before = await grantsByEmail(ws)
          await writeFile(
            join(ws.dir, 'seed', 'users.yaml'),
            usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refit']
        role: client
      - table: projects
        records: ['@projects.quay-lighting']
        role: client
`),
            'utf-8'
          )
          const { stderr, exitCode } = await seed(ws, ['--mode', 'upsert'])
          expect(stderr).toBe('')
          expect(exitCode).toBe(0)
          expect(await grantsByEmail(ws)).toEqual(before)
        })

        await test.step('CLI-SEED-GRANT-002: a misspelt record reference is refused', async () => {
          await writeFile(
            join(ws.dir, 'seed', 'users.yaml'),
            usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refti']
        role: client
`),
            'utf-8'
          )
          const { stderr, exitCode } = await seed(ws, ['--mode', 'upsert'])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('@projects.harbour-refti')
        })

        await test.step('CLI-SEED-GRANT-003: a grant under an undeclared role is refused', async () => {
          await writeFile(
            join(ws.dir, 'seed', 'users.yaml'),
            usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refit']
        role: partner
`),
            'utf-8'
          )
          const { stderr, exitCode } = await seed(ws, ['--mode', 'upsert'])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('partner')
          // The refused runs changed nothing: the grant seeded above is intact
          expect(await grantsByEmail(ws)).toHaveLength(1)
        })

        await test.step('CLI-SEED-GRANT-007: a grant naming a record in the trash is refused, the grant held left as it was', async () => {
          const held = await grantsByEmail(ws)
          await ws.db.executeQuery(
            "UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE name = 'Slipway survey'"
          )
          await writeFile(
            join(ws.dir, 'seed', 'users.yaml'),
            usersWithGrants(`      - table: projects
        records: ['@projects.harbour-refit', '@projects.slipway']
        role: client
`),
            'utf-8'
          )
          const { stderr, exitCode } = await seed(ws)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('nadia@quayside.example')
          expect(stderr).toContain('@projects.slipway')
          expect(stderr).toContain('trash')
          expect(await grantsByEmail(ws)).toEqual(held)
        })
      } finally {
        await teardown(ws)
      }
    }
  )
})
