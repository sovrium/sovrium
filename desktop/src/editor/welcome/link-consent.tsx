/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one confirmation a link to an app package gets (`sovrium://new?bundle=`,
 * or a configuration's address), on Welcome: while the native side downloads
 * and checks it, then what it is, then the person's yes or no (ADR-036 A1).
 *
 * It draws the native `BundleView` as it arrives and decides nothing: the
 * verdict and the code it runs are the engine's inspection. It says nothing of
 * the samples a package may hold: the app opens with no record.
 * The yes sends back the sha256 of the inspection this card showed, so the app
 * made is the one the person said yes to. Where the app goes is the native
 * side's: Documents, under its suggested name. No account comes with the app:
 * its owner makes theirs on the app's own page, as after any other start.
 */

import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import {
  computeCardClasses,
  computeCardContentClasses,
  computeCardDescriptionClasses,
  computeCardFooterClasses,
  computeCardHeaderClasses,
  computeCardTitleClasses,
} from '@/presentation/design/card-default-classes'
import { buttonClasses, Problem, Reading } from '../ui'
import { Screen } from './screen'
import type { BundleView } from '../../bridge'
import type { EditorCopy } from '../copy'
import type { ReactElement, ReactNode } from 'react'

/** The centred card every state of the confirmation is drawn in. */
function LinkCard({
  state,
  title,
  children,
  footer,
}: {
  readonly state: BundleView['kind']
  readonly title: string
  readonly children: ReactNode
  readonly footer: ReactNode
}): ReactElement {
  return (
    <Screen testId="start-link">
      <section
        data-testid="start-link-confirm"
        data-state={state}
        aria-label={title}
        className={`${computeCardClasses()} mx-auto w-full max-w-lg`}
      >
        <div className={computeCardHeaderClasses()}>
          <h1 className={computeCardTitleClasses()}>{title}</h1>
        </div>
        <div className={`${computeCardContentClasses()} flex flex-col gap-3 text-sm`}>
          {children}
        </div>
        <div
          data-slot="card-footer"
          className={`${computeCardFooterClasses()} gap-2`}
        >
          {footer}
        </div>
      </section>
    </Screen>
  )
}

/** Who made it: a bundle's publisher verdict, as a Badge and what it means. */
function Verdict({
  verified,
  copy,
}: {
  readonly verified: boolean
  readonly copy: EditorCopy['link']
}): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <span
        data-testid="start-link-verdict"
        data-verdict={verified ? 'verified' : 'unverified'}
        className={computeBadgeClasses({ variant: verified ? 'secondary' : 'destructive' })}
      >
        {verified ? copy.verifiedBadge : copy.unverifiedBadge}
      </span>
      <p
        role={verified ? undefined : 'alert'}
        className={computeCardDescriptionClasses()}
      >
        {verified ? copy.verifiedNote : copy.unverifiedNote}
      </p>
    </div>
  )
}

export function LinkConsent({
  copy,
  view,
  making,
  problem,
  onYes,
  onNotNow,
}: {
  readonly copy: EditorCopy
  readonly view: BundleView
  /** The yes was given and the app is being made. */
  readonly making: boolean
  /** The native side's sentence when the app could not be made. */
  readonly problem: string | undefined
  readonly onYes: (sha256: string) => void
  /** Not now, or Close: the native side forgets the link and its download. */
  readonly onNotNow: () => void
}): ReactElement {
  const words = copy.link
  const notNow = (label: string, testId: string): ReactElement => (
    <button
      type="button"
      data-testid={testId}
      disabled={making}
      onClick={onNotNow}
      className={buttonClasses({ variant: 'outline' })}
    >
      {label}
    </button>
  )

  if (view.kind === 'fetching')
    return (
      <LinkCard
        state="fetching"
        title={words.fetchingTitle}
        footer={notNow(words.notNow, 'start-link-no')}
      >
        <p className="text-muted-foreground">{words.fetchingBody(view.host)}</p>
        <Reading label={words.fetchingTitle} />
      </LinkCard>
    )

  if (view.kind === 'refused')
    return (
      <LinkCard
        state="refused"
        title={words.refusedTitle}
        footer={notNow(words.close, 'start-link-close')}
      >
        <p className="text-muted-foreground">{words.refusedBody(view.host)}</p>
        <p
          data-testid="start-link-reason"
          className="bg-muted rounded-md px-3 py-2 font-mono text-xs break-words"
        >
          {view.reason}
        </p>
      </LinkCard>
    )

  return (
    <LinkCard
      state="ready"
      title={words.readyTitle}
      footer={
        <>
          <button
            type="button"
            data-testid="start-link-yes"
            disabled={making}
            onClick={() => onYes(view.sha256)}
            className={buttonClasses()}
          >
            {words.yes}
          </button>
          {notNow(words.notNow, 'start-link-no')}
        </>
      }
    >
      <p className="text-muted-foreground">{words.from(view.host, view.linkHost)}</p>
      <p
        data-testid="start-link-name"
        className="text-base font-medium"
      >
        {view.name}
      </p>
      {view.road === 'bundle' && (
        <Verdict
          verified={view.verdict === 'verified'}
          copy={words}
        />
      )}
      {view.containsCode.length > 0 && (
        <div className="flex flex-col gap-1">
          <p>{words.code}</p>
          <ul className="text-muted-foreground flex list-disc flex-col gap-0.5 pl-4">
            {view.containsCode.map((code) => (
              <li key={`${code.automation} ${code.step}`}>
                {words.codeStep(code.automation, code.step)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {making && <Reading label={words.making} />}
      {problem !== undefined && <Problem text={problem} />}
    </LinkCard>
  )
}
