/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a repeating group (a `repeat` field), of an option that runs
 * out (an option's `limit`) and of a prefetched form: a row's name, the add and
 * remove buttons, the refusals naming a group and its row, what an option has
 * left, and the list of a respondent's earlier answers. Part of
 * {@link INTERPRETER_UI_STRINGS}. English is the default, French is built in,
 * and an app rewords any of them under `sovrium.<key>`.
 */
export const FORM_REPEAT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** A row's name, without `rowLabel`. */
  'form.repeatRowName': { en: 'Row {row}', fr: 'Ligne {row}' },
  /** The button adding a row, without `addLabel`. */
  'form.repeatAdd': { en: 'Add a row', fr: 'Ajouter une ligne' },
  /** The button removing a row, named after it. */
  'form.repeatRemove': { en: 'Remove {row}', fr: 'Retirer : {row}' },
  /** Said to assistive technology after a row is added or removed. */
  'form.repeatRowAdded': { en: '{row} added', fr: '{row} ajoutée' },
  'form.repeatRowRemoved': { en: '{row} removed', fr: '{row} retirée' },
  /** One row's answer refused, wrapping the question's own sentence. */
  'form.repeatRowNamed': {
    en: '{group}, row {row}: {message}',
    fr: '{group}, ligne {row} : {message}',
  },
  /** Fewer rows than `minRows`. */
  'form.repeatTooFewNamed': {
    en: '{group} needs at least {min} rows',
    fr: '{group} demande au moins {min} lignes',
  },
  'form.repeatTooFewOneNamed': {
    en: '{group} needs at least 1 row',
    fr: '{group} demande au moins 1 ligne',
  },
  /** More rows than `maxRows`. */
  'form.repeatTooManyNamed': {
    en: '{group} accepts at most {max} rows',
    fr: '{group} accepte au plus {max} lignes',
  },
  /** What an option that runs out has left (`showRemaining`). */
  'form.optionRemaining': { en: '{count} left', fr: 'Encore {count}' },
  /** An option none of whose places is left. */
  'form.optionSoldOut': { en: 'Sold out', fr: 'Complet' },
  /** The list of a signed-in respondent's earlier submissions (`prefetch.earlierSubmission`). */
  'form.prefetchEarlier': { en: 'Your earlier answers', fr: 'Vos réponses précédentes' },
}
