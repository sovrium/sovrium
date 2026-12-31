/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import {
  createEmptyDatabase,
  dropReleasedBaseline,
  queryBaseline,
} from '@/specs/helpers/released-baseline'
import type { AiTestHelper } from '@/specs/fixtures/ai'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `sovrium reindex` — Rebuild the AI Knowledge Index From the Shell
 *
 * Source: docs/user-stories/as-developer/cli/commands/reindex.md
 *
 * `POST /api/ai/rag/rebuild` is an administrator's route, so it answers 404 on
 * an app that declares no `auth` (APP-AI-RAG-CROSS-018) and stays that way. The
 * operator rebuilds the index from the shell instead: whoever runs a command on
 * the machine already holds the config, the database and the AI key.
 *
 * Every test here spawns the CLI; none boots a server. The AI provider is the
 * shared AI mock, reached through `ai.getEnv()` (its requests are scoped to this
 * test by the API key), and every assertion reads what an operator or a later
 * search would see: the exit code, the printed lines, the rows of the
 * embeddings table, and the text the provider was asked to embed.
 *
 * Knowledge documents are indexed on both engines; knowledge TABLES on
 * PostgreSQL only, which is why -002 and -003 run on a fresh PostgreSQL
 * database and -007 pins what SQLite says instead.
 */

const AUTH_SECRET = 'spec-auth-secret-spec-auth-secret-000000'

/** A village library that declares no `auth`: the app the HTTP route stays closed on. */
const LIBRARY_APP = `name: village-library
tables:
  - id: 1
    name: books
    fields:
      - id: 1
        name: title
        type: single-line-text
`

/**
 * A helpdesk whose support agent answers from its FAQ table. Agents require
 * `auth`; the agent's `admin` role may read the table it is grounded on.
 */
const HELPDESK_APP = `name: helpdesk-reindex
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: faq
    fields:
      - id: 1
        name: answer
        type: long-text
agents:
  - name: support-agent
    role: admin
    systemPrompt: Answer using the FAQ.
    knowledge:
      tables:
        - table: faq
          fields: [answer]
`

/** Two FAQ rows, each short enough to embed as exactly one chunk. */
const FAQ_SEED = `records:
  - key: reset
    fields:
      answer: To reset your password open Settings then Security and choose Reset.
  - key: billing
    fields:
      answer: Billing invoices are emailed on the first day of each month.
`

/** Two knowledge documents, each short enough to embed as exactly one chunk. */
const LIBRARY_DOCUMENTS: Readonly<Record<string, string>> = {
  'opening-hours.md':
    '# Opening hours\n\nThe village library opens Tuesday to Saturday, from nine to six.',
  'returns-policy.txt': 'Borrowed books are due back within three weeks and renew once online.',
}

/** The provider at a port nothing listens on (port 9, discard). */
const UNREACHABLE_PROVIDER: Readonly<Record<string, string>> = {
  AI_PROVIDER: 'openai',
  AI_BASE_URL: 'http://127.0.0.1:9/v1',
  AI_API_KEY: 'sk-unreachable-provider',
  AI_MODEL: 'mock-model',
}

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly knowledgeDir: string
  /** DATABASE_URL, data dir, auth secret, knowledge dir — never the AI provider. */
  readonly env: Record<string, string>
  /** Rows of the embeddings table whose `source_type` is given (0 when the table is absent). */
  readonly countEmbeddings: (sourceType: 'document' | 'table') => Promise<number>
  readonly dispose: () => Promise<void>
}

const makeDirs = async (
  config: string,
  documents: Readonly<Record<string, string>>
): Promise<{ dir: string; configPath: string; knowledgeDir: string }> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-reindex-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
  const knowledgeDir = join(dir, 'knowledge')
  await mkdir(knowledgeDir, { recursive: true })
  await Promise.all(
    Object.entries(documents).map(([name, body]) =>
      writeFile(join(knowledgeDir, name), body, 'utf-8')
    )
  )
  return { dir, configPath, knowledgeDir }
}

/**
 * An app on its own SQLite file, addressed by an explicit `DATABASE_URL` so
 * parallel workers never share one, with its knowledge directory beside it.
 */
const sqliteWorkspace = async (
  config: string,
  documents: Readonly<Record<string, string>>
): Promise<Workspace> => {
  const { dir, configPath, knowledgeDir } = await makeDirs(config, documents)
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const db = new SqliteTestManager(join(dataDir, 'database.db'))
  return {
    dir,
    configPath,
    knowledgeDir,
    env: {
      DATABASE_URL: `file:${db.path}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET,
      AI_KNOWLEDGE_DIR: knowledgeDir,
    },
    countEmbeddings: async (sourceType) => {
      try {
        const result = await db.executeQuery(
          `SELECT COUNT(*) AS n FROM system_ai_embeddings WHERE source_type = '${sourceType}'`
        )
        return Number(result.rows[0]?.n ?? 0)
      } catch (error) {
        if (String(error).includes('no such table')) return 0
        throw error
      }
    },
    dispose: () => rm(dir, { recursive: true, force: true }),
  }
}

/** An app on a fresh, empty PostgreSQL database of its own. */
const postgresWorkspace = async (
  config: string,
  seedFiles: Readonly<Record<string, string>>
): Promise<Workspace> => {
  const { dir, configPath, knowledgeDir } = await makeDirs(config, {})
  const seedDir = join(dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  await Promise.all(
    Object.entries(seedFiles).map(([name, body]) => writeFile(join(seedDir, name), body, 'utf-8'))
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const databaseUrl = await createEmptyDatabase()
  return {
    dir,
    configPath,
    knowledgeDir,
    env: {
      DATABASE_URL: databaseUrl,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET,
      BASE_URL: 'http://localhost:3000',
      AI_KNOWLEDGE_DIR: knowledgeDir,
    },
    countEmbeddings: async (sourceType) => {
      const row = await queryBaseline<{ n: number }>(
        databaseUrl,
        `SELECT count(*)::int AS n FROM system.ai_embeddings WHERE source_type = '${sourceType}'`
      )
      return Number(row.n)
    },
    dispose: async () => {
      await dropReleasedBaseline(databaseUrl)
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** Run `sovrium reindex <config>` against a workspace with the given provider env. */
const reindex = (ws: Workspace, providerEnv: Readonly<Record<string, string>>) =>
  captureCliCommand('reindex', [ws.configPath], {
    env: { ...ws.env, ...providerEnv },
    timeout: 90_000,
  })

/** Every text the provider was asked to embed in this test, joined. */
const embeddedText = async (ai: AiTestHelper): Promise<string> =>
  JSON.stringify(await ai.getEmbeddingRequests())

// ── Criterion helpers (shared by the @spec tests and the @regression steps) ──

/** -001: every document indexed, one line each, a total, the provider asked. */
const expectDocumentsIndexedWithoutAuth = async (
  ws: Workspace,
  ai: AiTestHelper
): Promise<void> => {
  const { stdout, stderr, exitCode } = await reindex(ws, ai.getEnv())

  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(stdout).toContain('Indexed document opening-hours.md: 1 chunk')
  expect(stdout).toContain('Indexed document returns-policy.txt: 1 chunk')
  expect(stdout).toContain('Knowledge index rebuilt: 2 chunks')

  // The provider was asked to embed the documents' own words
  const text = await embeddedText(ai)
  expect(text).toContain('Tuesday to Saturday')
  expect(text).toContain('due back within three weeks')

  // And the index now holds them, one chunk per document
  expect(await ws.countEmbeddings('document')).toBe(2)
}

/** Seed the helpdesk's FAQ rows the way an operator would: `sovrium seed`. */
const seedHelpdesk = async (ws: Workspace, ai: AiTestHelper): Promise<void> => {
  const seeded = await captureCliCommand('seed', [ws.configPath], {
    env: { ...ws.env, ...ai.getEnv() },
    timeout: 90_000,
  })
  expect(seeded.exitCode, `${seeded.stdout}\n${seeded.stderr}`).toBe(0)
}

/** -002: the agent's knowledge table indexed on PostgreSQL, one chunk per row. */
const expectTableKnowledgeIndexedOnPostgres = async (
  ws: Workspace,
  ai: AiTestHelper
): Promise<void> => {
  const { stdout, stderr, exitCode } = await reindex(ws, ai.getEnv())

  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(stdout).toContain('Indexed table faq for agent support-agent: 2 chunks')
  expect(stdout).toContain('Knowledge index rebuilt: 2 chunks')

  // The provider was asked to embed the rows' own words
  const text = await embeddedText(ai)
  expect(text).toContain('open Settings then Security')
  expect(text).toContain('emailed on the first day of each month')

  // And the index holds one table chunk per row
  expect(await ws.countEmbeddings('table')).toBe(2)
}

/** -003: a second run replaces the first run's chunks, never doubling them. */
const expectRerunReplacesChunks = async (ws: Workspace, ai: AiTestHelper): Promise<void> => {
  // GIVEN (control): the first run left two table chunks
  expect(await ws.countEmbeddings('table')).toBe(2)

  const { stdout, stderr, exitCode } = await reindex(ws, ai.getEnv())

  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(stdout).toContain('Indexed table faq for agent support-agent: 2 chunks')
  expect(await ws.countEmbeddings('table')).toBe(2)
}

/** -004: an unreachable provider is refused plainly, and the index is left alone. */
const expectUnreachableProviderLeavesIndexIntact = async (ws: Workspace): Promise<void> => {
  // GIVEN (control): the index already holds both documents
  expect(await ws.countEmbeddings('document')).toBe(2)

  const { stdout, stderr, exitCode } = await reindex(ws, UNREACHABLE_PROVIDER)

  expect(exitCode, `${stdout}\n${stderr}`).toBe(1)
  expect(stderr).toContain('Error: Could not reach the AI provider (openai): nothing was indexed')
  // A plain sentence, not a stack trace
  expect(stderr).not.toMatch(/^\s+at\s/m)
  expect(stdout).not.toContain('Indexed')

  // The index is exactly as it was: a failed rebuild never empties it
  expect(await ws.countEmbeddings('document')).toBe(2)
}

/** -005: a missing config is refused naming the path. */
const expectMissingConfigRefused = async (ws: Workspace, ai: AiTestHelper): Promise<void> => {
  const missing = join(ws.dir, 'does-not-exist.yaml')
  const { stdout, stderr, exitCode } = await captureCliCommand('reindex', [missing], {
    env: { ...ws.env, ...ai.getEnv() },
  })

  expect(exitCode, `${stdout}\n${stderr}`).toBe(1)
  expect(stderr).toContain(`Error: File not found: ${missing}`)
  expect(stdout).not.toContain('Indexed')
}

/** -006: nothing to index is said plainly, without contacting the provider. */
const expectNothingToIndex = async (ws: Workspace, ai: AiTestHelper): Promise<void> => {
  const { stdout, stderr, exitCode } = await reindex(ws, ai.getEnv())

  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  expect(stdout).toContain('Nothing to index: no knowledge documents and no agent knowledge tables')
  expect(stdout).not.toContain('Indexed')
  expect(await ai.getEmbeddingRequests()).toHaveLength(0)
}

/** -007: on SQLite the knowledge table is reported as not indexed; the document still is. */
const expectSqliteReportsTableKnowledgeSkipped = async (
  ws: Workspace,
  ai: AiTestHelper
): Promise<void> => {
  const { stdout, stderr, exitCode } = await reindex(ws, ai.getEnv())
  const output = `${stdout}\n${stderr}`

  expect(exitCode, output).toBe(0)
  expect(output).toContain('Table knowledge not indexed: it needs PostgreSQL (set DATABASE_URL)')
  expect(stdout).toContain('Indexed document opening-hours.md: 1 chunk')
  expect(stdout).not.toContain('Indexed table')
  expect(await ws.countEmbeddings('document')).toBe(1)
  expect(await ws.countEmbeddings('table')).toBe(0)
}

/** -008: the verb is discoverable in the global help. */
const expectReindexInHelp = async (): Promise<void> => {
  const { stdout, exitCode } = await captureCliCommand('--help', [])

  expect(exitCode).toBe(0)
  expect(stdout).toMatch(/^\s+sovrium reindex \[config\]\s+Rebuild the AI knowledge index/m)
}

test.describe('US-CLI-COMMANDS-REINDEX: sovrium reindex rebuilds the AI knowledge index', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-REINDEX-001: on a SQLite app without auth, indexes every knowledge document and prints each with its chunk count and a total',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a village library that declares no auth, two knowledge documents,
      // and a fresh SQLite database nothing has migrated yet
      const ws = await sqliteWorkspace(LIBRARY_APP, LIBRARY_DOCUMENTS)
      try {
        // WHEN: the operator runs `sovrium reindex app.yaml`
        // THEN: exit 0, one line per document, a total, the provider asked, two rows stored
        await expectDocumentsIndexedWithoutAuth(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    "CLI-COMMANDS-REINDEX-002: on PostgreSQL, indexes each agent's knowledge table and prints the agent, the table and its chunk count",
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(150_000)
      // GIVEN: a helpdesk whose support agent answers from a FAQ table holding
      // two rows, loaded by `sovrium seed` into a fresh PostgreSQL database
      const ws = await postgresWorkspace(HELPDESK_APP, { 'faq.yaml': FAQ_SEED })
      try {
        await seedHelpdesk(ws, ai)

        // WHEN: the operator runs `sovrium reindex app.yaml`
        // THEN: exit 0, the agent/table line with 2 chunks, the rows' text embedded, 2 rows stored
        await expectTableKnowledgeIndexedOnPostgres(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-003: a second run replaces the chunks the first wrote, never adding a second copy',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(180_000)
      // GIVEN: the helpdesk's FAQ already indexed once
      const ws = await postgresWorkspace(HELPDESK_APP, { 'faq.yaml': FAQ_SEED })
      try {
        await seedHelpdesk(ws, ai)
        await expectTableKnowledgeIndexedOnPostgres(ws, ai)

        // WHEN: the operator runs `sovrium reindex` again
        // THEN: it reports the same two chunks, and the index still holds two, not four
        await expectRerunReplacesChunks(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-004: an unreachable AI provider exits 1 with a plain message, indexes nothing and leaves the existing index as it was',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(180_000)
      // GIVEN: the library's two documents already indexed through a reachable provider
      const ws = await sqliteWorkspace(LIBRARY_APP, LIBRARY_DOCUMENTS)
      try {
        await expectDocumentsIndexedWithoutAuth(ws, ai)

        // WHEN: the operator reindexes while the provider is unreachable
        // THEN: exit 1, a plain sentence naming the provider, no Indexed line, the two rows kept
        await expectUnreachableProviderLeavesIndexIntact(ws)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-005: a missing config file exits 1 naming the path',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      // GIVEN: a workspace whose named config does not exist
      const ws = await sqliteWorkspace(LIBRARY_APP, LIBRARY_DOCUMENTS)
      try {
        // WHEN: reindex is pointed at it
        // THEN: it exits 1 with the same refusal `sovrium seed` prints
        await expectMissingConfigRefused(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-006: with no knowledge document and no agent knowledge table, says there is nothing to index, contacts no provider and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(120_000)
      // GIVEN: the library, with an empty knowledge directory and no agent
      const ws = await sqliteWorkspace(LIBRARY_APP, {})
      try {
        // WHEN: the operator runs `sovrium reindex app.yaml`
        // THEN: exit 0, the nothing-to-index sentence, and no embedding request at all
        await expectNothingToIndex(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-007: on SQLite, an agent knowledge table is reported as needing PostgreSQL while the documents are still indexed',
    { tag: ['@spec', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(120_000)
      // GIVEN: the helpdesk on SQLite, with one knowledge document beside it
      const ws = await sqliteWorkspace(HELPDESK_APP, {
        'opening-hours.md': LIBRARY_DOCUMENTS['opening-hours.md'] as string,
      })
      try {
        // WHEN: the operator runs `sovrium reindex app.yaml`
        // THEN: exit 0, the document indexed, the FAQ table reported as needing PostgreSQL
        await expectSqliteReportsTableKnowledgeSkipped(ws, ai)
      } finally {
        await ws.dispose()
      }
    }
  )

  test(
    'CLI-COMMANDS-REINDEX-008: reindex appears in the global help',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: the global help is printed
      // THEN: reindex is listed with its config argument and what it rebuilds
      await expectReindexInHelp()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-REINDEX-REGRESSION: operator rebuilds the AI knowledge index from the shell',
    { tag: ['@regression', '@domain:cli'] },
    async ({ ai }) => {
      test.setTimeout(420_000)

      const workspaces: Workspace[] = []
      const track = async (ws: Promise<Workspace>): Promise<Workspace> => {
        const opened = await ws
        workspaces.push(opened)
        return opened
      }

      try {
        await test.step('CLI-COMMANDS-REINDEX-008: reindex appears in the global help', async () => {
          await expectReindexInHelp()
        })

        // Steps that read the AI mock's request log run before any embedding
        // is requested in this test, so the log is still empty.
        await test.step('CLI-COMMANDS-REINDEX-006: nothing to index, no provider contacted', async () => {
          const empty = await track(sqliteWorkspace(LIBRARY_APP, {}))
          await expectNothingToIndex(empty, ai)
        })

        const library = await track(sqliteWorkspace(LIBRARY_APP, LIBRARY_DOCUMENTS))

        await test.step('CLI-COMMANDS-REINDEX-005: a missing config exits 1 naming the path', async () => {
          await expectMissingConfigRefused(library, ai)
        })

        await test.step('CLI-COMMANDS-REINDEX-001: a SQLite app without auth indexes its documents', async () => {
          await expectDocumentsIndexedWithoutAuth(library, ai)
        })

        await test.step('CLI-COMMANDS-REINDEX-004: an unreachable provider leaves the index intact', async () => {
          await expectUnreachableProviderLeavesIndexIntact(library)
        })

        await test.step('CLI-COMMANDS-REINDEX-007: SQLite reports table knowledge as needing PostgreSQL', async () => {
          const sqliteHelpdesk = await track(
            sqliteWorkspace(HELPDESK_APP, {
              'opening-hours.md': LIBRARY_DOCUMENTS['opening-hours.md'] as string,
            })
          )
          await expectSqliteReportsTableKnowledgeSkipped(sqliteHelpdesk, ai)
        })

        const helpdesk = await track(postgresWorkspace(HELPDESK_APP, { 'faq.yaml': FAQ_SEED }))
        await seedHelpdesk(helpdesk, ai)

        await test.step("CLI-COMMANDS-REINDEX-002: PostgreSQL indexes the agent's knowledge table", async () => {
          await expectTableKnowledgeIndexedOnPostgres(helpdesk, ai)
        })

        await test.step('CLI-COMMANDS-REINDEX-003: a second run replaces, never doubles', async () => {
          await expectRerunReplacesChunks(helpdesk, ai)
        })
      } finally {
        await Promise.all(workspaces.map((ws) => ws.dispose()))
      }
    }
  )
})
