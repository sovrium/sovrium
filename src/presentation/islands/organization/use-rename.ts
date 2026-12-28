/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useId, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  ORGANIZATION_NAME_MAX,
  organizationNameRefusal,
} from '@/domain/models/app/auth/organization-settings-service'
import { pendingProps } from '@/presentation/design/organization-block-markup'
import { renderToast } from '../runtime/toast'
import {
  ORGANIZATION_NAMES,
  ORGANIZATIONS_ADDRESS,
  sendOrganizationWrite,
} from './organization-block'
import type { NameDoes } from '@/presentation/design/organization-settings-markup'
import type { OrganizationSettingsWords } from '@/presentation/design/organization-settings-words'

interface Rename {
  readonly organization: { readonly id: string; readonly name: string }
  readonly words: OrganizationSettingsWords
  /** The name was saved: everything on the page that says it says the new one. */
  readonly onRenamed: () => void
  /** She owns it no more. */
  readonly onLost: () => void
}

/** Send the name, and say what came of it. `true` once it is saved. */
function useSaving({ organization: { id }, words, onRenamed, onLost }: Rename) {
  const [saving, setSaving] = useState(false)
  const save = useCallback(
    async (name: string): Promise<boolean> => {
      setSaving(true)
      const { ok, status, told } = await sendOrganizationWrite({
        method: 'PATCH',
        address: `${ORGANIZATIONS_ADDRESS}/${id}`,
        body: { name },
        changes: ORGANIZATION_NAMES,
      })
      setSaving(false)
      if (ok) {
        onRenamed()
        renderToast(words['settings.name.saved'], 'success')
      } else if (status === 404) onLost()
      else if (!told) {
        renderToast(words['failed.body'], 'error', undefined, { title: words['failed.title'] })
      }
      return ok
    },
    [id, words, onRenamed, onLost]
  )
  return { saving, save }
}

/**
 * The field that renames the organisation. A name it may not have is refused
 * under the field, which keeps what was typed and takes the focus; what she
 * types while a name is being saved stays too.
 */
export function useRename(rename: Rename): NameDoes {
  const { organization, words } = rename
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState(organization.name)
  const [refusal, setRefusal] = useState<'empty' | 'tooLong'>()
  const { saving, save } = useSaving(rename)

  const submit = useCallback(async (): Promise<void> => {
    const refused = organizationNameRefusal(typed)
    setRefusal(refused)
    if (refused !== undefined) return input.current?.focus()
    const name = typed.trim()
    if (await save(name)) setTyped((held) => (held === typed ? name : held))
  }, [typed, save])

  const said =
    refusal !== undefined &&
    fillPlaceholders(words[`settings.name.${refusal}`], { count: ORGANIZATION_NAME_MAX })
  return {
    input: {
      ref: input,
      value: typed,
      onChange: (event) => {
        setTyped(event.target.value)
        setRefusal(undefined)
      },
    },
    onSubmit: (event) => {
      event.preventDefault()
      if (!saving) void submit()
    },
    save: pendingProps(saving),
    saving,
    refused: said === false ? undefined : { id: `${id}-refused`, text: said },
  }
}
