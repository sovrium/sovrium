/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { API_KEY_NAME_MAX } from '@/domain/models/app/auth/organization-api-keys-service'
import {
  computeFieldClasses,
  computeFieldErrorClasses,
} from '@/presentation/design/field-default-classes'
import {
  REVEAL_ADDON,
  REVEAL_COPY,
  REVEAL_FIELD,
  REVEAL_GROUP,
} from '@/presentation/design/organization-api-key-reveal-classes'
import { renderRefusal, type Refusal } from '@/presentation/design/organization-block-markup'
import { BlockChoice } from './block-choice'
import { BlockDialog, BlockField } from './block-dialog'
import { sendOrganizationWrite } from './organization-block'
import { apiKeysAddressOf } from './use-api-keys'
import type { OrganizationApiKeysWords } from '@/presentation/design/organization-api-keys-words'
import type { ReactElement, RefObject } from 'react'

/** What a key made here may be held to. */
type Access = 'full' | 'read'

interface CreateApiKeyProps {
  readonly organization: { readonly id: string; readonly name: string }
  readonly words: OrganizationApiKeysWords
  readonly onClose: () => void
}

/** How long the button says it copied, in milliseconds. */
const COPIED_FOR = 2000

/** Copy `value`, and say for a moment that it was, or that it could not be. */
function useCopy(value: string) {
  const [outcome, setOutcome] = useState<'copied' | 'failed'>()
  useEffect(() => {
    if (outcome !== 'copied') return undefined
    const timer = setTimeout(() => setOutcome(undefined), COPIED_FOR)
    return () => clearTimeout(timer)
  }, [outcome])
  const copy = useCallback(async () => {
    // Absent where the page is not served over HTTPS, and refused by some browsers.
    const copied = await navigator.clipboard?.writeText(value).then(
      () => true,
      () => false
    )
    setOutcome(copied === true ? 'copied' : 'failed')
  }, [value])
  return { outcome, copy }
}

/** The field the new key is copied from, its text selected as it appears. */
function KeyField({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}): ReactElement {
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  return (
    <input
      ref={field}
      type="text"
      readOnly
      autoComplete="off"
      spellCheck={false}
      data-slot="input-group-control"
      aria-label={label}
      value={value}
      // Enter held since the key was asked for would close the only sight of it.
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.preventDefault()
      }}
      className={`${REVEAL_FIELD} font-mono`}
    />
  )
}

/**
 * The new key with its "Copy" button. It is held nowhere but in this dialog, so
 * that closing it leaves nothing of the key.
 */
function NewKey({
  value,
  words,
}: {
  readonly value: string
  readonly words: OrganizationApiKeysWords
}): ReactElement {
  const { outcome, copy } = useCopy(value)
  return (
    <div className={computeFieldClasses()}>
      <div
        data-slot="input-group"
        role="group"
        className={REVEAL_GROUP}
      >
        <KeyField {...{ label: words['apiKeys.made.field'], value }} />
        <div
          data-slot="input-group-addon"
          data-align="inline-end"
          className={REVEAL_ADDON}
        >
          <button
            type="button"
            data-slot="input-group-button"
            onClick={() => void copy()}
            className={REVEAL_COPY}
          >
            <span aria-live="polite">
              {words[outcome === 'copied' ? 'apiKeys.made.copied' : 'apiKeys.made.copy']}
            </span>
          </button>
        </div>
      </div>
      {outcome === 'failed' && (
        <p
          role="alert"
          className={computeFieldErrorClasses()}
        >
          {words['apiKeys.made.copyFailed']}
        </p>
      )}
    </div>
  )
}

/** What the key is asked for with: this organisation alone, and reading alone when she chose it. */
const bodyOf = (name: string, organization: string, access: Access) => ({
  name,
  scope: { organization, ...(access === 'read' && { access }) },
})

/**
 * Make the key. The keys of the page are read again before it is shown, so the
 * list has it already.
 */
function useCreating({ organization, words }: CreateApiKeyProps, access: Access) {
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal>()
  const [made, setMade] = useState<string>()
  const create = useCallback(async (): Promise<void> => {
    const name = input.current?.value.trim() ?? ''
    if (name === '') {
      setRefusal({ text: words['apiKeys.new.nameEmpty'] })
      return input.current?.focus()
    }
    setRefusal(undefined)
    setPending(true)
    const { ok, body, told } = await sendOrganizationWrite({
      method: 'POST',
      address: '/api/auth/api-key/create',
      body: bodyOf(name, organization.id, access),
      changes: apiKeysAddressOf(organization.id),
    })
    setPending(false)
    const { key } = (body ?? {}) as { readonly key?: unknown }
    if (ok && typeof key === 'string') setMade(key)
    else if (!told)
      setRefusal({ title: words['apiKeys.new.failed.title'], text: words['failed.body'] })
  }, [access, organization.id, words])
  return { input, pending, refusal, made, create, clear: () => setRefusal(undefined) }
}

/** The name of the key, and what it may do: everything she can, until she chooses less. */
function KeyFields({
  words,
  input,
  refusal,
  access,
  onAccess,
  onType,
}: {
  readonly words: OrganizationApiKeysWords
  readonly input: RefObject<HTMLInputElement | null>
  readonly refusal: Refusal | undefined
  readonly access: Access
  readonly onAccess: (access: Access) => void
  readonly onType: () => void
}): ReactElement {
  const choices = useMemo(
    () => [
      { value: 'full', label: words['apiKeys.mayDo.everythingYours'] },
      { value: 'read', label: words['apiKeys.mayDo.readOnly'] },
    ],
    [words]
  )
  return (
    <>
      <BlockField
        ref={input}
        label={words['apiKeys.new.fields.name']}
        refused={refusal?.title === undefined ? refusal?.text : undefined}
        name="name"
        type="text"
        maxLength={API_KEY_NAME_MAX}
        onChange={onType}
      />
      <BlockChoice
        label={words['apiKeys.new.fields.mayDo']}
        name="access"
        value={access}
        items={choices}
        onChoose={(chosen) => onAccess(chosen === 'read' ? 'read' : 'full')}
      />
      {refusal?.title !== undefined && renderRefusal(refusal)}
    </>
  )
}

/** Make a key for this organisation and no other, then show it, once, in the same dialog. */
export default function CreateApiKeyDialog(props: CreateApiKeyProps): ReactElement {
  const { organization, words, onClose } = props
  const [access, setAccess] = useState<Access>('full')
  const { input, pending, refusal, made, create, clear } = useCreating(props, access)
  const said = (template: string): string =>
    fillPlaceholders(template, { organization: organization.name })
  if (made !== undefined) {
    // The dialog that asked, still open, which now answers.
    return (
      <BlockDialog
        role="dialog"
        title={words['apiKeys.made.title']}
        text={words['apiKeys.made.body']}
        confirm={words['apiKeys.made.done']}
        pending={false}
        onAnswer={onClose}
        onClose={onClose}
      >
        <NewKey {...{ value: made, words }} />
      </BlockDialog>
    )
  }
  return (
    <BlockDialog
      role="dialog"
      title={said(words['apiKeys.new.title'])}
      text={said(words['apiKeys.new.intro'])}
      cancel={words.cancel}
      confirm={words['apiKeys.new.submit']}
      pending={pending}
      // Closed before its answer, the key would be made and never seen.
      holds
      onAnswer={() => void create()}
      onClose={onClose}
    >
      <KeyFields
        {...{ words, input, refusal, access }}
        onAccess={setAccess}
        onType={clear}
      />
    </BlockDialog>
  )
}
