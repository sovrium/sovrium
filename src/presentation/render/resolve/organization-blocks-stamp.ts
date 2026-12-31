/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import { someComponentInTree } from './component-template-walker'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { OrganizationApiKeys } from '@/domain/models/app/auth/organization-api-keys-service'
import type { OrganizationPeople } from '@/domain/models/app/auth/organization-people-service'
import type { SettingsFacts } from '@/domain/models/app/auth/organization-settings-service'
import type { OwnOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/** What a switcher is drawn from: its reader's organisations, and the app's name. */
export interface SwitcherFacts {
  readonly own: OwnOrganizations
  readonly appName: string
  /** The page also draws the settings: a rename there reaches the switcher, a plain name included. */
  readonly renamable?: true
}

/** What each organisation block of a page is drawn from, by its type. */
export interface OrganizationBlockFacts {
  readonly 'organization-switcher'?: SwitcherFacts | undefined
  readonly 'organization-people'?: OrganizationPeople | undefined
  readonly 'organization-settings'?: SettingsFacts | undefined
  readonly 'organization-api-keys'?: OrganizationApiKeys | undefined
}

type BlockType = keyof OrganizationBlockFacts

/** The key a block carries its facts under while it is drawn. */
const FACTS_KEY = '_organizationFacts'

/** What the facts of a page's blocks are read from. */
interface Asked {
  readonly components: Page['components']
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly read: NonNullable<DataSourceDb['readOrganizationFacts']>
}

const switcherFacts = async ({ app, session, read }: Asked): Promise<SwitcherFacts | undefined> => {
  const own = await read('own', app, session)
  return own === undefined ? undefined : { own, appName: displayNameOf(app) }
}

const settingsFacts = async ({ app, session, read }: Asked): Promise<SettingsFacts | undefined> => {
  const settings = await read('settings', app, session)
  return settings === undefined ? undefined : { ...settings, appName: displayNameOf(app) }
}

/** The switcher's facts, on a page that may also draw the settings. */
const besideSettings = (
  switcher: SwitcherFacts | undefined,
  settings: SettingsFacts | undefined
): SwitcherFacts | undefined =>
  switcher === undefined || settings === undefined ? switcher : { ...switcher, renamable: true }

/** Whether what is drawn places a block, whichever template holds it. */
const places = ({ components, app }: Asked, type: BlockType): boolean =>
  someComponentInTree(components, app.components, (node) => node.type === type)

/**
 * The facts of the page's organisation blocks, each read only when what is
 * drawn places its block: any other page asks nothing. A block there is nothing
 * to say in, for this reader, has none.
 */
export const organizationFactsForPage = async (
  components: Page['components'],
  app: App,
  session: SessionInfo | undefined,
  db: DataSourceDb | undefined
): Promise<OrganizationBlockFacts | undefined> => {
  const read = db?.readOrganizationFacts
  if (read === undefined || app.auth?.organizations === undefined) return undefined
  const asked: Asked = { components, app, session, read }
  const [switcher, people, settings, apiKeys] = await Promise.all([
    places(asked, 'organization-switcher') ? switcherFacts(asked) : undefined,
    places(asked, 'organization-people') ? read('people', app, session) : undefined,
    places(asked, 'organization-settings') ? settingsFacts(asked) : undefined,
    places(asked, 'organization-api-keys') ? read('apiKeys', app, session) : undefined,
  ])
  const facts: OrganizationBlockFacts = {
    'organization-switcher': besideSettings(switcher, settings),
    'organization-people': people,
    'organization-settings': settings,
    'organization-api-keys': apiKeys,
  }
  return Object.values(facts).every((one) => one === undefined) ? undefined : facts
}

/**
 * `components` with every organisation block carrying its facts. Written on the
 * node rather than provided around the page: a tab's panel is drawn apart from
 * its page. Without facts, what it is given comes back as it is.
 */
export const stampOrganizationBlocks = <T>(
  components: T,
  facts: OrganizationBlockFacts | undefined
): T => {
  if (facts === undefined) return components
  const byType = new Map<unknown, unknown>(Object.entries(facts))
  return mapObjectNodes(components, (node) => {
    const own = byType.get(node['type'])
    return own === undefined ? node : { ...node, [FACTS_KEY]: own }
  }) as T
}

/** The facts a block of `type` carries, or `undefined`: nothing is drawn. */
export const stampedOrganizationFacts = <K extends BlockType>(
  component: { readonly type: K } | undefined
): OrganizationBlockFacts[K] =>
  (component as { readonly [FACTS_KEY]?: OrganizationBlockFacts[K] } | undefined)?.[FACTS_KEY]
