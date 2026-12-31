/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of the settings of an organisation, each under its key in the
 * engine's catalogue less `organizations.`. The server resolves them in the
 * page language, the author's own first, and hands them to the browser.
 */
export const SETTINGS_WORDS = [
  'settings.title',
  'settings.name.title',
  'settings.name.help',
  'settings.name.save',
  'settings.name.saved',
  'settings.name.empty',
  'settings.name.tooLong',
  'settings.data.title',
  'settings.data.lead',
  'settings.data.help',
  'settings.data.download',
  'settings.data.preparing',
  'settings.data.failed',
  'settings.close.title',
  'settings.close.lead',
  'settings.close.help',
  'settings.close.open',
  'close.title',
  'close.stops',
  'close.stopsOne',
  'close.keeps',
  'close.type',
  'close.renamed.title',
  'close.renamed.body',
  'close.confirm',
  'people.noLongerOwner',
  'failed.title',
  'failed.body',
] as const

/** The engine's own word the block borrows, by the key it has there. */
export const SETTINGS_BORROWED_WORDS = { cancel: 'dialog.cancel' } as const

/** Every word of the block. */
export type OrganizationSettingsWord =
  (typeof SETTINGS_WORDS)[number] | keyof typeof SETTINGS_BORROWED_WORDS

/** The words as the block carries them. */
export type OrganizationSettingsWords = Readonly<Record<OrganizationSettingsWord, string>>
