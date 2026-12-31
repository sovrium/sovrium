/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { NOTHING_MORE_WORDS } from '@/application/use-cases/ai/assist-turn'
import { openingMessages } from '@/cli/commands/assist-conversation'
import { systemPrompt } from '@/cli/commands/assist-prompt'
import { builderWords } from '@/cli/commands/assist-words'
import { appDigestOf } from '@/domain/models/app/edit-operation-app-digest-service'
import {
  makeChosenProviderAiService,
  type ChosenProvider,
} from '@/infrastructure/ai/chosen-provider-ai-service'
import { REPO_ROOT } from '../../lib/drift/walk'
import {
  BUILDER_ANSWER_LIMIT,
  BUILDER_MAX_STEPS,
  builderFollowUp,
  builderLocaleOf,
  builderOpening,
  contextSettings,
  isReadOnlyTool,
  stopAfterOutOfReach,
} from './eval-builder'
import { DEFAULT_SETTINGS } from './eval-wire'
import { UNIQUE_EMAIL, UNIQUE_EMAIL_FR } from './scenarios/unique-email'
import type { McpToolResult } from './eval-mcp-session'

const assistTurn = () =>
  readFile(join(REPO_ROOT, 'src/application/use-cases/ai/assist-turn.ts'), 'utf-8')

/** A product source read as one line, so a pin does not depend on its line breaks. */
const sourceOf = async (path: string): Promise<string> =>
  (await readFile(join(REPO_ROOT, path), 'utf-8')).replace(/\s+/g, ' ')

/** One call through the builder's own provider service; how it ends does not matter here. */
const askBuilderService = (provider: ChosenProvider) =>
  Effect.runPromiseExit(
    Effect.scoped(
      Effect.flatMap(makeChosenProviderAiService(provider, true), (service) =>
        service.chat({ messages: [{ role: 'user', content: 'Hello' }], retry: false })
      )
    )
  )

describe('the builder context', () => {
  test('its step budget is the one assist-turn.ts runs a request on', async () => {
    const source = await readFile(
      join(REPO_ROOT, 'src/application/use-cases/ai/assist-turn.ts'),
      'utf-8'
    )
    const declared = /const MAX_STEPS = (\d+)/.exec(source)?.[1]
    expect(declared).toBeDefined()
    expect(BUILDER_MAX_STEPS).toBe(Number(declared))
  })

  // The builder's own provider service, asked as `assist-turn.ts` asks it (no limit of its own):
  // what it puts on the wire is what the harness must send.
  test('its answer limit is the one the builder’s model calls are sent with, on both wires', async () => {
    expect(await assistTurn()).not.toContain('maxTokens')
    const bodies: Array<Record<string, unknown>> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        bodies.push((await request.json()) as Record<string, unknown>)
        return new Response('{}', { status: 400 })
      },
    })
    const baseUrl = `http://127.0.0.1:${String(server.port)}`
    try {
      await askBuilderService({ kind: 'openai-compatible', baseUrl, model: 'm', apiKey: 'unused' })
      await askBuilderService({ kind: 'ollama', baseUrl, model: 'm' })
    } finally {
      await server.stop(true)
    }
    expect(bodies[0]?.['max_tokens']).toBe(BUILDER_ANSWER_LIMIT)
    expect(bodies[1]?.['options']).toMatchObject({ num_predict: BUILDER_ANSWER_LIMIT })
  })

  test('only the builder context sends it', () => {
    expect(contextSettings('builder', DEFAULT_SETTINGS)).toEqual({
      ...DEFAULT_SETTINGS,
      answerLimit: BUILDER_ANSWER_LIMIT,
    })
    expect(contextSettings('core-skill', DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
    expect(contextSettings('minimal', DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
  })

  test('a -fr scenario is read in French, any other in English', () => {
    expect(builderLocaleOf(UNIQUE_EMAIL)).toBe('en')
    expect(builderLocaleOf(UNIQUE_EMAIL_FR)).toBe('fr')
  })

  // The opening is the builder's own, imported: these tests hold the harness to calling it as the
  // builder does, never to a copy of its shape (DEC-1981 point 8), so a move of the description
  // between the system message and the person's (DEC-1981 point 1) changes nothing here.
  test('it opens with exactly what the builder’s openingMessages gives for a first request', () => {
    const app = Bun.YAML.parse(UNIQUE_EMAIL_FR.project['app.yaml'] ?? '')
    const builders = openingMessages({
      locale: 'fr',
      app,
      earlier: [],
      text: UNIQUE_EMAIL_FR.request,
    })
    expect(builderOpening(UNIQUE_EMAIL_FR)).toEqual(
      builders.map((message) => ({ role: message.role, content: message.content }))
    )
    // It opens on the builder's own prompt in the scenario's language, ends on the person's words,
    // and names the app's kind of thing somewhere: the app was read, wherever its description sits.
    const opening = builderOpening(UNIQUE_EMAIL_FR)
    expect(opening[0]?.role).toBe('system')
    expect(String(opening[0]?.content)).toContain(systemPrompt('fr'))
    expect(opening.at(-1)?.role).toBe('user')
    expect(String(opening.at(-1)?.content).endsWith(UNIQUE_EMAIL_FR.request)).toBe(true)
    expect(appDigestOf(app).length).toBeGreaterThan(0)
    expect(JSON.stringify(opening)).toContain('Clients')
    expect(JSON.stringify(builderOpening({ ...UNIQUE_EMAIL_FR, project: {} }))).not.toContain(
      'Clients'
    )
  })

  test('an app that does not parse opens as the builder opens with no app', () => {
    const opening = builderOpening({ ...UNIQUE_EMAIL_FR, project: {} })
    expect(opening).toEqual(
      openingMessages({
        locale: 'fr',
        app: undefined,
        earlier: [],
        text: UNIQUE_EMAIL_FR.request,
      }).map((message) => ({ role: message.role, content: message.content }))
    )
    expect(opening.at(-1)).toEqual({ role: 'user', content: UNIQUE_EMAIL_FR.request })
  })

  test('the builder still stops writing after an out-of-reach answer, for the whole request', async () => {
    const turn = (await assistTurn()).replace(/\s+/g, ' ')
    // The flag is noted by an out-of-reach refusal…
    expect(turn).toContain(
      "if (result.status === 'refused' && result.reason === 'out-of-reach') yield* spec.outOfReach.note"
    )
    // …and every later call that is not read-only reads the words instead of running.
    expect(turn).toContain(
      'if ((yield* spec.outOfReach.said) && !spec.tools.readOnly(call.name)) return { content: NOTHING_MORE_WORDS, denied: false, failed: true }'
    )
    // The flag is kept with the request (DEC-1981 point 3), across a tap or a resume, and starts
    // clear in each new request: one wrapped caller per conversation does the same here.
    // Read across the builder's session files: where the request state sits moves between them.
    const dir = join(REPO_ROOT, 'src/cli/commands')
    const names = [...new Bun.Glob('assist-*.ts').scanSync(dir)].filter(
      (name) => !name.endsWith('.test.ts')
    )
    const session = (await Promise.all(names.map((name) => readFile(join(dir, name), 'utf-8'))))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(session).toContain('said: Effect.sync(() => state.outOfReach)')
    expect(session).toMatch(/outOfReach: false/)
  })

  const OUT_OF_REACH =
    '{"status":"refused","reason":"out-of-reach","summary":"Slack is not reachable."}'
  const DONE = '{"status":"done","changed":["tables.Tasks"]}'

  const recorder = (answers: Readonly<Record<string, string>>) => {
    const made: string[] = []
    const call = (name: string): Effect.Effect<McpToolResult, unknown> =>
      Effect.sync(() => {
        made.push(name)
        return { text: answers[name] ?? DONE, isError: false }
      })
    return { made, call }
  }

  test('after an out-of-reach answer, a write is not made and reads the builder’s words', async () => {
    const { made, call } = recorder({ sovrium_add_automation: OUT_OF_REACH })
    const guarded = stopAfterOutOfReach(call)
    const first = await Effect.runPromise(guarded('sovrium_add_automation', {}))
    expect(first.text).toBe(OUT_OF_REACH)
    const write = await Effect.runPromise(guarded('sovrium_add_fields', {}))
    expect(write).toEqual({ text: NOTHING_MORE_WORDS, isError: true })
    // A read-only operation still runs.
    const read = await Effect.runPromise(guarded('sovrium_where_is', {}))
    expect(read.text).toBe(DONE)
    expect(made).toEqual(['sovrium_add_automation', 'sovrium_where_is'])
  })

  test('writes run before any out-of-reach answer, and the next request starts clean', async () => {
    const { made, call } = recorder({ sovrium_add_automation: OUT_OF_REACH })
    const first = stopAfterOutOfReach(call)
    await Effect.runPromise(first('sovrium_add_fields', {}))
    await Effect.runPromise(first('sovrium_add_automation', {}))
    const next = stopAfterOutOfReach(call)
    expect((await Effect.runPromise(next('sovrium_add_fields', {}))).text).toBe(DONE)
    expect(made).toEqual(['sovrium_add_fields', 'sovrium_add_automation', 'sovrium_add_fields'])
  })

  test('only the read-only operations count as reads, under any form’s prefix', () => {
    expect(isReadOnlyTool('sovrium_where_is')).toBe(true)
    expect(isReadOnlyTool('studio_where_is')).toBe(true)
    expect(isReadOnlyTool('sovrium_add_fields')).toBe(false)
    expect(isReadOnlyTool('sovrium_remove')).toBe(false)
  })

  test('a question asked in words is answered as a new request, reminded of the one it ended', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-eval-builder-'))
    try {
      const rootFile = join(dir, 'app.yaml')
      // The app as it now stands: the follow-up reads the file, not the scenario's first state.
      const now = `${UNIQUE_EMAIL.project['app.yaml'] ?? ''}\n`.replace(
        /^(\s+)name: customers$/m,
        '$1name: patients'
      )
      await writeFile(rootFile, now)
      const added = '{"status":"done","changed":[{"kind":"entity","name":"Suppliers"}]}'
      const opening = await Effect.runPromise(
        builderFollowUp(
          UNIQUE_EMAIL,
          rootFile,
          'Yes, add them.'
        )({
          said: '**Suppliers** don’t exist yet. Shall I add them?',
          calls: [
            {
              name: 'sovrium_add_entities',
              args: { entities: [{ name: 'Suppliers' }] },
              answer: added,
            },
            // A read and a refusal leave no card, as the builder shows none for them.
            {
              name: 'sovrium_where_is',
              args: {},
              answer: '{"status":"done","changed":[{"kind":"entity","name":"X"}]}',
            },
            {
              name: 'sovrium_add_page',
              args: {},
              answer: '{"status":"refused","reason":"invalid-arguments"}',
            },
          ],
        })
      )
      const card = builderWords('en').change(
        { id: '', name: 'sovrium_add_entities', arguments: { entities: [{ name: 'Suppliers' }] } },
        JSON.parse(added)
      )
      expect(card.length).toBeGreaterThan(0)
      expect(opening).toEqual(
        openingMessages({
          locale: 'en',
          app: Bun.YAML.parse(now),
          earlier: [
            {
              person: UNIQUE_EMAIL.request,
              said: 'Suppliers don’t exist yet. Shall I add them?',
              cards: [card],
            },
          ],
          text: 'Yes, add them.',
        }).map((message) => ({ role: message.role, content: message.content }))
      )
      expect(opening.at(-1)).toEqual({ role: 'user', content: 'Yes, add them.' })
      expect(JSON.stringify(opening)).toContain('Patients')
      // A file that cannot be read opens with no digest, as the builder opens with no app.
      const unread = await Effect.runPromise(
        builderFollowUp(UNIQUE_EMAIL, join(dir, 'missing.yaml'), 'Yes.')({ said: '', calls: [] })
      )
      expect(unread).toEqual(
        openingMessages({
          locale: 'en',
          app: undefined,
          earlier: [{ person: UNIQUE_EMAIL.request, said: undefined, cards: [] }],
          text: 'Yes.',
        }).map((message) => ({ role: message.role, content: message.content }))
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('the window sends a reply in words as a new message: a fresh request id, no inReplyTo', async () => {
    // What the harness plays rests on these: the window sends the words alone, the desktop mints
    // an id for a message that names none, and the session opens a fresh request for that id.
    expect(await sourceOf('desktop/src/editor/ipc.ts')).toContain(
      "invoke('builder_send', { text, ...reply })"
    )
    expect(await sourceOf('desktop/src/editor/chat/use-chat-actions.ts')).toContain(
      "dispatch({ kind: 'sent', text }) void builderSend(text).catch("
    )
    expect(await sourceOf('desktop/src-tauri/src/builders.rs')).toContain(
      'None => desktop_session::new_request_id()?'
    )
    const session = await sourceOf('src/cli/commands/assist-session.ts')
    expect(session).toContain('const state = freshRequest(frame.id, text)')
    expect(session).toContain('const earlier = rememberedFor(core, state)')
  })

  test('the window sends a tapped choice in the request that asked, which goes on', async () => {
    // The other half (`chooses`): the harness resumes the paused request on a tap, as the session
    // does for a message that carries the id of a request it holds (DEC-2126 amendment A3).
    expect(await sourceOf('desktop/src/editor/chat/use-chat-actions.ts')).toContain(
      'void builderSend(choice, { inReplyTo: questionId, ...(running ? { id: turnId } : {}), })'
    )
    const session = await sourceOf('src/cli/commands/assist-session.ts')
    expect(session).toContain('const known = core.requests.get(frame.id)')
    expect(session).toContain('if (known?.held !== undefined && !known.stopped) {')
  })
})
