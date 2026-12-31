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
 * E2E Tests for pending invitations created by `sovrium seed`
 *
 * User Story: US-CLI-SEEDING-INVITATIONS
 * Schema: src/domain/models/seed/seed-users.ts (`invited`, `invitedBy`)
 *
 * A `seed/users.yaml` entry with `invited: true` becomes a PENDING invitation:
 * an account with no credential, an invitation row the invitation page can
 * read, and — because a demo has no mailbox to open — the link printed by the
 * run, once. The token is generated at seed time and never written in a file:
 * a template's seed folder is public, and a token anyone can read is an
 * invitation anyone can accept.
 *
 * Every spec runs the real `sovrium seed` against a zero-config SQLite file,
 * then serves the app from that file where it needs to read the page.
 */

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly env: Record<string, string>
  readonly db: SqliteTestManager
}

/**
 * The workshop: password sign-in, and a `/join` page that prints who sent the
 * invitation and whether it is still open.
 */
const WORKSHOP_CONFIG = `name: atelier-marceau
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: join
    path: /join
    meta:
      lang: en-GB
      title: Join the workshop
      description: Accept your invitation
    invitation: {}
    components:
      - type: text
        element: h1
        content: $invitation.inviter.name invited you as $invitation.role
      - type: text
        element: p
        content: 'Invitation for $invitation.email: $invitation.status'
`

/** Inès runs the workshop; Chloé is invited by her and has not joined yet. */
const SEED_USERS = `users:
  - email: ines@marceau.example
    name: Inès Garnier
    role: admin
    password: 'Correct-Horse-Battery-42'
  - email: chloe@marceau.example
    name: Chloé Martin
    role: member
    invited: true
    invitedBy: ines@marceau.example
`

/** The same file, with Léa invited by Chloé — who has not accepted her own invitation. */
const SEED_USERS_WITH_LEA = `${SEED_USERS}  - email: lea@marceau.example
    name: Léa Roux
    role: member
    invited: true
    invitedBy: chloe@marceau.example
`

const AUTH_ENV: Readonly<Record<string, string>> = {
  AUTH_SECRET: 'seed-invite-spec-auth-secret-at-least-16-chars',
}

const makeWorkspace = async (usersYaml: string): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-invite-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, WORKSHOP_CONFIG, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(join(dir, 'seed', 'users.yaml'), usersYaml, 'utf-8')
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

/** `sovrium seed` on the workspace — with no SOVRIUM_SEED_PASSWORD, which an invitation must not need. */
const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env, timeout: 60_000 })

const rows = async (ws: Workspace, sql: string): Promise<readonly Record<string, unknown>[]> =>
  (await ws.db.executeQuery(sql)).rows as Record<string, unknown>[]

/** The tokens of every outstanding invitation in the workspace database. */
const invitationTokens = async (ws: Workspace): Promise<readonly string[]> =>
  (
    await rows(ws, `SELECT identifier FROM auth_verification WHERE identifier LIKE 'invitation:%'`)
  ).map((row) => String(row.identifier).slice('invitation:'.length))

/** The token of the invitation link the run printed for `email`, if it printed one. */
const printedToken = (stdout: string, email: string): string | undefined =>
  stdout
    .split('\n')
    .find((line) => line.includes(email))
    ?.match(/\/join\?token=([A-Za-z0-9_-]{16,})/)?.[1]

test.describe('US-CLI-SEEDING-INVITATIONS: Seed pending invitations', () => {
  test(
    'CLI-SEED-INVITE-001: an invited account is seeded as a pending invitation whose printed link opens the invitation page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: Inès with a password, and Chloé invited by her — and no
      // SOVRIUM_SEED_PASSWORD, which Chloé must not need
      const ws = await makeWorkspace(SEED_USERS)
      try {
        // WHEN: the operator seeds the workshop
        const { stdout, stderr, exitCode } = await seed(ws)

        // THEN: the run succeeds and prints Chloé's invitation link, on the
        // page the app declares for invitations
        expect(stderr).toBe('')
        expect(exitCode).toBe(0)
        const token = printedToken(stdout, 'chloe@marceau.example')
        expect(token, `a /join?token= link for Chloé in:\n${stdout}`).toBeDefined()

        // AND: Chloé's account exists with her role, holds no credential, and
        // the printed token is her outstanding invitation
        expect(
          await rows(ws, `SELECT name, role FROM auth_user WHERE email = 'chloe@marceau.example'`)
        ).toEqual([{ name: 'Chloé Martin', role: 'member' }])
        expect(
          await rows(
            ws,
            `SELECT a.id FROM auth_account a JOIN auth_user u ON u.id = a.user_id
             WHERE u.email = 'chloe@marceau.example' AND a.provider_id = 'credential'`
          )
        ).toHaveLength(0)
        expect(await invitationTokens(ws)).toEqual([token])

        // WHEN: Chloé opens the printed link on the served app
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.dataDir,
          env: ws.env,
        })
        try {
          const html = await (await fetch(`${server.url}/join?token=${token}`)).text()

          // THEN: the page names who invited her, as what, and that it is open
          expect(html).toContain('Inès Garnier invited you as member')
          expect(html).toContain('Invitation for chloe@marceau.example: pending')

          // AND: accepting it with a password of her own signs her in from then on
          const accepted = await fetch(`${server.url}/api/auth/admin/accept-invitation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: server.url },
            body: JSON.stringify({ token, password: 'Glycine-Atelier-77!', name: 'Chloé Martin' }),
          })
          expect(accepted.status).toBe(200)
          const signedIn = await fetch(`${server.url}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: server.url },
            body: JSON.stringify({
              email: 'chloe@marceau.example',
              password: 'Glycine-Atelier-77!',
            }),
          })
          expect(signedIn.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-002: an invitation from an account nobody seeded or created is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: Chloé's invitation names Paul as its sender, and Paul has no
      // account and is not listed
      const ws = await makeWorkspace(`users:
  - email: ines@marceau.example
    name: Inès Garnier
    role: admin
    password: 'Correct-Horse-Battery-42'
  - email: chloe@marceau.example
    name: Chloé Martin
    role: member
    invited: true
    invitedBy: paul@marceau.example
`)
      try {
        // WHEN: the operator seeds the workshop
        const { stderr, exitCode } = await seed(ws)

        // THEN: the run is refused, naming the sender it could not find…
        expect(exitCode).toBe(1)
        expect(stderr).toContain('chloe@marceau.example')
        expect(stderr).toContain('paul@marceau.example')

        // …and no account and no invitation was written — not even Inès,
        // listed before her
        expect(await rows(ws, `SELECT email FROM auth_user`).catch(() => [] as const)).toHaveLength(
          0
        )
        expect(await invitationTokens(ws).catch(() => [] as const)).toHaveLength(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-003: seeding again leaves a pending invitation as it was, and prints no new link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the workshop seeded once, and the link it printed for Chloé
      const ws = await makeWorkspace(SEED_USERS)
      try {
        const first = await seed(ws)
        expect(first.exitCode).toBe(0)
        const token = printedToken(first.stdout, 'chloe@marceau.example')
        expect(token).toBeDefined()

        // WHEN: the operator seeds it again
        const again = await seed(ws)

        // THEN: the run succeeds, prints no second link, and Chloé's one
        // invitation is still the token she was given
        expect(again.exitCode).toBe(0)
        expect(printedToken(again.stdout, 'chloe@marceau.example')).toBeUndefined()
        expect(await invitationTokens(ws)).toEqual([token])
        expect(
          await rows(ws, `SELECT email FROM auth_user WHERE email = 'chloe@marceau.example'`)
        ).toHaveLength(1)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-004: a dry run counts the invitations it would create and prints no link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the workshop with Chloé's invitation listed
      const ws = await makeWorkspace(SEED_USERS)
      try {
        // WHEN: the operator previews the run
        const { stdout, exitCode } = await seed(ws, ['--dry-run'])

        // THEN: the preview counts one invitation, prints no token, and
        // writes neither the account nor the invitation
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/would invite 1\b/)
        expect(stdout).not.toMatch(/token=/)
        expect(await rows(ws, `SELECT email FROM auth_user`).catch(() => [] as const)).toHaveLength(
          0
        )
        expect(await invitationTokens(ws).catch(() => [] as const)).toHaveLength(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-005: an invitation from an account that is itself still a pending invitation is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the workshop seeded once — Chloé is a pending invitation, with
      // no password yet — and the file now invites Léa from Chloé
      const ws = await makeWorkspace(SEED_USERS)
      try {
        const first = await seed(ws)
        expect(first.exitCode).toBe(0)
        const token = printedToken(first.stdout, 'chloe@marceau.example')
        expect(token).toBeDefined()
        await writeFile(join(ws.dir, 'seed', 'users.yaml'), SEED_USERS_WITH_LEA, 'utf-8')

        // WHEN: the operator seeds it again
        const { stdout, stderr, exitCode } = await seed(ws)

        // THEN: the run is refused, naming Léa and the sender who cannot sign
        // in yet, and prints no link…
        expect(exitCode).toBe(1)
        expect(stderr).toContain('lea@marceau.example')
        expect(stderr).toContain('chloe@marceau.example')
        expect(stdout).not.toMatch(/token=/)

        // …and Léa has no account, and Chloé's invitation is the only one
        expect(
          await rows(ws, `SELECT email FROM auth_user WHERE email = 'lea@marceau.example'`)
        ).toHaveLength(0)
        expect(await invitationTokens(ws)).toEqual([token])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-006: an unclaimed account is seeded with no credential and no invitation, needs no seed password, and prints no link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: Inès, and Marc — a person who owns records but has not been asked to join yet
      const ws = await makeWorkspace(`users:
  - email: ines@marceau.example
    name: Inès Garnier
    role: admin
    password: 'Correct-Horse-Battery-42'
  - email: marc@marceau.example
    name: Marc Dubois
    role: member
    unclaimed: true
`)
      try {
        // WHEN: the operator seeds it, with no SOVRIUM_SEED_PASSWORD
        const result = await seed(ws)

        // THEN: Marc's account exists with his name and role
        expect(result.exitCode, result.stderr).toBe(0)
        expect(
          await rows(ws, `SELECT name, role FROM auth_user WHERE email = 'marc@marceau.example'`)
        ).toEqual([{ name: 'Marc Dubois', role: 'member' }])

        // AND: it has no credential, no invitation was created, and no link was printed
        expect(
          await rows(
            ws,
            `SELECT a.id FROM auth_account a JOIN auth_user u ON u.id = a.user_id
             WHERE u.email = 'marc@marceau.example'`
          )
        ).toHaveLength(0)
        expect(await invitationTokens(ws)).toEqual([])
        expect(printedToken(result.stdout, 'marc@marceau.example')).toBeUndefined()

        // AND: a replay leaves him as he is
        expect((await seed(ws)).exitCode).toBe(0)
        expect(
          await rows(ws, `SELECT email FROM auth_user WHERE email = 'marc@marceau.example'`)
        ).toHaveLength(1)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-INVITE-REGRESSION: a demo is seeded with a pending invitation an operator can open, and replays without minting another',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)

      await test.step('CLI-SEED-INVITE-002: a sender nobody seeded is refused before anything is written', async () => {
        const ws = await makeWorkspace(SEED_USERS.replace('invitedBy: ines@', 'invitedBy: paul@'))
        try {
          const { stderr, exitCode } = await seed(ws)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('paul@marceau.example')
          expect(
            await rows(ws, `SELECT email FROM auth_user`).catch(() => [] as const)
          ).toHaveLength(0)
        } finally {
          await teardown(ws)
        }
      })

      const ws = await makeWorkspace(SEED_USERS)
      try {
        await test.step('CLI-SEED-INVITE-004: a dry run counts the invitation and prints no link', async () => {
          const { stdout, exitCode } = await seed(ws, ['--dry-run'])
          expect(exitCode).toBe(0)
          expect(stdout).toMatch(/would invite 1\b/)
          expect(stdout).not.toMatch(/token=/)
        })

        const token =
          await test.step('CLI-SEED-INVITE-001: the invitation is seeded and its link printed', async () => {
            const { stdout, exitCode } = await seed(ws)
            expect(exitCode).toBe(0)
            const printed = printedToken(stdout, 'chloe@marceau.example')
            expect(printed).toBeDefined()
            expect(await invitationTokens(ws)).toEqual([printed])
            return printed as string
          })

        await test.step('CLI-SEED-INVITE-003: a replay keeps the invitation and prints no new link', async () => {
          const again = await seed(ws)
          expect(again.exitCode).toBe(0)
          expect(printedToken(again.stdout, 'chloe@marceau.example')).toBeUndefined()
          expect(await invitationTokens(ws)).toEqual([token])
        })

        await test.step('CLI-SEED-INVITE-005: an invitation from the still-pending Chloé is refused', async () => {
          await writeFile(join(ws.dir, 'seed', 'users.yaml'), SEED_USERS_WITH_LEA, 'utf-8')
          const refused = await seed(ws)
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('chloe@marceau.example')
          expect(await invitationTokens(ws)).toEqual([token])
          await writeFile(join(ws.dir, 'seed', 'users.yaml'), SEED_USERS, 'utf-8')
        })

        await test.step('CLI-SEED-INVITE-006: Marc is seeded unclaimed, with no credential, no invitation and no link', async () => {
          await writeFile(
            join(ws.dir, 'seed', 'users.yaml'),
            `${SEED_USERS}  - email: marc@marceau.example
    name: Marc Dubois
    role: member
    unclaimed: true
`,
            'utf-8'
          )
          const unclaimed = await seed(ws)
          expect(unclaimed.exitCode, unclaimed.stderr).toBe(0)
          expect(printedToken(unclaimed.stdout, 'marc@marceau.example')).toBeUndefined()
          expect(
            await rows(ws, `SELECT name, role FROM auth_user WHERE email = 'marc@marceau.example'`)
          ).toEqual([{ name: 'Marc Dubois', role: 'member' }])
          expect(
            await rows(
              ws,
              `SELECT a.id FROM auth_account a JOIN auth_user u ON u.id = a.user_id
               WHERE u.email = 'marc@marceau.example'`
            )
          ).toHaveLength(0)
          expect(await invitationTokens(ws)).toEqual([token])
          await writeFile(join(ws.dir, 'seed', 'users.yaml'), SEED_USERS, 'utf-8')
        })

        await test.step('CLI-SEED-INVITE-001: the printed link opens a pending invitation from Inès', async () => {
          const server = await startCliWithConfigFile(ws.configPath, {
            port: 0,
            dataDir: ws.dataDir,
            env: ws.env,
          })
          try {
            const html = await (await fetch(`${server.url}/join?token=${token}`)).text()
            expect(html).toContain('Inès Garnier invited you as member')
            expect(html).toContain('Invitation for chloe@marceau.example: pending')
          } finally {
            await server.cleanup()
          }
        })
      } finally {
        await teardown(ws)
      }
    }
  )
})
