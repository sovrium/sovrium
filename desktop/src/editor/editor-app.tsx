/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor, wired: the views of this directory fed by the builder's frames
 * (`panel-store.ts`) and answering through the window's commands (`ipc.ts`).
 *
 * Before the builder is ready in a window with no app, the window shows
 * Welcome, then the AI choice, and makes the app (`welcome/first-run.tsx`).
 * Once `ready` arrives it shows the panel: Chat, Context and History, Settings
 * in the tabs' place (and the AI choice in Settings' place), or the narrow
 * rail when the person hides it. The panel and the rail are never both drawn.
 * A local model still on its way shows above the message box, and nothing can
 * be sent until it is ready; once ready the line says so until the first
 * message is sent. A window opened with no AI kept (a download stopped before
 * it finished) proposes the models of the AI step there, and choosing one goes
 * on from what arrived.
 *
 * Sovrium's own model runtime (ADR-166), when it is the AI kept: the window
 * reads that choice when the builder names no provider, so the box is open and
 * no model is proposed, and when it names `openai-compatible`, so Settings names
 * the model on this computer only when that choice is kept, never the person's
 * account by its model's name. That choice follows the shell, never a value read
 * once: it is read again on each such `ready`, and the shell's `ai-choice:changed`
 * replaces it at once in every window, a removed choice reading "Not chosen yet".
 * While the shell says the kept model is starting
 * (`own-runtime:state`), the box waits under a quiet line, as for a download;
 * a start that failed says so with the box open; a start ended because another
 * AI was chosen, or for another model, says nothing. A window that gets
 * `no-provider` with that model kept says the AI is starting while no failure
 * was heard, that it did not start after `not-started`, and otherwise the
 * builder's own words. A kept model that stopped on its own (`exited`) says so
 * with the box open; its line, and the one saying it did not start, offer Try
 * again, which keeps the same choice again (`ai_choice_write`, the path that
 * starts it): a message alone never starts it again.
 *
 * Where no AI on this computer is offered (Windows, DEC-1971, from
 * `machine_facts`), a local choice kept there (Ollama, the own runtime, or the
 * person's own server when the shell says it is on this computer) is
 * said not to be available there yet: on the line above the open box, on a
 * refusal (`no-provider`, or the builder's `endpoint-untrusted`), and in
 * Settings. The kept choice is never written or forgotten on its own; a window
 * with no AI kept shows the too-small card's Windows words, with no model.
 *
 * An app just made from the catalogue opens with no records: its first next step
 * (`next` of `app_create`, kept in the panel's state so it outlives Welcome) is
 * said where the account line stood, once the native side has said the sign-in
 * is clear, and until it is taken, closed or the person writes. One made from a
 * tool waits behind the import's report until the person opens it (`held`); the
 * same line then leads to its records kept apart from the app's own pages.
 *
 * What this adds to the views is behaviour only: which command a click sends,
 * when a read is asked for, and which screen shows. Every link opens in the
 * person's browser; nothing here writes the app's configuration.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { errorText, settingsRead, settingsWrite, shellVersions } from '../bridge'
import { ChatTab } from './chat/chat-tab'
import { NextStepLine } from './chat/next-step-line'
import { PaneSignInLine } from './chat/pane-sign-in-line'
import { useChatActions } from './chat/use-chat-actions'
import { ContextTab } from './context/context-tab'
import { copyFor, EDITOR_LOCALES, localeOf, type EditorLocale } from './copy'
import { HistoryTab } from './history/history-tab'
import {
  aiChoiceRead,
  aiChoiceWrite,
  appsList,
  appsOpen,
  appsOpenExisting,
  appPaneShow,
  appPaneSignInRetry,
  builderRead,
  builderRename,
  builderRestore,
  machineFacts,
  noCommandYet,
  onAiChoiceChanged,
  onOwnRuntimeState,
  openExternal,
  openWelcomeWindow,
  quietly,
  revealAppFolder,
} from './ipc'
import { CLOUD_WAITLIST_URL, selfHostingGuideUrl } from './links'
import { EditorPanel, PanelRail, SettingsPanel } from './panel/editor-panel'
import { saysUpdate, UpdateMessage } from './panel/update-message'
import { WindowFrame } from './panel/window-frame'
import { changedTheApp, nextStepShown } from './panel-state'
import { looksSecret } from './secret-paste'
import { useUpdate } from './use-update'
import { aiInUse } from './settings/ai-in-use'
import { RenameForm } from './settings/rename-form'
import { SecretsSheet } from './settings/secrets-sheet'
import { SettingsScreen, type SettingsActions } from './settings/settings-screen'
import { AiSetup } from './welcome/ai-setup'
import { FirstRun } from './welcome/first-run'
import { ModelProgress } from './welcome/model-progress'
import { ownProposalsHere } from './welcome/local-models'
import { ModelProposals } from './welcome/model-step'
import { ScreenPlace } from './welcome/screen'
import {
  getOllama,
  isPending,
  readOwnOffer,
  useLocalModel,
  type LocalModelState,
} from './welcome/use-local-model'
import type {
  AiChoice,
  ListedApp,
  MachineFacts,
  OwnRuntimeStartState,
  OwnRuntimeStatus,
  PanelTab,
  TranscriptItem,
} from './model'
import type { PanelStore } from './panel-store'
import type { ReactElement } from 'react'

/** The language the native side keeps, when it is one the editor speaks. */
const keptLocale = (stored: string | null | undefined): EditorLocale | undefined =>
  EDITOR_LOCALES.find((locale) => locale === stored)

interface SettingsFacts {
  readonly checkUpdates: boolean
  readonly version: string | undefined
}

export interface EditorAppProps {
  readonly store: PanelStore
  /** No app yet: Welcome shows until the builder is ready. */
  readonly firstRun: boolean
  /** "Your apps", when the boot already read it. */
  readonly apps?: readonly ListedApp[]
}

export function EditorApp({
  store,
  firstRun,
  apps: bootApps,
}: EditorAppProps): ReactElement | null {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const { ready } = state
  const { dispatch } = store

  // The person's language wins over the builder's and the computer's: chosen in
  // this window, or kept by the native side from an earlier day (read once at boot).
  const [chosenLocale, setChosenLocale] = useState<EditorLocale | undefined>(undefined)
  const locale = chosenLocale ?? ready?.locale ?? localeOf(navigator.languages)
  const copy = copyFor(locale)
  useEffect(() => {
    void settingsRead().then(
      (settings) => setChosenLocale((chosen) => chosen ?? keptLocale(settings.locale)),
      () => undefined
    )
  }, [])
  const chooseLocale = useCallback((next: EditorLocale) => {
    setChosenLocale(next)
    quietly(settingsWrite({ locale: next }))
  }, [])

  // The AI the person just kept (from Settings, or a local model now ready), or
  // the shell's word that the kept choice changed (`ai-choice:changed`, null once
  // removed): named until the builder's next `ready` that carries the AI it now uses.
  const [keptAi, setKeptAi] = useState<AiChoice | null | undefined>(undefined)
  useEffect(() => {
    if (ready?.provider !== null) setKeptAi(undefined)
  }, [ready])

  const [tab, setTab] = useState<PanelTab>('chat')
  const [hidden, setHidden] = useState(false)
  const [inSettings, setInSettings] = useState(false)
  const [changingAi, setChangingAi] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)
  const [secretsOpen, setSecretsOpen] = useState(false)
  const localModel = useLocalModel()
  const [settingsFacts, setSettingsFacts] = useState<SettingsFacts>({
    checkUpdates: true,
    version: undefined,
  })
  const [apps, setApps] = useState<readonly ListedApp[]>(bootApps ?? [])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // An app behind its import's report names the window too: it is already there.
  const opened = ready ?? state.held?.ready
  useEffect(() => {
    if (opened !== undefined) document.title = opened.app.name
  }, [opened])

  // "Your apps" is the native side's list, re-read each time this window's
  // builder is ready and each time its menu opens: an app opened or closed in
  // another window reaches this one only through that read.
  const readApps = useCallback(() => {
    void appsList().then(setApps, () => undefined)
  }, [])
  useEffect(() => {
    if (ready !== undefined) readApps()
  }, [ready, readApps])

  const read = useCallback(
    (what: 'context' | 'history' | 'conversation') => {
      const id = crypto.randomUUID()
      dispatch({ kind: 'reading', what, id })
      quietly(builderRead(id, what))
    },
    [dispatch]
  )

  // The app's previous conversation, asked once, when the window's builder is
  // first ready: the builder answers it from this app's own transcript.
  const builderReady = ready !== undefined
  useEffect(() => {
    if (builderReady && store.getState().conversation.id === undefined) read('conversation')
  }, [builderReady, read, store])

  const openTab = useCallback(
    (next: PanelTab) => {
      setTab(next)
      setHidden(false)
      if (next !== 'chat') read(next)
    },
    [read]
  )

  // A change arriving while Context is open (a word remembered during a request)
  // is listed at once: the tab reads the app again. Opening the tab reads it already.
  const liveChanges = useMemo(
    () => state.items.filter((item) => item.type === 'change' && !('earlier' in item)).length,
    [state.items]
  )
  const changesSeen = useRef(liveChanges)
  useEffect(() => {
    if (changesSeen.current === liveChanges) return
    changesSeen.current = liveChanges
    if (tab === 'context') read('context')
  }, [liveChanges, tab, read])

  // The going back that just ended has its own line in History: an open History is read again.
  const { goingBack } = state
  const wasGoingBack = useRef(goingBack)
  useEffect(() => {
    const before = wasGoingBack.current
    wasGoingBack.current = goingBack
    if (before === 'agreed' && goingBack === undefined && tab === 'history') read('history')
  }, [goingBack, tab, read])

  const actions = useChatActions(store)

  const sovriumUpdate = useUpdate()
  const { onCheck: onCheckUpdate, forgetAnswer } = sovriumUpdate

  const openSettings = useCallback(() => {
    setInSettings(true)
    forgetAnswer()
    void settingsRead().then(
      (settings) =>
        setSettingsFacts((facts) => ({ ...facts, checkUpdates: settings.checkUpdates })),
      () => undefined
    )
    void shellVersions().then(
      (versions) => setSettingsFacts((facts) => ({ ...facts, version: versions.shell })),
      () => undefined
    )
  }, [forgetAnswer])

  const openRename = useCallback(() => {
    dispatch({ kind: 'rename-opened' })
    setRenaming(true)
  }, [dispatch])

  const onRenameFromMenu = useCallback(() => {
    openSettings()
    openRename()
  }, [openSettings, openRename])

  const saveName = useCallback(
    (name: string) => {
      const id = crypto.randomUUID()
      dispatch({ kind: 'renaming', id })
      void builderRename(id, name).catch((error: unknown) =>
        dispatch({ kind: 'rename-failed', text: errorText(error) })
      )
    },
    [dispatch]
  )

  // A name written closes the form; the new name arrives with the builder's next `ready`.
  const renameState = state.rename.state.kind
  useEffect(() => {
    if (renameState === 'written') setRenaming(false)
  }, [renameState])

  const settingsActions = useMemo<SettingsActions>(
    () => ({
      // Settings opens on its rows next time, never on a rename left open.
      onBack: () => {
        setInSettings(false)
        setRenaming(false)
      },
      onRename: openRename,
      onPutOnline: () => quietly(openExternal(CLOUD_WAITLIST_URL)),
      onHostYourself: () => quietly(openExternal(selfHostingGuideUrl(locale))),
      onSecrets: () => setSecretsOpen(true),
      onShowFolder: () => quietly(revealAppFolder()),
      onChangeAi: () => setChangingAi(true),
      onOwnTool: noCommandYet,
      onLocale: chooseLocale,
      onUpdates: (on) => {
        setSettingsFacts((facts) => ({ ...facts, checkUpdates: on }))
        quietly(settingsWrite({ checkUpdates: on }))
      },
      onCheckUpdate,
    }),
    [locale, openRename, chooseLocale, onCheckUpdate]
  )

  const onDraft = useCallback((text: string) => dispatch({ kind: 'draft', text }), [dispatch])

  /** A native command of the panel's: its refusal is one sentence, shown as is. */
  const telling = useCallback((command: Promise<unknown>) => {
    setNotice(undefined)
    void command.catch((error: unknown) => setNotice(errorText(error)))
  }, [])

  const onOpenApp = useCallback(
    (listed: ListedApp) => {
      if (!listed.here) telling(appsOpen(listed.id))
    },
    [telling]
  )
  const onNewApp = useCallback(() => telling(openWelcomeWindow()), [telling])
  const onOpenExisting = useCallback(() => telling(appsOpenExisting()), [telling])

  const nextStep = nextStepShown(state)
  const nextStepDone = useCallback(() => dispatch({ kind: 'next-step-done' }), [dispatch])
  // The line goes once the page was opened: refused, it stays, under the native side's sentence.
  const bringIn = nextStep?.bringIn
  const onBring =
    bringIn === undefined ? undefined : () => telling(appPaneShow(bringIn).then(nextStepDone))
  const apart = nextStep?.records
  const records =
    apart === undefined
      ? undefined
      : { all: apart.all, onShow: () => telling(appPaneShow(apart.path).then(nextStepDone)) }
  const { state: download, pull, retry, stop } = localModel

  // A local model now ready is the AI of every app at once: Settings names it
  // without waiting for the builder's next `ready` (the native side wrote it).
  const readyModel = download?.phase === 'ready' ? download.model : undefined
  const readyKind = download?.door === 'own' ? 'sovrium-local' : 'ollama'
  useEffect(() => {
    if (readyModel !== undefined) setKeptAi({ kind: readyKind, model: readyModel })
  }, [readyModel, readyKind])

  // The kept choice follows the shell, never a value read once (ADR-166 D7): each
  // new `ready` that names no provider, or one that may be the own runtime's
  // loopback (`openai-compatible`), reads it again, and its answer replaces what
  // was read before; a `ready` naming another provider forgets it. The shell's
  // `ai-choice:changed` replaces it at once, and a read still on its way then
  // lands on nothing. Only Sovrium's own runtime counts here, the AI it starts on demand.
  const unnamed =
    ready !== undefined && (ready.provider === null || ready.provider.kind === 'openai-compatible')
  const [kept, setKept] = useState<AiChoice | null | undefined>(undefined)
  // The shell's word on whether the kept choice runs on this computer; the window never reads an address.
  const [keptHere, setKeptHere] = useState(false)
  const keptReads = useRef(0)
  useEffect(() => {
    keptReads.current += 1
    const asked = keptReads.current
    if (!unnamed) {
      setKept(undefined)
      return
    }
    const answer = (choice: AiChoice | null, here = false) => {
      if (keptReads.current !== asked) return
      setKept(choice)
      setKeptHere(here)
    }
    void aiChoiceRead().then(
      (view) => answer(view.choice, view.onThisComputer === true),
      () => answer(null)
    )
  }, [ready, unnamed])
  useEffect(
    () =>
      onAiChoiceChanged(({ choice, onThisComputer }) => {
        keptReads.current += 1
        setKept(choice)
        setKeptAi(choice)
        setKeptHere(onThisComputer === true)
      }),
    []
  )
  // The latest word wins: this window's, or the shell's since, over what was read.
  const current = keptAi === undefined ? kept : keptAi
  const ownKept = current?.kind === 'sovrium-local' ? current : undefined
  // An AI on this computer kept, by either door or the person's own server the shell says
  // is here: refused where none is offered.
  const localKept =
    current?.kind === 'ollama' ||
    current?.kind === 'sovrium-local' ||
    (current?.kind === 'openai-compatible' && keptHere)
      ? current
      : undefined
  const [machine, setMachine] = useState<MachineFacts | undefined>(undefined)
  const notHere = machine?.localAi === false && localKept !== undefined
  const localIsKept = localKept !== undefined
  useEffect(() => {
    if (!localIsKept || machine !== undefined) return
    void machineFacts().then(setMachine, () => undefined)
  }, [localIsKept, machine])
  // Where the AI runs comes from the kept choice's kind, never the model's name:
  // `openai-compatible` is the own runtime only when the kept choice is `sovrium-local`.
  const provider = ready?.provider ?? null
  const named =
    provider?.kind === 'openai-compatible' && ownKept !== undefined
      ? { kind: ownKept.kind, model: provider.model }
      : provider

  // The shell's word on the own runtime starting its kept model; another model's is not this window's.
  const [start, setStart] = useState<OwnRuntimeStartState | undefined>(undefined)
  useEffect(() => onOwnRuntimeState(setStart), [])
  const startHere = start !== undefined && start.model === ownKept?.model ? start : undefined
  // A start that failed, or a model that stopped on its own, in the window's words.
  const startFailure =
    startHere?.state !== 'failed'
      ? undefined
      : startHere.code === 'not-started'
        ? copy.localModel.runtimeNotStarted
        : startHere.code === 'exited'
          ? copy.localModel.runtimeStopped
          : undefined
  // Try again keeps the same choice again: the shell starts it on that write (ADR-166).
  const [retryProblem, setRetryProblem] = useState<string | undefined>(undefined)
  useEffect(() => setRetryProblem(undefined), [start])
  const keepAgain = useCallback((choice: AiChoice) => {
    setRetryProblem(undefined)
    void aiChoiceWrite({ kind: choice.kind, model: choice.model }).catch((error: unknown) =>
      setRetryProblem(errorText(error))
    )
  }, [])
  const runtimeLine: LocalModelState | undefined = notHere
    ? { model: localKept.model, phase: 'failed', percent: 0, problem: copy.localModel.notHere }
    : startHere?.state === 'starting'
      ? { model: startHere.model, phase: 'runtime-starting', percent: 0 }
      : startHere !== undefined && startFailure !== undefined
        ? {
            model: startHere.model,
            phase: 'failed',
            percent: 0,
            problem: retryProblem ?? startFailure,
          }
        : undefined
  const starting = runtimeLine?.phase === 'runtime-starting'

  // `no-provider` with the own runtime kept is worded by the shell's last word on it: still
  // starting while no failure was heard, not started after `not-started`, stopped after
  // `exited`; else the builder's words. A local choice kept where none is offered reads
  // that it is not available here, for the builder's own refusal of it too. A request that
  // had already changed the app keeps the builder's words: they say what was done.
  const noProviderWords = notHere
    ? copy.localModel.notHere
    : ownKept === undefined
      ? undefined
      : startHere?.state !== 'failed'
        ? copy.chat.runtimeStarting
        : startFailure
  const items = useMemo<readonly TranscriptItem[]>(
    () =>
      noProviderWords === undefined
        ? state.items
        : state.items.map((item) =>
            item.type === 'error' &&
            (item.code === 'no-provider' || (notHere && item.code === 'endpoint-untrusted')) &&
            !changedTheApp(state.items, item.turnId)
              ? { ...item, text: noProviderWords }
              : item
          ),
    [noProviderWords, notHere, state.items]
  )

  // Ready stays said above the message box until the person's first message;
  // a later download says it again once it ends.
  const pending = isPending(download)
  const [sentSinceReady, setSentSinceReady] = useState(false)
  useEffect(() => {
    if (pending) setSentSinceReady(false)
  }, [pending])
  const chatActions = useMemo(
    () => ({
      ...actions,
      onSend: (text: string) => {
        setSentSinceReady(true)
        actions.onSend(text)
      },
    }),
    [actions]
  )

  // No AI kept and no download known to this window (one stopped before it
  // finished, before Sovrium opened again): the AI step's models are proposed
  // above the message box, and choosing one goes on from what arrived.
  // A local choice kept where none is offered is still the AI kept: the box is open.
  const noAi =
    ready !== undefined &&
    (keptAi === undefined
      ? (ready.provider ?? ownKept ?? (notHere ? localKept : null))
      : keptAi) === null
  const proposing = noAi && kept !== undefined && download === undefined
  // The own runtime's offer, once read: `status` undefined where it is not offered.
  const [offer, setOffer] = useState<{ readonly status: OwnRuntimeStatus | undefined } | undefined>(
    undefined
  )
  useEffect(() => {
    if (!proposing || offer !== undefined) return
    // Read beside the computer's facts: the own runtime's models, where it is offered.
    void Promise.all([machineFacts(), readOwnOffer()]).then(
      ([facts, offered]) => {
        setOffer({ status: offered })
        setMachine(facts)
      },
      () => undefined
    )
  }, [proposing, offer])
  const ownProposals =
    machine === undefined || offer === undefined
      ? undefined
      : ownProposalsHere(machine.memoryGb, offer.status)

  const secrets = (
    <SecretsSheet
      open={secretsOpen}
      copy={copy.secrets}
      onClose={() => setSecretsOpen(false)}
    />
  )

  const { view: update, check: updateCheck } = sovriumUpdate
  const updateReady = saysUpdate(update)
  const updateMessage = updateReady ? (
    <UpdateMessage
      update={update}
      copy={copy.update}
      actions={sovriumUpdate.actions}
    />
  ) : undefined

  if (ready === undefined) {
    if (!firstRun) return null
    // Welcome does not offer an update. One already asked for, from the tray or
    // another window, is said here too: it is about to close this window.
    const installing = update !== undefined && update.step.kind !== 'idle'
    return (
      <>
        <FirstRun
          locale={locale}
          copy={copy}
          localModel={localModel}
          onLocale={chooseLocale}
          dispatch={dispatch}
        />
        {installing && (
          <div className="fixed inset-x-0 bottom-3 mx-auto w-full max-w-md">{updateMessage}</div>
        )}
      </>
    )
  }

  const app = ready.app
  if (hidden)
    return (
      <WindowFrame>
        <PanelRail
          app={app}
          copy={copy}
          onOpen={openTab}
          updateReady={updateReady}
        />
      </WindowFrame>
    )
  if (inSettings && changingAi)
    return (
      <WindowFrame>
        <SettingsPanel>
          <ScreenPlace.Provider value="panel">
            <AiSetup
              copy={copy}
              localModel={localModel}
              firstApp={false}
              onBack={() => setChangingAi(false)}
              onKept={async (choice) => {
                setKeptAi(choice)
                setChangingAi(false)
              }}
              onPulling={() => undefined}
            />
          </ScreenPlace.Provider>
        </SettingsPanel>
      </WindowFrame>
    )
  if (inSettings)
    return (
      <WindowFrame>
        <SettingsPanel>
          <SettingsScreen
            renaming={
              renaming ? (
                <RenameForm
                  current={app.name}
                  saving={state.rename.state.kind === 'saving'}
                  problem={
                    state.rename.state.kind === 'refused' ? state.rename.state.text : undefined
                  }
                  copy={copy}
                  onSave={saveName}
                  onCancel={() => setRenaming(false)}
                />
              ) : undefined
            }
            appName={app.name}
            aiInUse={
              notHere
                ? aiInUse(localKept, copy, false, true)
                : aiInUse(keptAi === undefined ? (named ?? ownKept ?? null) : keptAi, copy)
            }
            locale={locale}
            checkUpdates={settingsFacts.checkUpdates}
            update={updateMessage}
            updateCheck={{
              running: updateCheck.running,
              // An update found speaks for itself, in the message above.
              answer:
                updateCheck.answer === undefined || updateCheck.answer === 'offer'
                  ? undefined
                  : copy.update.answers[updateCheck.answer],
            }}
            version={settingsFacts.version}
            copy={copy}
            actions={settingsActions}
          />
        </SettingsPanel>
        {secrets}
      </WindowFrame>
    )
  return (
    <WindowFrame>
      <EditorPanel
        app={app}
        apps={apps}
        copy={copy}
        tab={tab}
        onTab={openTab}
        onHide={() => setHidden(true)}
        onSettings={openSettings}
        onOpenApp={onOpenApp}
        onRename={onRenameFromMenu}
        onNewApp={onNewApp}
        onOpenExisting={onOpenExisting}
        onMenuOpen={readApps}
        update={updateMessage}
        notice={
          notice === undefined ? undefined : { text: notice, onClose: () => setNotice(undefined) }
        }
        panels={{
          chat: (
            <ChatTab
              items={items}
              busy={state.busy}
              goingBack={goingBack}
              draft={state.draft}
              onDraft={onDraft}
              copy={copy}
              actions={chatActions}
              looksSecret={looksSecret}
              waiting={pending || noAi || starting}
              status={
                nextStep !== undefined ? (
                  <NextStepLine
                    copy={copy}
                    onBring={onBring}
                    records={records}
                    onClose={nextStepDone}
                  />
                ) : (
                  <PaneSignInLine
                    state={state.paneSignIn}
                    copy={copy.chat}
                    onRetry={() => quietly(appPaneSignInRetry())}
                  />
                )
              }
              onOpenSecrets={() => setSecretsOpen(true)}
              notice={
                download !== undefined && (pending || !sentSinceReady) ? (
                  <ModelProgress
                    state={download}
                    copy={copy.localModel}
                    look="line"
                    onGetOllama={getOllama}
                    onRetry={retry}
                    onStop={stop}
                  />
                ) : runtimeLine !== undefined ? (
                  <ModelProgress
                    state={runtimeLine}
                    copy={copy.localModel}
                    look="line"
                    onGetOllama={getOllama}
                    onRetry={
                      !notHere && ownKept !== undefined && startFailure !== undefined
                        ? () => keepAgain(ownKept)
                        : undefined
                    }
                  />
                ) : proposing && machine !== undefined && offer !== undefined ? (
                  <ModelProposals
                    machine={machine}
                    own={ownProposals === undefined ? undefined : { proposals: ownProposals }}
                    copy={copy.modelStep}
                    onChoose={(model) => pull(model, ownProposals === undefined ? 'ollama' : 'own')}
                    onOwnKey={() => {
                      openSettings()
                      setChangingAi(true)
                    }}
                  />
                ) : undefined
              }
            />
          ),
          context: (
            <ContextTab
              read={state.context.state}
              locale={locale}
              copy={copy.context}
            />
          ),
          history: (
            <HistoryTab
              read={state.history.state}
              locale={locale}
              copy={copy.history}
              underWay={goingBack === undefined ? undefined : copy.chat.goingBack[goingBack]}
              onGoBack={(entry) => {
                // The builder answers with a card that counts what changes;
                // it lands in the chat, so the person is taken there to see it.
                if (store.getState().goingBack !== undefined) return
                openTab('chat')
                dispatch({ kind: 'going-back', step: 'asked' })
                telling(
                  builderRestore(entry.id).catch((error: unknown) => {
                    dispatch({ kind: 'going-back-not-sent' })
                    throw error
                  })
                )
              }}
            />
          ),
        }}
      />
      {secrets}
    </WindowFrame>
  )
}
