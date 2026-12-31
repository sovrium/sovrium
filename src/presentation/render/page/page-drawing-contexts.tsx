/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement, type ReactNode } from 'react'
import {
  ImagePriorityContext,
  imagePriorityClaim,
} from '@/presentation/render/elements/image-priority'
import {
  AgentTitlesContext,
  agentTitlesOf,
} from '@/presentation/render/registry/agent-titles-context'
import { ConsentPurposesContext } from '@/presentation/render/registry/consent-purposes-context'
import { componentField, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** Whether the page draws a `hero` image its author did not defer: it is the one fetched first. */
const fetchesHeroFirst = (page: Page, components: App['components']): boolean =>
  someComponentInTree(
    page.components,
    components,
    (item) =>
      item.type === 'image' &&
      (item as { readonly variant?: unknown }).variant === 'hero' &&
      keyOf(componentField(item, 'props'), 'loading') === undefined
  )

/**
 * What the components of one page read while it is drawn: the app's consent
 * purposes, the names its agents are shown by, and the claim that lets one image of the page be fetched first —
 * none when the page has a hero, which keeps that priority.
 */
export function PageDrawingContexts({
  input: { app, page, appComponents },
  children,
}: {
  /** The page being drawn, its app, and the app's templates the page may reference. */
  readonly input: {
    readonly app: App
    readonly page: Page
    readonly appComponents: App['components']
  }
  readonly children: ReactNode
}): ReactElement {
  return (
    <ConsentPurposesContext.Provider value={app.consent?.purposes}>
      <AgentTitlesContext.Provider value={agentTitlesOf(app.agents)}>
        <ImagePriorityContext.Provider
          value={imagePriorityClaim(!fetchesHeroFirst(page, appComponents))}
        >
          {children}
        </ImagePriorityContext.Provider>
      </AgentTitlesContext.Provider>
    </ConsentPurposesContext.Provider>
  )
}
