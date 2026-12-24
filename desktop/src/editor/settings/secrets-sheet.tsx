/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Passwords and keys" ([internal ref] point 4, `add-secret.md`): shadcn's Sheet
 * (Base UI's Dialog, drawn with the engine's sheet recipe), opened from
 * Settings or from the chat's paste guard. It slides over the panel, from its
 * own edge and at its width: the app on the right is a native view this page
 * cannot draw over.
 *
 * It lists what the open app asks for (`app_secrets_list`), by the service each
 * is for, and whether it is set. A value is typed here, sent once to the native
 * side (`app_secret_write`), which keeps it in the computer's keychain, and the
 * field is emptied: no value is ever read back, shown, sent to the chat or kept
 * in this window. Replace writes a new one under the same name; Remove takes it
 * away (`app_secret_remove`).
 */

import { Dialog } from '@base-ui/react/dialog'
import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import {
  computeItemActionsClasses,
  computeItemClasses,
  computeItemContentClasses,
  computeItemDescriptionClasses,
  computeItemTitleClasses,
} from '@/presentation/design/item-default-classes'
import {
  computeSheetContentClasses,
  computeSheetDescriptionClasses,
  computeSheetHeaderClasses,
  computeSheetTitleClasses,
} from '@/presentation/design/sheet-default-classes'
import { computeSheetOverlayClasses } from '@/presentation/design/dialog-default-classes'
import { useCallback, useEffect, useState } from 'react'
import { appSecretRemove, appSecretsList, appSecretWrite, saying } from '../ipc'
import { buttonClasses, EmptyState, Icon, Problem, Reading } from '../ui'
import type { EditorCopy } from '../copy'
import type { DeclaredSecret } from '../model'
import type { FormEvent, ReactElement } from 'react'

type SecretsCopy = EditorCopy['secrets']

type Listed =
  | { readonly kind: 'reading' }
  | { readonly kind: 'failed'; readonly text: string }
  | { readonly kind: 'read'; readonly rows: readonly DeclaredSecret[] }

/** One name the app asks for: set or not, and the way to set, replace or remove it. */
function SecretRow({
  secret,
  copy,
  onSet,
}: {
  readonly secret: DeclaredSecret
  readonly copy: SecretsCopy
  readonly onSet: (name: string, isSet: boolean) => void
}): ReactElement {
  const [editing, setEditing] = useState(false)
  // The value lives in this field only, until it is sent; then it is emptied.
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const open = !secret.isSet || editing
  const fieldId = `secret-${secret.name}`

  const onSave = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (value === '' || saving) return
      setSaving(true)
      setProblem(undefined)
      const sent = value
      setValue('')
      void saying(appSecretWrite(secret.name, sent)).then(
        () => {
          // The emptied field stays, under the row now saying it is set.
          setSaving(false)
          setEditing(true)
          onSet(secret.name, true)
        },
        (text: string) => {
          setSaving(false)
          setProblem(text)
        }
      )
    },
    [value, saving, secret.name, onSet]
  )

  const onRemove = useCallback(() => {
    setProblem(undefined)
    void saying(appSecretRemove(secret.name)).then(() => {
      setEditing(false)
      onSet(secret.name, false)
    }, setProblem)
  }, [secret.name, onSet])

  const label = secret.service === '' ? secret.name : secret.service
  return (
    <li
      data-testid="secret-row"
      data-slot="item"
      className={`${computeItemClasses({ variant: 'outline' })} flex-col items-stretch gap-2`}
    >
      <div className="flex items-start gap-2">
        <span className={computeItemContentClasses()}>
          <span className={computeItemTitleClasses()}>{label}</span>
          {label !== secret.name && (
            <span className={`${computeItemDescriptionClasses()} font-mono`}>{secret.name}</span>
          )}
        </span>
        <span
          data-testid="secret-state"
          data-set={secret.isSet ? 'true' : 'false'}
          className={computeBadgeClasses({ variant: secret.isSet ? 'success' : 'secondary' })}
        >
          {secret.isSet ? copy.saved : copy.notSet}
        </span>
      </div>
      {open && (
        <form
          onSubmit={onSave}
          className="flex items-center gap-2"
        >
          <label
            htmlFor={fieldId}
            className="sr-only"
          >
            {copy.value}
          </label>
          <input
            id={fieldId}
            data-testid="secret-value"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className={computeInputDefaultClasses()}
          />
          <button
            type="submit"
            data-testid="secret-save"
            disabled={value === '' || saving}
            className={buttonClasses({ size: 'sm' })}
          >
            {copy.save}
          </button>
        </form>
      )}
      {secret.isSet && (
        <div className={computeItemActionsClasses()}>
          {!open && (
            <button
              type="button"
              data-testid="secret-replace"
              onClick={() => setEditing(true)}
              className={buttonClasses({ variant: 'outline', size: 'sm' })}
            >
              {copy.replace}
            </button>
          )}
          <button
            type="button"
            data-testid="secret-remove"
            onClick={onRemove}
            className={buttonClasses({ variant: 'ghost', size: 'sm' })}
          >
            {copy.remove}
          </button>
        </div>
      )}
      {problem !== undefined && <Problem text={problem} />}
    </li>
  )
}

function SecretsList({ copy }: { readonly copy: SecretsCopy }): ReactElement {
  const [listed, setListed] = useState<Listed>({ kind: 'reading' })

  useEffect(() => {
    void saying(appSecretsList()).then(
      (rows) => setListed({ kind: 'read', rows }),
      (text: string) => setListed({ kind: 'failed', text })
    )
  }, [])

  const onSet = useCallback(
    (name: string, isSet: boolean) =>
      setListed((now) =>
        now.kind === 'read'
          ? { ...now, rows: now.rows.map((row) => (row.name === name ? { ...row, isSet } : row)) }
          : now
      ),
    []
  )

  if (listed.kind === 'reading') return <Reading label={copy.reading} />
  if (listed.kind === 'failed') return <Problem text={listed.text} />
  if (listed.rows.length === 0)
    return (
      <EmptyState
        title={copy.title}
        body={copy.empty}
      />
    )
  return (
    <ul className="flex flex-col gap-2">
      {listed.rows.map((secret) => (
        <SecretRow
          key={secret.name}
          secret={secret}
          copy={copy}
          onSet={onSet}
        />
      ))}
    </ul>
  )
}

export function SecretsSheet({
  open,
  copy,
  onClose,
}: {
  readonly open: boolean
  readonly copy: SecretsCopy
  readonly onClose: () => void
}): ReactElement {
  return (
    <Dialog.Root
      modal
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          data-slot="sheet-overlay"
          className={computeSheetOverlayClasses()}
        />
        <Dialog.Popup
          data-slot="sheet-content"
          data-side="left"
          data-testid="secrets-sheet"
          className={`${computeSheetContentClasses()} w-[26rem] max-w-full`}
        >
          <div className={`${computeSheetHeaderClasses()} pr-12`}>
            <Dialog.Title className={computeSheetTitleClasses()}>{copy.title}</Dialog.Title>
            <Dialog.Description className={computeSheetDescriptionClasses()}>
              {copy.intro}
            </Dialog.Description>
          </div>
          <Dialog.Close
            aria-label={copy.close}
            title={copy.close}
            className={`${buttonClasses({ variant: 'ghost', size: 'icon-sm' })} absolute top-3 right-3`}
          >
            <Icon name="close" />
          </Dialog.Close>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {/* Read anew each time the sheet opens: what is set may have changed elsewhere. */}
            {open && <SecretsList copy={copy} />}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
