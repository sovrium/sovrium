/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The person's own AI account (`choose-provider.md`, [internal ref] point 6): the
 * service picked by name, its key typed once, masked. The model is the
 * engine's own default for that provider (`defaultModelForProvider`), never
 * shown or asked; a first-party service carries no address. "Another service"
 * is the one entry that asks for its https address and its model name, since
 * no default exists for a server Sovrium does not know.
 *
 * The key lives in this form's memory until it is handed to the native side
 * (`ai_choice_write`), and is never stored in the page. A refusal comes back as
 * the native side's sentence, shown as is, and the person stays here.
 */

import { useState } from 'react'
import { BUILDER_FIRST_PARTY_KEY_KINDS } from '@/domain/models/api/config/builder-channel'
import { computeFieldGroupClasses } from '@/presentation/design/field-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import {
  defaultModelForProvider,
  providerDisplayName,
} from '@/domain/models/process-env/ai/ai-providers'
import { buttonClasses, Field, NativeSelect, Problem } from '../ui'
import { BackButton, Heading, Screen } from './screen'
import type { EditorCopy } from '../copy'
import type { AiChoice } from '../model'
import type { FormEvent, ReactElement } from 'react'

type Service = (typeof BUILDER_FIRST_PARTY_KEY_KINDS)[number] | 'openai-compatible'

const SERVICES: readonly Service[] = [...BUILDER_FIRST_PARTY_KEY_KINDS, 'openai-compatible']

/** An address the native side accepts for another service: https, off this computer. */
const isHttps = (url: string): boolean => /^https:\/\/[^\s/]+/.test(url.trim())

/** The choice the native side keeps, or undefined while the form is incomplete. */
const choiceOf = (service: Service, baseUrl: string, model: string): AiChoice | undefined => {
  if (service === 'openai-compatible')
    return isHttps(baseUrl) && model.trim() !== ''
      ? { kind: service, model: model.trim(), baseUrl: baseUrl.trim() }
      : undefined
  const fallback = defaultModelForProvider(service)
  return fallback === undefined ? undefined : { kind: service, model: fallback }
}

export interface OwnKeyFormProps {
  readonly copy: EditorCopy
  /** Hand the choice and the key over; rejects with the sentence to show. */
  readonly onSave: (choice: AiChoice, apiKey: string) => Promise<void>
  readonly onBack: () => void
}

export function OwnKeyForm({ copy, onSave, onBack }: OwnKeyFormProps): ReactElement {
  const words = copy.ownKey
  const [service, setService] = useState<Service>(SERVICES[0] ?? 'anthropic')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)

  const choice = choiceOf(service, baseUrl, model)
  const complete = choice !== undefined && apiKey.trim() !== ''

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (choice === undefined || !complete || saving) return
    setSaving(true)
    setProblem(undefined)
    onSave(choice, apiKey.trim()).then(
      () => setApiKey(''),
      (sentence: unknown) => {
        setSaving(false)
        setProblem(typeof sentence === 'string' ? sentence : undefined)
      }
    )
  }

  const input = computeInputDefaultClasses()
  return (
    <Screen testId="own-key">
      <BackButton
        label={words.back}
        onBack={onBack}
      />
      <Heading
        title={words.title}
        body={words.body}
      />
      <form
        data-testid="own-key-form"
        onSubmit={submit}
        className={computeFieldGroupClasses()}
      >
        <Field
          id="own-key-service"
          label={words.service}
        >
          <NativeSelect
            id="own-key-service"
            value={service}
            options={SERVICES.map((kind) => ({
              value: kind,
              label: kind === 'openai-compatible' ? words.otherService : providerDisplayName(kind),
            }))}
            testId="own-key-service"
            onChange={setService}
          />
        </Field>
        {service === 'openai-compatible' && (
          <>
            <Field
              id="own-key-base-url"
              label={words.baseUrl}
              hint={words.baseUrlHint}
            >
              <input
                id="own-key-base-url"
                data-testid="own-key-base-url"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                className={input}
              />
            </Field>
            <Field
              id="own-key-model"
              label={words.model}
              hint={words.modelHint}
            >
              <input
                id="own-key-model"
                data-testid="own-key-model"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                className={input}
              />
            </Field>
          </>
        )}
        <Field
          id="own-key-input"
          label={words.key}
          hint={words.keyHint}
        >
          <input
            id="own-key-input"
            data-testid="own-key-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            className={input}
          />
        </Field>
        {problem !== undefined && (
          <Problem
            text={problem}
            testId="own-key-error"
          />
        )}
        <button
          type="submit"
          data-testid="own-key-save"
          disabled={!complete || saving}
          className={`${buttonClasses()} w-fit`}
        >
          {saving ? words.saving : words.save}
        </button>
      </form>
    </Screen>
  )
}
