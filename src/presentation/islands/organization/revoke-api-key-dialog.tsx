/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { holderOf, isKeyOf } from '@/domain/models/app/auth/organization-api-keys-service'
import { nameOfKey } from '@/presentation/design/organization-api-keys-words'
import { renderRefusal } from '@/presentation/design/organization-block-markup'
import { loadDocumentAt } from '../runtime/follow-address'
import { renderToast } from '../runtime/toast'
import { BlockDialog } from './block-dialog'
import {
  CHOOSE_ORGANIZATION_PATH,
  sendOrganizationWrite,
  type OrganizationWrite,
  type Standing,
} from './organization-block'
import { apiKeysAddressOf } from './use-api-keys'
import type {
  OrganizationApiKey,
  OrganizationApiKeys,
} from '@/domain/models/app/auth/organization-api-keys-service'
import type { OrganizationApiKeysWords } from '@/presentation/design/organization-api-keys-words'
import type { ReactElement } from 'react'

interface RevokeApiKeyProps {
  readonly apiKey: OrganizationApiKey
  readonly keys: OrganizationApiKeys
  readonly words: OrganizationApiKeysWords
  readonly reread: () => Promise<Standing>
  /** `true` when the line it was asked from is gone. */
  readonly onClose: (gone?: boolean) => void
}

/** An owner ends any key of the organisation, a member her own. */
const endingOf = ({ apiKey, keys }: RevokeApiKeyProps): OrganizationWrite => {
  const address = apiKeysAddressOf(keys.organization.id)
  return keys.owner
    ? { method: 'DELETE', address: `${address}/${apiKey.id}`, changes: address }
    : {
        method: 'POST',
        address: '/api/auth/api-key/delete',
        body: { keyId: apiKey.id },
        changes: address,
      }
}

/**
 * End the key. One that is gone already (`404`) is no failure: the keys are read
 * again, and a reader who is no longer an owner is told so on the block of a
 * member.
 */
function useRevoking(props: RevokeApiKeyProps) {
  const { keys, words, reread, onClose } = props
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const revoke = useCallback(async (): Promise<void> => {
    setPending(true)
    setFailed(false)
    const { ok, status, told } = await sendOrganizationWrite(endingOf(props))
    if (ok) return onClose(true)
    if (status === 404) {
      const standing = await reread()
      if (standing === 'gone' && loadDocumentAt(CHOOSE_ORGANIZATION_PATH)) return
      if (keys.owner && standing === 'member') {
        const organization = keys.organization.name
        renderToast(fillPlaceholders(words['people.noLongerOwner'], { organization }))
      }
      return onClose(true)
    }
    setPending(false)
    setFailed(!told)
  }, [props, keys, words, reread, onClose])
  return { pending, failed, revoke }
}

/** The question that ends a key: whose it is, and what stops with it. */
export default function RevokeApiKeyDialog(props: RevokeApiKeyProps): ReactElement {
  const { apiKey, keys, words, onClose } = props
  const { pending, failed, revoke } = useRevoking(props)
  const own = isKeyOf(apiKey, keys.reader)
  return (
    <BlockDialog
      role="alertdialog"
      title={fillPlaceholders(words['apiKeys.revokeAsk.title'], {
        key: nameOfKey(apiKey, words).said,
      })}
      text={
        own
          ? words['apiKeys.revokeAsk.bodyMine']
          : fillPlaceholders(words['apiKeys.revokeAsk.body'], { name: holderOf(apiKey) })
      }
      cancel={words['apiKeys.revokeAsk.keep']}
      confirm={words['apiKeys.revokeAsk.confirm']}
      variant="destructive"
      pending={pending}
      onAnswer={() => void revoke()}
      onClose={() => onClose()}
    >
      {failed && renderRefusal({ title: words['failed.title'], text: words['failed.body'] })}
    </BlockDialog>
  )
}
