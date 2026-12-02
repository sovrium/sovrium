/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words a record sheet over a sharing table draws for a reader who reads
 * its record through a share: « Shared with you · {level} » under the title,
 * the name of each level, and what a save answered not found says. A sheet
 * declaring `share: true` also carries its Share dialog's words and the app's
 * declared groups. Resolved here, in the page language, so an author's
 * override applies; absent on a table that declares no `permissions.share`,
 * which is how the island knows no share can reach it.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'

const LEVELS = ['view', 'comment', 'edit', 'full'] as const

/** The dialog's words, by their key under `share.`. */
const DIALOG_KEYS = [
  'button',
  'title',
  'intro',
  'recipientKind',
  'person',
  'groupOption',
  'email',
  'access',
  'until',
  'people',
  'groupWord',
  'accessFor',
  'untilDate',
  'remove',
  'none',
  'done',
  'removed',
  'lostAccess',
  'error.share_recipient_unknown',
  'error.share_group_unknown',
  'error.share_recipient_self',
  'error.share_level_too_high',
  'error.share_expiry_invalid',
  'error.share_limit_reached',
  'error.share_chain_too_long',
  'error.share_exists',
  'error.tooMany',
] as const

/** What the sheet's Share dialog draws: its words, and the groups a share may name. */
interface ShareDialogWords {
  readonly words: Readonly<Record<string, string>>
  readonly groups: readonly string[]
}

/** The share words a sheet's island receives. */
interface DrawerShareWords {
  readonly line: string
  readonly levels: Record<string, string>
  readonly lostAccess: string
  readonly dialog?: ShareDialogWords
}

/** The sheet's own share facts: its `share: true`, and the app's declared groups. */
interface SheetShareFacts {
  readonly share: boolean
  readonly groups: readonly string[]
}

/** The sheet's share words, as a spread of its island props. */
export const drawerShareWords = (
  bound: { readonly tables: Tables | undefined; readonly table: string | undefined },
  sheet: SheetShareFacts,
  currentLang: string | undefined,
  languages: Languages | undefined
): { readonly shareWords?: DrawerShareWords } => {
  const table = bound.tables?.find((candidate) => candidate.name === bound.table)
  if (!declaresShare(table)) return {}
  const resolve = (key: string) => resolveInterpreterString(key, currentLang, languages)
  const dialog: ShareDialogWords = {
    words: {
      ...Object.fromEntries(DIALOG_KEYS.map((key) => [key, resolve(`share.${key}`)])),
      failed: resolve('form.operationFailed'),
    },
    groups: sheet.groups,
  }
  return {
    shareWords: {
      line: resolve('share.sharedWithYou'),
      levels: Object.fromEntries(LEVELS.map((level) => [level, resolve(`share.level.${level}`)])),
      lostAccess: resolve('share.lostAccess'),
      ...(sheet.share ? { dialog } : {}),
    },
  }
}
