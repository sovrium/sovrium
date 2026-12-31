/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Welcome and the AI choice: a first launch, before any app exists
 * (`first-run.md`, `choose-provider.md`). The local model step that follows is
 * `model-step.tsx`; the three wired together, `first-run.tsx`.
 *
 * Welcome asks nothing but how to start: three equal doors, and the language
 * (DEC-1955 point 2). "From a tool I use" and the one that picks an app open
 * their own screen first (`start-doors.tsx`); "from a description" goes on at
 * once. A Welcome window whose AI is already kept names it, and its door makes
 * the app without the AI step.
 * The AI choice comes next, the same for every app (DEC-1983): one line says
 * the own key works best to build a whole app, then Sovrium Cloud AI; then the
 * person's own account, on this computer (Ollama, or Sovrium's own runtime
 * where it is offered, which names no Ollama; its second line says it is
 * private and safe, best for small changes; on Windows neither, and one plain
 * line says so in the door's place), and Sovrium Cloud AI shown "available
 * soon" with its waiting list, never selectable, preselected or priced (DEC-1923).
 * No screen here names a model tag, a port, a folder or a file format.
 */

import { computeCardClasses } from '@/presentation/design/card-default-classes'
import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import { buttonClasses, LanguageSelect, Problem, Reading } from '../ui'
import { BackButton, Heading, Screen } from './screen'
import type { EditorCopy, EditorLocale } from '../copy'
import type { ReactElement } from 'react'

export type WelcomeDoor = 'tool' | 'template' | 'describe'

const DOORS: readonly WelcomeDoor[] = ['tool', 'template', 'describe']

/** shadcn's Badge, saying a choice cannot be made yet: the same words everywhere. */
function AvailableSoon({ copy }: { readonly copy: EditorCopy }): ReactElement {
  return <span className={computeBadgeClasses({ variant: 'secondary' })}>{copy.availableSoon}</span>
}

export function Welcome({
  locale,
  copy,
  aiInUse,
  status,
  ready = false,
  onLocale,
  onDoor,
}: {
  readonly locale: EditorLocale
  readonly copy: EditorCopy
  /** The AI already kept, in plain words, when there is one. */
  readonly aiInUse?: string
  /** What the window is doing or what went wrong, after the door. */
  readonly status?: { readonly kind: 'making' } | { readonly kind: 'failed'; readonly text: string }
  /** Enough apps passed the ready-to-use bar: only then does the door call its apps ready-made. */
  readonly ready?: boolean
  readonly onLocale: (locale: EditorLocale) => void
  readonly onDoor: (door: WelcomeDoor) => void
}): ReactElement {
  return (
    <Screen testId="welcome">
      <div className="flex items-start justify-between gap-4">
        <Heading
          title={copy.welcome.title}
          body={copy.welcome.body}
        />
        <LanguageSelect
          locale={locale}
          copy={copy}
          testId="welcome-language"
          onLocale={onLocale}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {DOORS.map((door) => (
          <button
            key={door}
            type="button"
            data-testid="welcome-door"
            data-door={door}
            data-ready={door === 'template' ? ready : undefined}
            disabled={status?.kind === 'making'}
            onClick={() => onDoor(door)}
            className={`${computeCardClasses()} hover:ring-primary/40 focus-visible:ring-ring/50 h-full w-full cursor-pointer text-left transition-shadow outline-none focus-visible:ring-3`}
          >
            <span className="text-base font-medium">
              {door === 'template' && ready
                ? copy.welcome.doors.template.readyTitle
                : copy.welcome.doors[door].title}
            </span>
            <span className="text-muted-foreground text-sm">
              {door === 'template' && ready
                ? copy.welcome.doors.template.readyBody
                : copy.welcome.doors[door].body}
            </span>
          </button>
        ))}
      </div>
      {aiInUse !== undefined && (
        <p
          data-testid="welcome-ai-in-use"
          className="text-muted-foreground text-sm"
        >
          {copy.welcome.aiInUse(aiInUse)} {copy.welcome.changeAi}
        </p>
      )}
      {status?.kind === 'making' && <Reading label={copy.welcome.making} />}
      {status?.kind === 'failed' && <Problem text={status.text} />}
    </Screen>
  )
}

export function AiChoice({
  copy,
  ownRuntime = false,
  localAi = true,
  onLocal,
  onOwnKey,
  onWaitlist,
  onBack,
}: {
  readonly copy: EditorCopy
  /** Sovrium's own runtime is offered here: the local choice says Sovrium sets it up. */
  readonly ownRuntime?: boolean
  /**
   * An AI on this computer is offered here: without it (Windows) its door is
   * never drawn, and one plain line says it is not available there yet.
   */
  readonly localAi?: boolean
  readonly onLocal: () => void
  readonly onOwnKey: () => void
  readonly onWaitlist: () => void
  readonly onBack: () => void
}): ReactElement {
  const choice = `${computeCardClasses()} hover:ring-primary/40 focus-visible:ring-ring/50 w-full cursor-pointer text-left transition-shadow outline-none focus-visible:ring-3`
  return (
    <Screen testId="ai-choice">
      <BackButton
        label={copy.aiChoice.back}
        onBack={onBack}
      />
      <Heading
        title={copy.aiChoice.title}
        body={copy.aiChoice.body}
      />
      <p className="text-muted-foreground text-sm">{copy.aiChoice.recommendation}</p>
      <div className="flex flex-col gap-3">
        <button
          type="button"
          data-testid="ai-choice-own-key"
          onClick={onOwnKey}
          className={choice}
        >
          <span className="text-base font-medium">{copy.aiChoice.ownKey.title}</span>
          <span className="text-muted-foreground text-sm">{copy.aiChoice.ownKey.body}</span>
        </button>
        {localAi ? (
          <button
            type="button"
            data-testid="ai-choice-local"
            onClick={onLocal}
            className={choice}
          >
            <span className="text-base font-medium">{copy.aiChoice.local.title}</span>
            <span className="text-sm">{copy.aiChoice.local.label}</span>
            <span className="text-muted-foreground text-sm">
              {ownRuntime ? copy.aiChoice.local.ownBody : copy.aiChoice.local.body}
            </span>
          </button>
        ) : (
          <p className="text-muted-foreground text-sm">{copy.aiChoice.local.notHere}</p>
        )}
        <div className={`${computeCardClasses()} bg-muted/40 text-muted-foreground`}>
          {/*
           * The choice itself is what cannot be selected; the waiting list
           * beside it can always be opened, so it sits outside the disabled
           * group (a descendant of `aria-disabled` is disabled too).
           */}
          <div
            role="group"
            aria-disabled="true"
            aria-label={copy.aiChoice.cloud.title}
            data-testid="ai-choice-cloud"
            className="flex flex-col gap-(--card-spacing)"
          >
            <div className="flex items-center gap-2">
              <span className="text-foreground/70 text-base font-medium">
                {copy.aiChoice.cloud.title}
              </span>
              <AvailableSoon copy={copy} />
            </div>
            <span className="text-sm">{copy.aiChoice.cloud.body}</span>
          </div>
          <button
            type="button"
            data-testid="ai-cloud-waitlist"
            onClick={onWaitlist}
            className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
          >
            {copy.aiChoice.cloud.waitlist}
          </button>
        </div>
      </div>
    </Screen>
  )
}
