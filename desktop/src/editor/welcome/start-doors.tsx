/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two doors of Welcome that open a screen of their own (DEC-1955 point 2,
 * `start-project.md`), and the start through the tool door as it runs.
 *
 * - From an app: the apps grouped by the person's need, each named for its job,
 *   with one sentence on it. The ready-made ones alone once enough of them
 *   passed the ready-to-use bar, with a way to every other; every one until then.
 * - From a tool I use: the tools Sovrium reads, each saying what comes
 *   across; then the tool's export file first where Sovrium reads one, and,
 *   where Sovrium can connect, an access token with the ID of what to bring
 *   over (at once for a tool read only by connecting). The file itself never
 *   crosses: the native picker keeps it and answers whether one was chosen.
 * - The start under way: plain words and the counts known so far, a way to
 *   cancel it, and at the end what came across and what stayed behind, with why.
 *
 * The lists are the native side's, in the interface's language; nothing here
 * names a file, a path or a format.
 */

import { computeCardClasses } from '@/presentation/design/card-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { buttonClasses, Field, Problem, Reading, SectionLabel } from '../ui'
import { BackButton, Heading, Screen } from './screen'
import type { EditorCopy } from '../copy'
import type { ReadyApp, ReadyGroup, StartProgress, StartReport, StartTool } from '../model'
import type { ReactElement } from 'react'

const CHOICE = `${computeCardClasses()} hover:ring-primary/40 focus-visible:ring-ring/50 w-full cursor-pointer gap-1 text-left transition-shadow outline-none focus-visible:ring-3`

/** A list read from the native side: still reading, refused with its sentence, or read. */
export type Listed<T> =
  | { readonly kind: 'reading' }
  | { readonly kind: 'failed'; readonly text: string }
  | { readonly kind: 'read'; readonly value: readonly T[] }

/** The list once read (the native side answers at once, so nothing shows before), or its refusal. */
function ListState<T>({
  listed,
  children,
}: {
  readonly listed: Listed<T>
  readonly children: (value: readonly T[]) => ReactElement
}): ReactElement | null {
  if (listed.kind === 'reading') return null
  if (listed.kind === 'failed') return <Problem text={listed.text} />
  return children(listed.value)
}

/** Apps grouped by need, each named for its job with one sentence on it. */
function AppsByNeed({
  copy,
  listed,
  onChoose,
}: {
  readonly copy: EditorCopy
  readonly listed: Listed<ReadyGroup>
  readonly onChoose: (app: ReadyApp) => void
}): ReactElement {
  const { needs } = copy.start
  return (
    <ListState listed={listed}>
      {(groups) => (
        <div
          data-testid="start-ready-list"
          className="flex flex-col gap-6"
        >
          {groups.map((group) => (
            <section
              key={group.need}
              data-testid="start-ready-group"
              data-need={group.need}
              className="flex flex-col gap-2"
            >
              <SectionLabel>{needs[group.need as keyof typeof needs] ?? group.need}</SectionLabel>
              <div className="grid gap-3 sm:grid-cols-2">
                {group.apps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    data-testid="start-ready-app"
                    onClick={() => onChoose(app)}
                    className={CHOICE}
                  >
                    <span className="text-base font-medium">{app.name}</span>
                    <span className="text-muted-foreground text-sm">{app.does}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </ListState>
  )
}

/** The ready-made apps alone, and the way to every other one. */
export function ReadyDoor({
  copy,
  listed,
  onChoose,
  onSeeAll,
  onBack,
}: {
  readonly copy: EditorCopy
  readonly listed: Listed<ReadyGroup>
  readonly onChoose: (app: ReadyApp) => void
  readonly onSeeAll: () => void
  readonly onBack: () => void
}): ReactElement {
  return (
    <Screen testId="start-ready-door">
      <BackButton
        label={copy.welcome.back}
        onBack={onBack}
      />
      <Heading
        title={copy.start.readyQuestion}
        body={copy.start.listBody}
      />
      <AppsByNeed
        copy={copy}
        listed={listed}
        onChoose={onChoose}
      />
      <button
        type="button"
        data-testid="start-see-catalogue"
        onClick={onSeeAll}
        className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
      >
        {copy.start.seeAll}
      </button>
    </Screen>
  )
}

/** Every app that answers a need: Welcome's own list, or one step past the ready-made ones. */
export function CatalogueDoor({
  copy,
  listed,
  pastReady,
  onChoose,
  onBack,
}: {
  readonly copy: EditorCopy
  readonly listed: Listed<ReadyGroup>
  /** Opened from the ready-made apps: the title says what changed. */
  readonly pastReady: boolean
  readonly onChoose: (app: ReadyApp) => void
  readonly onBack: () => void
}): ReactElement {
  return (
    <Screen testId="start-catalogue-door">
      <BackButton
        label={copy.welcome.back}
        onBack={onBack}
      />
      <Heading
        title={pastReady ? copy.start.allApps : copy.start.readyQuestion}
        body={pastReady ? copy.welcome.doors.template.readyBody : copy.start.listBody}
      />
      <AppsByNeed
        copy={copy}
        listed={listed}
        onChoose={onChoose}
      />
    </Screen>
  )
}

/** How the chosen tool's data comes: its export file, or a token to connect. */
export interface ToolSource {
  readonly connect: boolean
  readonly fileChosen: boolean
  /** The token typed, held in this screen only until the start sends it. */
  readonly token: string
  /** The ID of what to bring over, typed beside the token. */
  readonly sourceId: string
  readonly problem?: string
}

/** The access token and the ID of what to bring over, for a tool Sovrium connects to. */
function ConnectFields({
  copy,
  tool,
  source,
  onToken,
  onSourceId,
}: {
  readonly copy: EditorCopy['start']
  readonly tool: StartTool
  readonly source: ToolSource
  readonly onToken: (token: string) => void
  readonly onSourceId: (sourceId: string) => void
}): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="start-tool-token"
        label={copy.token}
        hint={copy.tokenHint}
      >
        <input
          id="start-tool-token"
          data-testid="start-tool-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={source.token}
          onChange={(event) => onToken(event.target.value)}
          className={computeInputDefaultClasses()}
        />
      </Field>
      <Field
        id="start-tool-source-id"
        label={copy.sourceId}
        hint={tool.sourceHint ?? copy.sourceIdHint}
      >
        <input
          id="start-tool-source-id"
          data-testid="start-tool-source-id"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={source.sourceId}
          onChange={(event) => onSourceId(event.target.value)}
          className={computeInputDefaultClasses()}
        />
      </Field>
    </div>
  )
}

/** The tools Sovrium reads, then the chosen one's way in. */
export function ToolDoor({
  copy,
  listed,
  tool,
  source,
  onTool,
  onExportFile,
  onConnect,
  onToken,
  onSourceId,
  onStart,
  onBack,
}: {
  readonly copy: EditorCopy
  readonly listed: Listed<StartTool>
  /** The tool picked, once one is. */
  readonly tool: StartTool | undefined
  readonly source: ToolSource
  readonly onTool: (tool: StartTool) => void
  readonly onExportFile: () => void
  readonly onConnect: () => void
  readonly onToken: (token: string) => void
  readonly onSourceId: (sourceId: string) => void
  readonly onStart: () => void
  readonly onBack: () => void
}): ReactElement {
  const words = copy.start
  if (tool === undefined)
    return (
      <Screen testId="start-tool-door">
        <BackButton
          label={copy.welcome.back}
          onBack={onBack}
        />
        <Heading
          title={words.toolQuestion}
          body={copy.welcome.doors.tool.body}
        />
        <ListState listed={listed}>
          {(tools) => (
            <div
              data-testid="start-tool-list"
              className="grid gap-3 sm:grid-cols-2"
            >
              {tools.map((each) => (
                <button
                  key={each.id}
                  type="button"
                  data-testid="start-tool"
                  onClick={() => onTool(each)}
                  className={CHOICE}
                >
                  <span className="text-base font-medium">{each.name}</span>
                  <span className="text-muted-foreground text-sm">{each.bringsOver}</span>
                </button>
              ))}
            </div>
          )}
        </ListState>
      </Screen>
    )
  const connecting = tool.connect && (source.connect || !tool.exportFile)
  const ready = connecting
    ? source.token.trim() !== '' && source.sourceId.trim() !== ''
    : source.fileChosen
  return (
    <Screen testId="start-tool-door">
      <BackButton
        label={copy.welcome.back}
        onBack={onBack}
      />
      <Heading
        title={tool.name}
        body={tool.bringsOver}
      />
      {connecting ? (
        <ConnectFields
          copy={words}
          tool={tool}
          source={source}
          onToken={onToken}
          onSourceId={onSourceId}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="start-tool-export-file"
            onClick={onExportFile}
            className={buttonClasses({ variant: source.fileChosen ? 'outline' : 'default' })}
          >
            {words.exportFile}
          </button>
          {source.fileChosen && <span className="text-sm">{words.fileChosen}</span>}
          {tool.connect && (
            <button
              type="button"
              data-testid="start-tool-connect"
              onClick={onConnect}
              className={buttonClasses({ variant: 'link' })}
            >
              {words.connect}
            </button>
          )}
        </div>
      )}
      {source.problem !== undefined && <Problem text={source.problem} />}
      <button
        type="button"
        data-testid="start-tool-start"
        disabled={!ready}
        onClick={onStart}
        className={`${buttonClasses()} w-fit`}
      >
        {words.bring}
      </button>
    </Screen>
  )
}

/** The words for one step of a start, with the counts known so far. */
const stepWords = (step: StartProgress | undefined, copy: EditorCopy['start']): string => {
  const progress = copy.progress
  const phase = step?.phase
  const said =
    phase === 'bringing' || phase === 'checking' || phase === 'done'
      ? progress[phase]
      : progress.reading
  return step?.records === undefined
    ? said
    : `${said} ${progress.counts(step.records, step.tables ?? 0)}`
}

/** The start through the tool door: as it runs, then what came across. */
export function Importing({
  copy,
  step,
  report,
  problem,
  onCancel,
  onBack,
  opening,
  onOpen,
}: {
  readonly copy: EditorCopy
  readonly step: StartProgress | undefined
  /** What came across and what did not, once the start is over. */
  readonly report: StartReport | undefined
  readonly problem: string | undefined
  readonly onCancel: () => void
  readonly onBack: () => void
  /** The app was asked for and is not ready yet: the button says so. */
  readonly opening: boolean
  /** The report was read: on to the app. */
  readonly onOpen: () => void
}): ReactElement {
  const words = copy.start
  if (report !== undefined)
    return (
      <Screen testId="start-done">
        <Heading
          title={words.doneTitle}
          body={words.doneBody}
        />
        <div
          data-testid="start-report"
          className="flex flex-col gap-6"
        >
          <section className="flex flex-col gap-2">
            <SectionLabel>{words.cameAcross}</SectionLabel>
            <ul className="flex max-w-sm flex-col gap-1 text-sm">
              {report.cameAcross.map((item) => (
                <li
                  key={item.what}
                  data-testid="start-report-came"
                  className="flex justify-between gap-4"
                >
                  <span>{item.what}</span>
                  <span className="tabular-nums">{words.count(item.count)}</span>
                </li>
              ))}
            </ul>
          </section>
          {report.left.length > 0 && (
            <section className="flex flex-col gap-2">
              <SectionLabel>{words.left}</SectionLabel>
              <ul className="flex flex-col gap-1 text-sm">
                {report.left.map((item) => (
                  <li
                    key={item.what}
                    data-testid="start-report-left"
                  >
                    <span className="font-medium">{item.what}</span>
                    <span className="text-muted-foreground">: {item.why}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <button
          type="button"
          data-testid="start-open-app"
          disabled={opening}
          onClick={onOpen}
          className={`${buttonClasses()} w-fit`}
        >
          {opening ? words.openingApp : words.openApp}
        </button>
      </Screen>
    )
  if (problem !== undefined)
    return (
      <Screen testId="start-failed">
        <BackButton
          label={copy.welcome.back}
          onBack={onBack}
        />
        <Problem text={problem} />
      </Screen>
    )
  return (
    <Screen testId="start-importing">
      <div
        data-testid="start-progress"
        className={`${computeCardClasses()} gap-3`}
      >
        <Reading label={stepWords(step, words)} />
        <button
          type="button"
          data-testid="start-cancel"
          onClick={onCancel}
          className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
        >
          {words.cancel}
        </button>
      </div>
    </Screen>
  )
}
