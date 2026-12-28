/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { renderRefusal } from '@/presentation/design/organization-block-markup'
import { loadDocumentAt } from '../runtime/follow-address'
import { BlockDialog, BlockField } from './block-dialog'
import {
  CHOOSE_ORGANIZATION_PATH,
  ORGANIZATIONS_ADDRESS,
  sendOrganizationWrite,
} from './organization-block'
import type { SettingsFacts } from '@/domain/models/app/auth/organization-settings-service'
import type { OrganizationSettingsWords } from '@/presentation/design/organization-settings-words'
import type { ReactElement } from 'react'

/** What the question is asked about, and what its answers lead to. */
interface CloseOrganizationProps {
  readonly settings: SettingsFacts
  readonly words: OrganizationSettingsWords
  readonly onClose: () => void
  /** Its name is another than the one typed. */
  readonly onRenamed: () => void
  /** She owns it no more. */
  readonly onLost: () => void
}

/**
 * Close it for good. Closed, the question stays as it is until the page where
 * she chooses what she works in next arrives: nothing of it can be opened here.
 */
function useClosing({ settings, onRenamed, onLost }: CloseOrganizationProps) {
  const { id } = settings.organization
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<'failed' | 'close.renamed'>()
  const field = useRef<HTMLInputElement>(null)
  const close = useCallback(
    async (name: string): Promise<void> => {
      setPending(true)
      setFailure(undefined)
      const address = `${ORGANIZATIONS_ADDRESS}/${id}/close`
      // It changes nothing the page reads again: another page opens.
      const write = { method: 'POST', address, body: { name }, changes: address } as const
      const { ok, status, told } = await sendOrganizationWrite(write)
      const next = `${CHOOSE_ORGANIZATION_PATH}?closed=${encodeURIComponent(id)}`
      if (ok && loadDocumentAt(next)) return
      setPending(false)
      if (status === 404) return onLost()
      if (told) return
      // The name typed is the one drawn: refused, it was changed meanwhile.
      const renamed = status === 400
      setFailure(renamed ? 'close.renamed' : 'failed')
      if (!renamed) return
      onRenamed()
      // The button goes off until the new name is typed: the focus waits where it is.
      field.current?.focus()
    },
    [id, onRenamed, onLost]
  )
  return { field, pending, failure, close }
}

/** The question that closes an organisation, answered by typing its name. */
export default function CloseOrganizationDialog(props: CloseOrganizationProps): ReactElement {
  const { settings, words, onClose } = props
  const { people, appName } = settings
  const organization = settings.organization.name
  const [typed, setTyped] = useState('')
  const { field, pending, failure, close } = useClosing(props)
  const said = (template: string): string =>
    fillPlaceholders(template, { organization, app: appName, count: people })
  return (
    <BlockDialog
      role="alertdialog"
      title={said(words['close.title'])}
      text={said(words[people === 1 ? 'close.stopsOne' : 'close.stops'])}
      note={said(words['close.keeps'])}
      cancel={words.cancel}
      confirm={words['close.confirm']}
      variant="destructive"
      locked={typed.trim() !== organization.trim()}
      pending={pending}
      holds
      onAnswer={() => void close(typed)}
      onClose={onClose}
    >
      {failure !== undefined &&
        renderRefusal({ title: words[`${failure}.title`], text: words[`${failure}.body`] })}
      <BlockField
        ref={field}
        type="text"
        spellCheck={false}
        label={said(words['close.type'])}
        value={typed}
        readOnly={pending}
        onChange={(event) => setTyped(event.target.value)}
      />
    </BlockDialog>
  )
}
