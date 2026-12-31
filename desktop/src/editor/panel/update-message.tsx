/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium's own update, said in the window (ADR-036 A6): what is ready, one
 * click to install it, one to put it off, then where the installation stands.
 *
 * Calm on purpose: the card every notice of the panel uses, announced politely,
 * never red. A security update says so in its sentence and nowhere else: no
 * advisory number, no severity, no command. Nothing installs itself.
 *
 * shadcn's Alert anatomy: icon, title, description, its actions under them.
 */

import {
  computeAlertClasses,
  computeAlertDescriptionClasses,
  computeAlertTitleClasses,
} from '@/presentation/design/alert-default-classes'
import { buttonClasses, Icon, ProgressBar } from '../ui'
import type { EditorCopy } from '../copy'
import type { UpdateStep, UpdateView } from '../model'
import type { ReactElement } from 'react'

type UpdateCopy = EditorCopy['update']

export interface UpdateActions {
  readonly onInstall: () => void
  /** `security`: what the message put off said, so that a graver one is not hidden with it. */
  readonly onLater: (security: boolean) => void
  readonly onCancel: () => void
}

/** Whether the window has something to say: an update on offer, or one being installed. */
export const saysUpdate = (update: UpdateView | undefined): update is UpdateView =>
  update !== undefined && (update.step.kind !== 'idle' || (update.offer !== null && !update.later))

/** The sentences for where things stand: a title, and what follows it. */
const wordsFor = (
  step: UpdateStep,
  security: boolean,
  copy: UpdateCopy
): { readonly title: string; readonly body?: string } => {
  switch (step.kind) {
    case 'idle':
      return security
        ? { title: copy.securityTitle, body: copy.securityBody }
        : { title: copy.title, body: copy.body }
    case 'downloading':
      return { title: copy.downloading }
    case 'waiting':
      return { title: copy.waitingTitle, body: copy.waiting }
    case 'installing':
      return { title: copy.installingTitle, body: copy.installing }
    case 'failed':
      return { title: copy.failedTitle, body: copy.failed }
  }
}

function Choice({
  id,
  label,
  main = false,
  onChoose,
}: {
  readonly id: string
  readonly label: string
  readonly main?: boolean
  readonly onChoose: () => void
}): ReactElement {
  return (
    <button
      type="button"
      data-testid={id}
      onClick={onChoose}
      className={buttonClasses({ variant: main ? 'default' : 'outline', size: 'sm' })}
    >
      {label}
    </button>
  )
}

export function UpdateMessage({
  update,
  copy,
  actions,
}: {
  readonly update: UpdateView
  readonly copy: UpdateCopy
  readonly actions: UpdateActions
}): ReactElement {
  const { step } = update
  const security = update.offer?.security === true
  const { title, body } = wordsFor(step, security, copy)
  const offered = step.kind === 'idle' || step.kind === 'failed'
  const underWay = step.kind === 'downloading' || step.kind === 'waiting'
  return (
    <div className="px-3 pb-2">
      <div
        role="status"
        data-testid="update-message"
        data-step={step.kind}
        className={computeAlertClasses()}
      >
        <Icon name="download" />
        <p className={computeAlertTitleClasses()}>{title}</p>
        {body !== undefined && (
          <p className={`${computeAlertDescriptionClasses()} col-start-2`}>{body}</p>
        )}
        {step.kind === 'downloading' && step.percent !== null && (
          <div className="col-start-2 pt-1.5">
            <ProgressBar
              percent={step.percent}
              label={copy.downloading}
            />
          </div>
        )}
        {(offered || underWay) && (
          <div className="col-start-2 flex flex-wrap gap-2 pt-1.5">
            {offered && (
              <Choice
                id="update-install"
                label={step.kind === 'failed' ? copy.retry : copy.install}
                main
                onChoose={actions.onInstall}
              />
            )}
            {offered && (
              <Choice
                id="update-later"
                label={copy.later}
                onChoose={() => actions.onLater(security)}
              />
            )}
            {underWay && (
              <Choice
                id="update-cancel"
                label={copy.cancel}
                onChoose={actions.onCancel}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
