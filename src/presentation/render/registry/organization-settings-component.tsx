/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderSettings } from '@/presentation/design/organization-settings-markup'
import {
  SETTINGS_BORROWED_WORDS,
  SETTINGS_WORDS,
  type OrganizationSettingsWord,
} from '@/presentation/design/organization-settings-words'
import { stampedOrganizationFacts } from '@/presentation/render/resolve/organization-blocks-stamp'
import {
  organizationBlockIsland,
  organizationBlockWords,
  organizationWideHost,
  organizationWordKeys,
  UNREADY,
} from './organization-block-host'
import type { ComponentRenderer } from './component-dispatch-config'

/** The catalogue key of each word of the block. */
const WORD_KEYS: Readonly<Record<OrganizationSettingsWord, string>> = {
  ...organizationWordKeys(SETTINGS_WORDS),
  ...SETTINGS_BORROWED_WORDS,
}

/**
 * The server's draw of an `organization-settings`: the name of the organisation
 * its reader owns, the download of what it holds, and its closing. Nothing at
 * all is drawn for anybody but an owner, the element that stands for the block
 * included.
 */
export const organizationSettingsComponent: ComponentRenderer<'organization-settings'> = ({
  component,
  elementProps,
  currentLang,
  languages,
}) => {
  const settings = stampedOrganizationFacts(component)
  if (settings === undefined) return null
  const { name } = settings.organization
  const words = organizationBlockWords(WORD_KEYS, currentLang, languages)
  return (
    <div
      {...organizationWideHost(elementProps)}
      {...organizationBlockIsland('settings', { settings, words })}
    >
      {renderSettings({
        words,
        organization: name,
        name: { input: { value: name, readOnly: true }, save: UNREADY },
        download: UNREADY,
        close: UNREADY,
      })}
    </div>
  )
}
