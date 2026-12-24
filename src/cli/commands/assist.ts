/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium assist --apps <list> --app <id>`: the desktop app's builder for one
 * app of its list ([internal ref] A3). The desktop app starts one per open
 * window; a person never types it.
 *
 * It speaks one JSON frame per line on its own stdio, keyed with the key the
 * desktop sent in `hello`, and serves nothing else: no port, no
 * HTTP, no configuration transport over the network. It changes the
 * app only through the window form's typed edit operations, driven by the one
 * AI the person chose.
 *
 * The app is the list's entry with `--app`, read once at start: an id the list
 * no longer holds stops the command with one plain line, before stdout is
 * touched. `--check` checks the AI the person chose, answers once and ends:
 * it opens no app and writes nothing.
 */

import { Effect, Option } from 'effect'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { chooseWindowApp } from '@/domain/models/api/config'
import { decodeBuilderInboundFrame } from '@/domain/models/api/config/builder-channel'
import { fetchModelList, listNamesModel } from '@/infrastructure/ai/provider-account-check'
import {
  createLineSplitter,
  isChannelKey,
  keyMatches,
} from '@/infrastructure/computer/computer-desktop-frames'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  reserveStdoutForDesktopFrames,
  writeDesktopFrame,
} from '@/infrastructure/logging/log-format'
import { openCheckpointStore, type CheckpointStore } from './assist-checkpoints'
import { createConsentBook, heldPlanOf } from './assist-consent'
import { createHistory, type History } from './assist-history'
import { readBuilderAppIdentity } from './assist-identity'
import {
  checkLocalEndpoint,
  errorWords,
  localEndpointOf,
  malformedAddressOf,
  modelListHeadersOf,
  modelListUrlOf,
  type BuilderErrorWords,
  type BuilderLocale,
} from './assist-provider'
import { conversationEntries, replayOf } from './assist-replay'
import { createAssistSession, type OutFrame, type RestoreOutcome } from './assist-session'
import { windowTools, type LastWrite } from './assist-tools'
import { leadsInsideFolder, openTranscript } from './assist-transcript'
import { runByHandInApp } from './mcp-apps'
import { readServedApps, type ServedApp } from './mcp-apps-list'
import type { ChosenProvider } from './assist-session-core'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

/** The longest line the builder reads; a longer one is dropped whole. */
const MAX_LINE_BYTES = 262_144

/** The listed app with `appId`, or a stop naming it. */
const chosenApp = async (listPath: string, appId: string): Promise<ServedApp> => {
  const listed = await readServedApps(listPath)
  const apps = listed.kind === 'listed' ? listed.apps : []
  const choice = chooseWindowApp(
    apps.map((app) => app.listed),
    appId
  )
  const app =
    choice.kind === 'refused'
      ? undefined
      : apps.find((candidate) => candidate.listed.id === choice.app.id)
  return app ?? stopCommand(1, `[assist] The app "${appId}" is not in the list of your apps.`)
}

/** Read stdin line by line until it ends. */
const readLines = async (onLine: (line: string) => void): Promise<void> => {
  const splitter = createLineSplitter(
    {
      onLine,
      onOversize: (bytes) => {
        printStderr(`[assist] a line of ${String(bytes)} bytes, over the limit, was dropped`)
      },
    },
    MAX_LINE_BYTES
  )
  for await (const chunk of Bun.stdin.stream()) splitter.feed(chunk)
  splitter.finish()
}

type Session = ReturnType<typeof createAssistSession>

/** The window's own pieces: its History tab, its consent cards and its last write. */
const windowParts = (app: ServedApp, send: (frame: OutFrame) => void, locale: BuilderLocale) => {
  const history = createHistory(app)
  const consents = createConsentBook(locale)
  const last: LastWrite = { before: undefined, after: undefined }
  const restore = async (checkpointId: string, consented?: string): Promise<RestoreOutcome> => {
    const answer = await history.restore(checkpointId, consented)
    if (answer.kind === 'needs-consent')
      return {
        restored: false,
        answer: consents.open({
          turnId: undefined,
          subject: { source: 'restore', checkpointId },
          kind: answer.card,
          planHash: answer.planHash,
          losses: answer.losses,
          sendsOutside: answer.sendsOutside,
        }),
      }
    if (answer.kind === 'refused')
      return { restored: false, answer: { type: 'error', code: 'internal', text: answer.text } }
    return { restored: answer.kind === 'restored', answer: undefined }
  }
  const undo = async (changeId: string, consented?: string): Promise<OutFrame | undefined> => {
    const answer = await history.undo(changeId, consented)
    if (answer.kind === 'needs-consent')
      return consents.open({
        turnId: undefined,
        subject: { source: 'undo', changeId },
        kind: 'open-to-anyone',
        ...heldPlanOf(answer.held),
      })
    return answer.kind === 'refused'
      ? { type: 'error', code: 'internal', text: answer.text }
      : undefined
  }
  const read = (what: 'history' | 'context', id: string): OutFrame =>
    what === 'history'
      ? { type: 'history', id, entries: history.entries() }
      : { type: 'context', id, terms: [], rules: [] }
  return { history, consents, last, restore, undo, read, send }
}

/**
 * Keep the checkpoints a change of the kept conversation names, drop the
 * others, and list those kept again in History.
 */
const keepCheckpoints = async (
  history: History,
  store: CheckpointStore,
  lines: Parameters<typeof conversationEntries>[0]
): Promise<void> => {
  const named = new Set(
    conversationEntries(lines, () => true).flatMap((entry) => entry.checkpointId ?? [])
  )
  await store.keepOnly(named)
  history.adopt(store, await store.load())
}

/** Open the window `hello` describes: its session, or nothing when the hello is refused. */
const openWindow = async (
  listPath: string,
  app: ServedApp,
  send: (frame: OutFrame) => void,
  frame: Extract<BuilderInboundFrame, { type: 'hello' }>
): Promise<Session | undefined> => {
  if (await leadsInsideFolder(frame.transcriptDir, app.folder)) {
    send({
      type: 'error',
      code: 'internal',
      text:
        frame.locale === 'fr'
          ? 'Le dossier de la conversation doit être en dehors du dossier de l’app. Rien n’a été écrit.'
          : "The conversation folder must be outside the app's folder. Nothing was written.",
    })
    return undefined
  }
  const parts = windowParts(app, send, frame.locale)
  const [identity, transcript, checkpoints] = await Promise.all([
    readBuilderAppIdentity(app),
    openTranscript(frame.transcriptDir, Date.now()),
    openCheckpointStore(frame.transcriptDir),
  ])
  await keepCheckpoints(parts.history, checkpoints, await transcript.lines())
  const session = createAssistSession({
    ...parts,
    tools: windowTools({ listPath, app, history: parts.history, last: parts.last }),
    locale: frame.locale,
    identity,
    readIdentity: async () => readBuilderAppIdentity(app),
    setBrand: async (args) => runByHandInApp(app, 'set_brand', args),
    transcript,
    // Read before this window says anything: only what earlier windows said.
    replay: replayOf(await transcript.lines()),
  })
  session.ready()
  const left = await transcript.takeInterrupted()
  left.forEach((item) => {
    send({ type: 'stopped', turnId: item.turnId, done: item.done, notDone: item.notDone })
  })
  return session
}

/**
 * The builder of one window, from its first frame to the end of stdin. The
 * first frame must be a `hello` carrying a key; every later frame must carry
 * that key, or it is dropped unread. Frames that arrive while the window opens
 * wait for it, in order.
 */
const runBuilder = async (listPath: string, app: ServedApp): Promise<void> => {
  reserveStdoutForDesktopFrames()
  const channel: { key: string | undefined; opened: Promise<Session | undefined> } = {
    key: undefined,
    opened: Promise.resolve(undefined),
  }
  const send = (frame: OutFrame): void => {
    if (channel.key === undefined) return
    // The key last, so no frame can carry another.
    writeDesktopFrame(`${JSON.stringify({ v: 1, ...frame, k: channel.key })}\n`)
  }
  await readLines((line) => {
    const parsed = parseJsonText(line)
    const k = (parsed as { readonly k?: unknown } | undefined)?.k
    const decoded = decodeBuilderInboundFrame(parsed)
    if (channel.key === undefined) {
      if (Option.isNone(decoded) || decoded.value.type !== 'hello' || !isChannelKey(k)) return
      channel.key = k
      channel.opened = openWindow(listPath, app, send, decoded.value)
      return
    }
    if (!keyMatches(channel.key, k) || Option.isNone(decoded)) return
    const frame = decoded.value
    channel.opened = channel.opened.then((session) => {
      session?.handle(frame)
      return session
    })
  })
  const session = await channel.opened
  await session?.close()
}

/** The flags `sovrium assist` reads. */
/** What `--check` remembers between frames: the key stays inside `provider`. */
interface CheckState {
  key: string | undefined
  locale: BuilderLocale
  provider: ChosenProvider | undefined
  answered: Promise<void> | undefined
}

/**
 * The provider as a request would reach it: a model on this computer at the
 * address its check names, or why its check refused it. An address whose host
 * has an empty label is refused before anything is sent.
 */
const calledProvider = async (
  chosen: ChosenProvider
): Promise<ChosenProvider | 'provider-unreachable' | 'endpoint-untrusted'> => {
  if (malformedAddressOf(chosen) !== undefined) return 'endpoint-untrusted'
  const local = localEndpointOf(chosen)
  if (local === undefined || (chosen.kind !== 'ollama' && chosen.kind !== 'openai-compatible'))
    return chosen
  const check = await Effect.runPromise(checkLocalEndpoint(local.baseUrl, local.localModel))
  return check.kind === 'refused' ? check.code : { ...chosen, baseUrl: check.baseUrl }
}

/**
 * Why the chosen AI may not be kept, or nothing when it may (`sovrium assist
 * --check`): a model on this computer is checked as before a request, then
 * the provider's list of models, asked at the address a request would go to,
 * must name the model. One request, no model words.
 */
const refusalOfChoice = async (
  chosen: ChosenProvider | undefined
): Promise<Exclude<BuilderErrorWords['code'], 'internal'> | undefined> => {
  if (chosen === undefined) return 'no-provider'
  const provider = await calledProvider(chosen)
  if (typeof provider === 'string') return provider
  const url = modelListUrlOf(provider)
  if (url === undefined) return 'provider-unreachable'
  const apiKey = provider.kind === 'ollama' ? undefined : provider.apiKey
  const direct = localEndpointOf(provider) !== undefined
  const list = await Effect.runPromise(
    fetchModelList(url, apiKey, modelListHeadersOf(provider), direct)
  )
  if (list.kind === 'refused-key') return 'provider-refused-key'
  if (list.kind === 'unreachable') return 'provider-unreachable'
  return listNamesModel(list.ids, provider.model) ? undefined : 'model-missing'
}

const answerCheck = async (state: CheckState, id: string): Promise<void> => {
  const code = await refusalOfChoice(state.provider)
  const frame =
    code === undefined
      ? { type: 'checked', id, ok: true }
      : { type: 'checked', id, ok: false, code, text: errorWords(code, state.locale).text }
  writeDesktopFrame(`${JSON.stringify({ v: 1, ...frame, k: state.key })}\n`)
}

/** One `--check` line: the first must be a keyed `hello`; a `check` is answered once. */
const onCheckLine = (state: CheckState, line: string): void => {
  const parsed = parseJsonText(line)
  const decoded = decodeBuilderInboundFrame(parsed)
  if (Option.isNone(decoded)) return
  const { k } = parsed as { readonly k?: unknown }
  const frame = decoded.value
  if (state.key === undefined) {
    if (frame.type !== 'hello' || !isChannelKey(k)) return
    state.key = k
    state.locale = frame.locale
    return
  }
  if (!keyMatches(state.key, k) || state.answered !== undefined) return
  if (frame.type === 'provider') state.provider = frame.provider ?? undefined
  if (frame.type === 'check') state.answered = answerCheck(state, frame.id)
}

/** `--check`: read the chosen AI and one `check`, answer one `checked`, and end. */
const runProviderCheck = async (): Promise<void> => {
  reserveStdoutForDesktopFrames()
  const state: CheckState = {
    key: undefined,
    locale: 'en',
    provider: undefined,
    answered: undefined,
  }
  const splitter = createLineSplitter(
    { onLine: (line) => onCheckLine(state, line), onOversize: () => undefined },
    MAX_LINE_BYTES
  )
  for await (const chunk of Bun.stdin.stream()) {
    splitter.feed(chunk)
    if (state.answered !== undefined) break
  }
  splitter.finish()
  await state.answered
}

export const assistFlags = defineFlags({
  apps: flag.value('--apps'),
  app: flag.value('--app'),
  check: flag.switch('--check'),
})

/** `sovrium assist`: the desktop app's builder for one listed app, or `--check` of a provider. */
export const assistCommand = withFlagsAsync(
  assistFlags,
  async ({ flags: { apps, app, check } }) => {
    if (check) return runProviderCheck()
    if (apps === undefined || app === undefined)
      return stopCommand(1, '[assist] The desktop app starts this command with --apps and --app.')
    return runBuilder(apps, await chosenApp(apps, app))
  }
)
