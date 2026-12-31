/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of a reviewed AI field's waiting proposal in a
 * grid cell (`datatable.aiReview.*`): its two controls, the word drawn while
 * one is saving, and the toast of a request the server refused. Part of the
 * interpreter catalogue through the controls table; the grid receives the
 * ones that differ from English in its `uiStrings`, and an author renames any
 * of them under `sovrium.<key>`.
 */
export const AI_REVIEW_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'datatable.aiReview.accept': { en: 'Accept suggestion', fr: 'Accepter la suggestion' },
  'datatable.aiReview.dismiss': { en: 'Dismiss suggestion', fr: 'Ignorer la suggestion' },
  'datatable.aiReview.saving': { en: 'Saving…', fr: 'Enregistrement…' },
  'datatable.aiReview.refused': {
    en: 'Nothing was changed. Reload the page and try again.',
    fr: 'Rien n’a été modifié. Rechargez la page et réessayez.',
  },
}
