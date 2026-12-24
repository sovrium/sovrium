/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI choice, wired, the same on a first launch and from Settings
 * (`choose-provider.md`): the choice, then the person's own account or the
 * local model step.
 *
 * Two doors keep the choice, both the native side's ([internal ref] point 5): the
 * own account through `ai_choice_write`, a local model by downloading it
 * (`local_model_pull`, through the window's {@link LocalModel}). What happens
 * once a choice is kept is the caller's: a first launch makes the app, Settings
 * goes back.
 *
 * What Sovrium's own model runtime offers is read once, when the AI setup
 * opens: offered, the local choice and its step are the own
 * runtime's, and a model is installed through it (`own_model_install`); not
 * offered, or unread, everything is Ollama's, exactly as before. A person who
 * has Ollama can still open Ollama's step from the own runtime's, and come
 * back to it.
 *
 * What this computer allows (`machine_facts`) is read once too, when the AI
 * choice opens, and the choice is drawn only once it is known: where no AI on
 * this computer is offered (Windows, [internal ref]) its door is never drawn, not
 * even for a moment. A read that fails draws the choice as everywhere else.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { aiChoiceWrite, machineFacts, openExternal, quietly, saying } from '../ipc'
import { CLOUD_WAITLIST_URL } from '../links'
import { ownProposalsHere } from './local-models'
import { ModelStep } from './model-step'
import { OwnKeyForm } from './own-key-form'
import { getOllama, readOwnOffer } from './use-local-model'
import { AiChoice } from './welcome'
import type { EditorCopy } from '../copy'
import type { AiChoice as AiChoiceKept, MachineFacts, OwnRuntimeStatus, ReadState } from '../model'
import type { LocalModel } from './use-local-model'
import type { ReactElement } from 'react'

type SetupStep = 'ai' | 'own-key' | 'model'

export interface AiSetupProps {
  readonly copy: EditorCopy
  readonly localModel: LocalModel
  /** A first launch: the app is made while the model downloads. */
  readonly firstApp: boolean
  /** The native side's sentence when the app could not be made. */
  readonly problem?: string
  /** Leave the AI choice: back to Welcome, or to Settings. */
  readonly onBack: () => void
  /** The own account is kept, with the choice written; rejects with the sentence to show on the form. */
  readonly onKept: (choice: AiChoiceKept) => Promise<void>
  /** A local model's download started. */
  readonly onPulling: () => void
}

export function AiSetup({
  copy,
  localModel,
  firstApp,
  problem,
  onBack,
  onKept,
  onPulling,
}: AiSetupProps): ReactElement | null {
  const [step, setStep] = useState<SetupStep>('ai')
  const [machine, setMachine] = useState<ReadState<MachineFacts>>({ kind: 'reading' })
  const [offer, setOffer] = useState<OwnRuntimeStatus | undefined>(undefined)
  // Ollama's step opened from the own runtime's, by a person who has Ollama.
  const [ollamaStep, setOllamaStep] = useState(false)

  const readMachine = useCallback(() => {
    setMachine({ kind: 'reading' })
    void machineFacts().then(
      (facts) => setMachine({ kind: 'read', value: facts }),
      () => setMachine({ kind: 'idle' })
    )
  }, [])

  useEffect(() => {
    void readOwnOffer().then(setOffer)
    readMachine()
  }, [readMachine])

  // A read that failed is asked again when the person chooses this computer.
  const unread = machine.kind === 'idle'
  const chooseLocal = useCallback(() => {
    setStep('model')
    setOllamaStep(false)
    if (unread) readMachine()
  }, [unread, readMachine])

  const saveOwnKey = useCallback(
    async (choice: Parameters<typeof aiChoiceWrite>[0], apiKey: string): Promise<void> => {
      await saying(aiChoiceWrite(choice, apiKey))
      await onKept(choice)
    },
    [onKept]
  )

  const { pull, retry, stop, state } = localModel
  // The app is made on the first choice only: a model chosen again after Stop goes on downloading.
  const started = useRef(false)
  const ownProposals =
    machine.kind === 'read' ? ownProposalsHere(machine.value.memoryGb, offer) : undefined
  const door = ownProposals !== undefined && !ollamaStep ? 'own' : 'ollama'
  const choose = useCallback(
    (model: string) => {
      pull(model, door)
      if (started.current) return
      started.current = true
      onPulling()
    },
    [pull, door, onPulling]
  )

  if (step === 'own-key')
    return (
      <OwnKeyForm
        copy={copy}
        onSave={saveOwnKey}
        onBack={() => setStep('ai')}
      />
    )
  // Nothing is drawn until this computer is known: a door drawn then removed would flash.
  if (step === 'ai' && machine.kind === 'reading') return null
  if (step === 'ai' || machine.kind !== 'read')
    return (
      <AiChoice
        copy={copy}
        ownRuntime={offer !== undefined}
        localAi={machine.kind !== 'read' || machine.value.localAi !== false}
        onLocal={chooseLocal}
        onOwnKey={() => setStep('own-key')}
        onWaitlist={() => quietly(openExternal(CLOUD_WAITLIST_URL))}
        onBack={onBack}
      />
    )
  return (
    <ModelStep
      machine={machine.value}
      own={
        ownProposals === undefined || ollamaStep
          ? undefined
          : {
              proposals: ownProposals,
              onUseOllama: machine.value.ollamaInstalled ? () => setOllamaStep(true) : undefined,
            }
      }
      copy={copy}
      progress={state}
      meanwhile={firstApp ? copy.localModel.meanwhile : undefined}
      problem={problem}
      onChoose={choose}
      onOwnKey={() => setStep('own-key')}
      onGetOllama={getOllama}
      onRetry={retry}
      onStop={stop}
      onBack={() => (ollamaStep ? setOllamaStep(false) : setStep('ai'))}
    />
  )
}
