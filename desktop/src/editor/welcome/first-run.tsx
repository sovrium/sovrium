/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A window with no app yet, wired: Welcome, the door, the AI choice, then the
 * app made in this same window ([internal ref] points 1, 3 and 4, [internal ref] point 2),
 * until the builder is ready and the panel takes the window.
 *
 * - Each door ends on what to make (`StartDoor`): the person's words, the
 *   ready-made app chosen, or the tool and its export file. The AI choice
 *   comes next when none is kept, the same for every door.
 * - With the person's own account: the key is kept first (`ai_choice_write`),
 *   then `app_create`.
 * - With a local model: `local_model_pull`, and at once `app_create`, so the
 *   app is there while the model arrives.
 * - A Welcome window opened by "New app", whose AI is already kept: the door
 *   makes the app at once, with no AI step, and Welcome names the AI in use.
 * - A confirmed link to a ready-made app goes on as that door, the app chosen:
 *   as it arrives (`start:link`), or taken once on opening
 *   (`start_link_pending`) when it arrived before Welcome listened.
 * - A link to an app package (`sovrium://new?bundle=`, or a configuration's
 *   address) shows its one confirmation on Welcome (`link-consent.tsx`) from
 *   the native inspection, as it arrives (`onBundle`) or held from before
 *   (`bundlePending`). Its yes is the `link` door, with the sha256 of the
 *   inspection the card showed; Not now forgets it (`bundleDiscard`).
 * - The tool door shows its start as it runs, can cancel it (the native side
 *   removes the half-made app), and ends on what came across.
 *
 * No path crosses: the native side chooses the folder and answers an id.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { bundleDiscard, bundlePending, onBundle, type BundleView } from '../../bridge'
import {
  aiChoiceRead,
  appCreate,
  onStartLink,
  onStartProgress,
  quietly,
  saying,
  startCancel,
  startLinkPending,
  startReadyList,
  startToolFile,
  startToolsList,
} from '../ipc'
import { aiInUse } from '../settings/ai-in-use'
import { AiSetup } from './ai-setup'
import { LinkConsent } from './link-consent'
import { Importing, ReadyDoor, ToolDoor, type Listed, type ToolSource } from './start-doors'
import { Welcome, type WelcomeDoor } from './welcome'
import type { EditorCopy, EditorLocale } from '../copy'
import type {
  AiChoiceView,
  ReadyGroup,
  StartDoor,
  StartProgress,
  StartReport,
  StartTool,
} from '../model'
import type { LocalModel } from './use-local-model'
import type { ReactElement } from 'react'

type WelcomeStatus =
  { readonly kind: 'making' } | { readonly kind: 'failed'; readonly text: string } | undefined

type Step = 'welcome' | 'ready' | 'tool' | 'ai' | 'importing'

/** A start through the tool door: its last step, then its report or its refusal. */
interface Import {
  readonly step: StartProgress | undefined
  readonly report: StartReport | undefined
  readonly problem: string | undefined
}

/** A package link's confirmation: what the native side shows, and how the person answered. */
interface LinkState {
  readonly view: BundleView | null
  /** The yes was given and the AI step took the window: the card is not drawn over it. */
  readonly handedOn: boolean
  readonly making: boolean
  readonly problem: string | undefined
}

const NO_LINK: LinkState = { view: null, handedOn: false, making: false, problem: undefined }

const NO_SOURCE: ToolSource = { connect: false, fileChosen: false, token: '', sourceId: '' }
const NO_IMPORT: Import = { step: undefined, report: undefined, problem: undefined }

/** The AI already kept, or null; a read that fails counts as none (the AI step asks). */
const readKept = (): Promise<AiChoiceView['choice']> =>
  aiChoiceRead().then(
    (view) => view.choice,
    () => null
  )

/** A native list, read into what the door screens draw. */
const listOf = <T,>(read: Promise<readonly T[]>, onListed: (listed: Listed<T>) => void): void => {
  onListed({ kind: 'reading' })
  void saying(read).then(
    (value) => onListed({ kind: 'read', value }),
    (text: string) => onListed({ kind: 'failed', text })
  )
}

export function FirstRun({
  locale,
  copy,
  localModel,
  onLocale,
}: {
  readonly locale: EditorLocale
  readonly copy: EditorCopy
  readonly localModel: LocalModel
  readonly onLocale: (locale: EditorLocale) => void
}): ReactElement {
  const [step, setStep] = useState<Step>('welcome')
  const [kept, setKept] = useState<AiChoiceView['choice']>(null)
  const [status, setStatus] = useState<WelcomeStatus>(undefined)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const [ready, setReady] = useState<Listed<ReadyGroup>>({ kind: 'reading' })
  const [tools, setTools] = useState<Listed<StartTool>>({ kind: 'reading' })
  const [tool, setTool] = useState<StartTool | undefined>(undefined)
  const [source, setSource] = useState<ToolSource>(NO_SOURCE)
  const [running, setRunning] = useState<Import>(NO_IMPORT)
  const [link, setLink] = useState<LinkState>(NO_LINK)
  const keptRead = useRef<Promise<AiChoiceView['choice']> | undefined>(undefined)
  /** What the chosen door makes, once the AI is settled. */
  const making = useRef<StartDoor>({ door: 'description' })
  /** The start under way; a cancelled one's outcome is not drawn. */
  const run = useRef(0)

  useEffect(() => {
    const read = readKept()
    keptRead.current = read
    void read.then(setKept)
  }, [])

  useEffect(() => onStartProgress((next) => setRunning((now) => ({ ...now, step: next }))), [])

  /** The tool door: the import drawn as it runs, then what came across. */
  const importNow = useCallback((door: StartDoor): Promise<unknown> => {
    const mine = run.current + 1
    run.current = mine
    setRunning(NO_IMPORT)
    setStep('importing')
    return saying(appCreate(door)).then(
      (created) => {
        if (run.current === mine)
          setRunning((now) => ({ ...now, report: created.report ?? { cameAcross: [], left: [] } }))
      },
      (text: string) => {
        if (run.current === mine) setRunning((now) => ({ ...now, problem: text }))
        // Drawn above; passed on so the door is forgotten when it held a token.
        throw text
      }
    )
  }, [])

  /**
   * Make the app of the chosen door; rejects with the sentence to show. Once it settles the
   * door is forgotten, a token with it: a token is kept only while the AI step is pending.
   */
  const makeApp = useCallback((): Promise<unknown> => {
    const door = making.current
    const made = door.door === 'tool' ? importNow(door) : saying(appCreate(door))
    const forget = (): void => {
      if (making.current === door) making.current = { door: 'description' }
    }
    return made.then(
      (value) => {
        forget()
        return value
      },
      (text: unknown) => {
        // A failed door is tried again from the AI step, unless it held a token.
        if (door.door === 'tool' && door.source === 'token') forget()
        throw text
      }
    )
  }, [importNow])

  /** The door chose what to make: the AI step first when none is kept. */
  const choose = useCallback(
    (door: StartDoor) => {
      making.current = door
      void (keptRead.current ?? readKept()).then((choice) => {
        if (choice === null) {
          setStep('ai')
          return
        }
        if (door.door === 'tool') {
          // A refusal is drawn by the import screen.
          void makeApp().catch(() => undefined)
          return
        }
        setStep('welcome')
        setStatus({ kind: 'making' })
        void makeApp().catch((text: string) => setStatus({ kind: 'failed', text }))
      })
    },
    [makeApp]
  )

  // A confirmed link to a ready-made app: as it arrives, and the one that came before.
  useEffect(() => {
    const onLink = (link: { readonly template: string } | null): void => {
      if (link !== null) choose({ door: 'template', template: link.template })
    }
    const stop = onStartLink(onLink)
    void startLinkPending().then(onLink, () => undefined)
    return stop
  }, [choose])

  // A package link's confirmation: as the native side shows it, and the one held from before.
  useEffect(() => {
    const onView = (view: BundleView | null): void =>
      setLink((now) =>
        // A new link (its check starts again) is a new question.
        view === null || view.kind === 'fetching' ? { ...NO_LINK, view } : { ...now, view }
      )
    const listened = onBundle(onView)
    void bundlePending().then(onView, () => undefined)
    return () => {
      void listened.then((stop) => stop()).catch(() => undefined)
    }
  }, [])

  /** The yes on a package link: the `link` door, with the inspection the card showed. */
  const onLinkYes = useCallback(
    (sha256: string) => {
      making.current = { door: 'link', sha256 }
      void (keptRead.current ?? readKept()).then((choice) => {
        if (choice === null) {
          setLink((now) => ({ ...now, handedOn: true }))
          setStep('ai')
          return
        }
        setLink((now) => ({ ...now, making: true, problem: undefined }))
        void makeApp().catch((text: string) =>
          setLink((now) => ({ ...now, making: false, problem: text }))
        )
      })
    },
    [makeApp]
  )

  const onLinkNotNow = useCallback(() => {
    if (making.current.door === 'link') making.current = { door: 'description' }
    quietly(bundleDiscard())
  }, [])

  const onDoor = useCallback(
    (door: WelcomeDoor) => {
      if (door === 'describe') {
        choose({ door: 'description' })
        return
      }
      if (door === 'template') {
        listOf(startReadyList(), setReady)
        setStep('ready')
        return
      }
      listOf(startToolsList(), setTools)
      setTool(undefined)
      setSource(NO_SOURCE)
      setStep('tool')
    },
    [choose]
  )

  const onExportFile = useCallback(() => {
    if (tool === undefined) return
    void saying(startToolFile(tool.id)).then(
      (picked) => setSource((now) => ({ ...now, fileChosen: picked.chosen, problem: undefined })),
      (text: string) => setSource((now) => ({ ...now, problem: text }))
    )
  }, [tool])

  const onToolStart = useCallback(() => {
    if (tool === undefined) return
    const token = source.token.trim()
    const sourceId = source.sourceId.trim()
    const connecting = source.connect || !tool.exportFile
    // The token leaves the field as it is sent: no copy stays on the screen.
    setSource(NO_SOURCE)
    choose(
      connecting
        ? { door: 'tool', tool: tool.id, source: 'token', token, sourceId }
        : { door: 'tool', tool: tool.id, source: 'file' }
    )
  }, [tool, source, choose])

  const onCancel = useCallback(() => {
    run.current += 1
    quietly(startCancel())
    setRunning(NO_IMPORT)
    setStep('welcome')
  }, [])

  const onKept = useCallback(async (): Promise<void> => {
    await makeApp()
  }, [makeApp])

  const onPulling = useCallback(() => {
    setProblem(undefined)
    void makeApp().catch(setProblem)
  }, [makeApp])

  const toWelcome = useCallback(() => setStep('welcome'), [])

  if (link.view !== null && !link.handedOn && step !== 'importing')
    return (
      <LinkConsent
        copy={copy}
        view={link.view}
        making={link.making}
        problem={link.problem}
        onYes={onLinkYes}
        onNotNow={onLinkNotNow}
      />
    )

  switch (step) {
    case 'welcome':
      return (
        <Welcome
          locale={locale}
          copy={copy}
          aiInUse={kept === null ? undefined : aiInUse(kept, copy)}
          status={status}
          onLocale={onLocale}
          onDoor={onDoor}
        />
      )
    case 'ready':
      return (
        <ReadyDoor
          copy={copy}
          listed={ready}
          onChoose={(app) => choose({ door: 'template', template: app.id })}
          onBack={toWelcome}
        />
      )
    case 'tool':
      return (
        <ToolDoor
          copy={copy}
          listed={tools}
          tool={tool}
          source={source}
          onTool={setTool}
          onExportFile={onExportFile}
          onConnect={() => setSource((now) => ({ ...now, connect: true }))}
          onToken={(token) => setSource((now) => ({ ...now, token }))}
          onSourceId={(sourceId) => setSource((now) => ({ ...now, sourceId }))}
          onStart={onToolStart}
          onBack={() => (tool === undefined ? setStep('welcome') : setTool(undefined))}
        />
      )
    case 'importing':
      return (
        <Importing
          copy={copy}
          step={running.step}
          report={running.report}
          problem={running.problem}
          onCancel={onCancel}
          onBack={toWelcome}
        />
      )
    case 'ai':
      return (
        <AiSetup
          copy={copy}
          localModel={localModel}
          firstApp
          problem={problem}
          onBack={toWelcome}
          onKept={onKept}
          onPulling={onPulling}
        />
      )
  }
}
