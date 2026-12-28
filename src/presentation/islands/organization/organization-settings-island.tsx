/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useCallback, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { pendingProps } from '@/presentation/design/organization-block-markup'
import { renderSettings } from '@/presentation/design/organization-settings-markup'
import { renderToast } from '../runtime/toast'
import { reaching, useBlockQuestion, useOrganizationName } from './organization-block'
import { useDownload } from './use-download'
import { useRename } from './use-rename'
import type { SettingsFacts } from '@/domain/models/app/auth/organization-settings-service'
import type { OrganizationSettingsWords } from '@/presentation/design/organization-settings-words'
import type { ReactElement } from 'react'

const loadClosing = () => import('./close-organization-dialog')
const CloseOrganizationDialog = lazy(loadClosing)
const FOR_CLOSING = reaching(loadClosing)

/** What the server draws the block from, sent with it. */
interface SettingsProps {
  readonly settings: SettingsFacts
  readonly words: OrganizationSettingsWords
}

/**
 * She owns the organisation no more: the block says so and leaves the page, the
 * element that stood for it included, as a page drawn now would have none.
 */
function useLostOwnership(name: string, words: OrganizationSettingsWords) {
  const root = useRef<HTMLDivElement>(null)
  const lost = useCallback(() => {
    renderToast(fillPlaceholders(words['people.noLongerOwner'], { organization: name }))
    root.current?.closest('[data-component-type]')?.remove()
  }, [name, words])
  return { root, lost }
}

/**
 * `organization-settings`: an owner renames the organisation she works in,
 * downloads what it holds and closes it. What the server drew stays as it is,
 * and nothing is asked of it until she acts.
 */
export default function OrganizationSettingsIsland({
  settings: drawn,
  words,
}: SettingsProps): ReactElement {
  const [renamed, setRenamed] = useState(false)
  const { name, askName } = useOrganizationName(drawn.organization, renamed)
  const settings = { ...drawn, organization: { ...drawn.organization, name } }
  const onRenamed = useCallback(() => setRenamed(true), [])
  const { root, lost } = useLostOwnership(name, words)
  const { title, question, ask, close } = useBlockQuestion<'close'>()
  const nameDoes = useRename({ organization: drawn.organization, words, onRenamed, onLost: lost })
  const { state, download } = useDownload(drawn.organization.id, lost)
  return renderSettings({
    words,
    organization: name,
    titleRef: title,
    rootRef: root,
    name: nameDoes,
    downloading: state,
    download: { ...pendingProps(state === 'preparing'), onClick: download },
    close: { ...FOR_CLOSING, onClick: (event) => ask('close', event.currentTarget) },
    children: question !== undefined && (
      <Suspense fallback={null}>
        <CloseOrganizationDialog
          {...{ settings, words }}
          onRenamed={askName}
          onClose={() => close()}
          onLost={lost}
        />
      </Suspense>
    ),
  })
}
