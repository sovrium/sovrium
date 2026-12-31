/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The noun each overview count prints after its number, in the operator's
 * console language and inflected for the exact figure its tile shows:
 * « 1 table », « 2 automations », « 0 pages » in English, « 0 page » in French.
 *
 * Each figure is derived as the tile's own number is, from what the attention
 * read already holds — the configuration's declarations (the figures
 * `GET /api/admin/config/reflection` counts), the assignable roles
 * (`GET /api/admin/roles`.`total`), the two halves of the links split, and the
 * sub-line figures — so a noun can never disagree with the number beside it
 * and no source is read twice.
 */

import { assignableRoleNames } from '@/domain/models/app/auth/roles/role'
import { countNoun } from './count-nouns'
import type { ConsoleLanguage } from './operator-language'
import type { AdminAttentionResponse } from '@/domain/models/api/admin/overview/attention'
import type { App } from '@/domain/models/app'

/** The noun fields of the attention body. */
export type AttentionNouns = Pick<
  AdminAttentionResponse,
  | 'tablesNoun'
  | 'fieldsNoun'
  | 'automationsNoun'
  | 'formsNoun'
  | 'agentsNoun'
  | 'bucketsNoun'
  | 'pagesNoun'
  | 'linksNoun'
  | 'rolesNoun'
  | 'teamsNoun'
  | 'bannedNoun'
>

/** The sub-line figures the nouns are inflected for, as the attention body carries them. */
type NounFigures = Pick<
  AdminAttentionResponse,
  'tableFields' | 'linksConfig' | 'linksDb' | 'usersBanned' | 'teams'
>

/** The nouns of every overview count, for `language`. */
export const attentionNouns = (
  app: App,
  figures: Readonly<NounFigures>,
  language: ConsoleLanguage
): AttentionNouns => {
  const noun = (kind: string, count: number) => countNoun(kind, count, language)
  return {
    tablesNoun: noun('table', (app.tables ?? []).length),
    fieldsNoun: noun('field', figures.tableFields),
    automationsNoun: noun('automation', (app.automations ?? []).length),
    formsNoun: noun('form', (app.forms ?? []).length),
    agentsNoun: noun('agent', (app.agents ?? []).length),
    bucketsNoun: noun('bucket', (app.buckets ?? []).length),
    pagesNoun: noun('page', (app.pages ?? []).length),
    linksNoun: noun('link', figures.linksConfig + figures.linksDb),
    rolesNoun: noun('role', assignableRoleNames(app).size),
    teamsNoun: noun('team', figures.teams),
    bannedNoun: noun('banned', figures.usersBanned),
  }
}
