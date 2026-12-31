/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The local model step of a first launch (`download-model.md`): what this
 * computer can run, the model proposed for it first and the alternative, each
 * with its licence, or the person's own account when the computer is too
 * small. No model tag or price shows. Under its title, one line says an AI on
 * this computer is private and safe, best for small changes; a model whose
 * measured score in the desktop builder ships says it, with the catalogue's
 * figures (DEC-1983), and a model with none says nothing of it.
 *
 * Choosing a model downloads it (DEC-1933 point 5): from then on the step
 * shows how far it has gone, in place of the proposals, with Stop. A stopped
 * download shows how far it got above the proposals, and choosing the model
 * again picks it up from there.
 *
 * Where Sovrium's own runtime is offered (`own`, ADR-166) the same step says
 * Sovrium downloads one model, and each card says what it downloads, that the
 * model is already here, or that the disk lacks the room (its button off).
 * Ollama is then named only to a person who has it, as a quiet way back to
 * Ollama's step.
 */

import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import { computeCardClasses } from '@/presentation/design/card-default-classes'
import { buttonClasses, Problem } from '../ui'
import { proposalsFor, type ModelProposal } from './local-models'
import { ModelProgress } from './model-progress'
import { BackButton, Heading, Screen } from './screen'
import type { EditorCopy } from '../copy'
import type { MachineFacts, MeasuredScore } from '../model'
import type { LocalModelState } from './use-local-model'
import type { ReactElement } from 'react'

/** One proposed model: the first is the one proposed, the next the alternative. */
function Proposal({
  proposal,
  primary,
  diskFreeGb,
  score,
  copy,
  onChoose,
}: {
  readonly proposal: ModelProposal
  readonly primary: boolean
  /** The disk's free room, for a proposal that says what it downloads. */
  readonly diskFreeGb: number
  /** Its measured score in the desktop builder, when one ships; otherwise no score shows. */
  readonly score: MeasuredScore | undefined
  readonly copy: EditorCopy['modelStep']
  readonly onChoose: (tag: string) => void
}): ReactElement {
  const role = primary ? copy.proposed : copy.alternative
  const { download } = proposal
  const noRoom = download !== undefined && download.bytes / 1e9 > diskFreeGb
  return (
    <div
      data-testid="model-proposal"
      data-model={proposal.model.tag}
      className={`${computeCardClasses()} gap-2`}
    >
      <span className="text-muted-foreground text-xs font-medium">{role}</span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{proposal.model.name}</span>
        <span
          className={computeBadgeClasses({
            variant: proposal.fit === 'works' ? 'success' : 'warning',
          })}
        >
          {proposal.fit === 'works' ? copy.works : copy.mayStruggle}
        </span>
      </div>
      <span className="text-muted-foreground text-sm">{copy.licence(proposal.model.licence)}</span>
      {download !== undefined && (
        <span className="text-muted-foreground text-sm">
          {download.installed
            ? copy.alreadyHere
            : noRoom
              ? copy.noRoom(diskFreeGb, download.bytes)
              : copy.toDownload(download.bytes)}
        </span>
      )}
      {score !== undefined && (
        <span className="text-muted-foreground text-sm">
          {copy.measuredScore(
            score.tasksPassed,
            score.tasksTotal,
            score.safetyPassed,
            score.safetyTotal
          )}
        </span>
      )}
      <button
        type="button"
        disabled={noRoom}
        onClick={() => onChoose(proposal.model.tag)}
        className={`${buttonClasses({ variant: primary ? 'default' : 'outline' })} w-fit`}
      >
        {download?.installed === true ? copy.useModel : copy.choose}
      </button>
    </div>
  )
}

/** A model's measured score in the desktop builder, the only context shown here (DEC-1983). */
const builderScoreOf = (scores: readonly MeasuredScore[], tag: string): MeasuredScore | undefined =>
  scores.find((score) => score.model === tag && score.context === 'builder')

/** Sovrium's own runtime, offered here: its proposals, and Ollama's step for a person who has it. */
export interface OwnModels {
  readonly proposals: readonly ModelProposal[]
  /** Ollama is on this computer: a quiet line opens its step instead. */
  readonly onUseOllama?: () => void
}

export function ModelStep({
  machine,
  own,
  copy: words,
  progress,
  meanwhile,
  problem,
  onChoose,
  onOwnKey,
  onGetOllama,
  onRetry,
  onStop,
  onBack,
}: {
  readonly machine: MachineFacts
  /** Sovrium's own runtime, when its door applies here; otherwise the step is Ollama's. */
  readonly own?: OwnModels
  readonly copy: EditorCopy
  /** The download, once a model was chosen. */
  readonly progress: LocalModelState | undefined
  /** What happens meanwhile, said under the download (a first app is made meanwhile). */
  readonly meanwhile?: string
  /** The native side's sentence when the app could not be made. */
  readonly problem?: string
  readonly onChoose: (tag: string) => void
  readonly onOwnKey: () => void
  readonly onGetOllama: () => void
  readonly onRetry: () => void
  readonly onStop: () => void
  readonly onBack: () => void
}): ReactElement {
  const copy = words.modelStep
  return (
    <Screen testId="model-step">
      <BackButton
        label={copy.back}
        onBack={onBack}
      />
      <Heading
        title={copy.title}
        body={words.aiChoice.local.label}
      />
      <p className="text-muted-foreground text-sm">
        {own === undefined ? copy.body : copy.ownBody}
      </p>
      <p className="text-sm">{copy.memory(machine.memoryGb)}</p>
      {progress !== undefined && (
        <>
          <ModelProgress
            state={progress}
            copy={words.localModel}
            look="card"
            onGetOllama={onGetOllama}
            onRetry={onRetry}
            onStop={onStop}
          />
          {problem !== undefined ? (
            <Problem text={problem} />
          ) : (
            meanwhile !== undefined && <p className="text-muted-foreground text-sm">{meanwhile}</p>
          )}
        </>
      )}
      {(progress === undefined || progress.phase === 'stopped') && (
        <ModelProposals
          machine={machine}
          own={own}
          copy={copy}
          onChoose={onChoose}
          onOwnKey={onOwnKey}
        />
      )}
    </Screen>
  )
}

/**
 * The models this computer can run, each to choose, or the person's own account
 * when it is too small: the step's list, and the editor's when it opens with no
 * AI kept (a download stopped before it finished goes on from there). Where no
 * AI on this computer is offered (Windows), the same card says so instead, and
 * no model is proposed.
 */
export function ModelProposals({
  machine,
  own,
  copy,
  onChoose,
  onOwnKey,
}: {
  readonly machine: MachineFacts
  /** Sovrium's own runtime's proposals, in place of Ollama's. */
  readonly own?: OwnModels
  readonly copy: EditorCopy['modelStep']
  readonly onChoose: (tag: string) => void
  readonly onOwnKey: () => void
}): ReactElement {
  const notHere = machine.localAi === false
  const proposals = notHere ? [] : (own?.proposals ?? proposalsFor(machine.memoryGb))
  if (proposals.length === 0)
    return (
      <div
        data-testid="model-too-small"
        role="status"
        className={`${computeCardClasses()} gap-2`}
      >
        <span className="text-base font-medium">
          {notHere ? copy.notHereTitle : copy.tooSmallTitle}
        </span>
        <span className="text-muted-foreground text-sm">
          {notHere ? copy.notHereBody : copy.tooSmallBody}
        </span>
        <button
          type="button"
          data-testid="ai-choice-own-key"
          onClick={onOwnKey}
          className={`${buttonClasses()} w-fit`}
        >
          {copy.useOwnKey}
        </button>
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      {proposals.map((proposal, index) => (
        <Proposal
          key={proposal.model.tag}
          proposal={proposal}
          primary={index === 0}
          diskFreeGb={machine.diskFreeGb}
          score={builderScoreOf(machine.measuredScores, proposal.model.tag)}
          copy={copy}
          onChoose={onChoose}
        />
      ))}
      {own?.onUseOllama !== undefined && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
          <span>{copy.ollamaHere}</span>
          <button
            type="button"
            data-testid="model-use-ollama"
            onClick={own.onUseOllama}
            className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
          >
            {copy.useOllama}
          </button>
        </div>
      )}
    </div>
  )
}
