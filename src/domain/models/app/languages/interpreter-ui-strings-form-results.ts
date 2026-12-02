/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a form's results summary (`results`) and of the link the
 * confirmation offers to it. Part of {@link INTERPRETER_UI_STRINGS}. English is
 * the default, French is built in, and an app rewords any of them under
 * `sovrium.<key>`. A quiz's words (its score, its result page) ride with them.
 */
import { FORM_BOOKING_UI_STRINGS } from './interpreter-ui-strings-form-booking'
import { FORM_PLACE_UI_STRINGS } from './interpreter-ui-strings-form-places'
import { FORM_QUIZ_UI_STRINGS } from './interpreter-ui-strings-form-quiz'
import { FORM_REPEAT_UI_STRINGS } from './interpreter-ui-strings-form-repeat'

export const FORM_RESULTS_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The link a confirmation offers to a respondent the summary's audience admits. */
  'form.seeResults': { en: 'See the results', fr: 'Voir les résultats' },
  /** The heading of the summary page, after the form's title. */
  'form.resultsTitle': { en: 'Results: {title}', fr: 'Résultats : {title}' },
  /** How many answers a question's figures count. */
  'form.resultsAnswers': { en: '{count} answers', fr: '{count} réponses' },
  'form.resultsAnswer': { en: '{count} answer', fr: '{count} réponse' },
  /** A number, rating or scale question's average, the number in the page's own notation. */
  'form.resultsAverage': { en: 'Average: {value}', fr: 'Moyenne : {value}' },
  /** The headings of a choice question's table. */
  'form.resultsChoice': { en: 'Choice', fr: 'Choix' },
  'form.resultsCount': { en: 'Answers', fr: 'Réponses' },
  'form.resultsShare': { en: 'Share', fr: 'Part' },
  /** The name of a rating or scale question's count per mark. */
  'form.resultsMarks': { en: 'Answers per mark', fr: 'Réponses par note' },
  /** The name of a text question's list of shared words. */
  'form.resultsWords': {
    en: 'Words used in at least two answers',
    fr: 'Mots employés dans au moins deux réponses',
  },
  /** The name of a text question's list of its newest answers (`latest`). */
  'form.resultsLatest': { en: 'Latest answers', fr: 'Dernières réponses' },
  /** Before `minAnswers` accepted answers exist, instead of any figure. */
  'form.resultsAwaited': {
    en: 'Results appear once {count} more people have answered',
    fr: 'Les résultats s’afficheront après {count} réponses de plus',
  },
  'form.resultsAwaitedOne': {
    en: 'Results appear once 1 more person has answered',
    fr: 'Les résultats s’afficheront après 1 réponse de plus',
  },
  ...FORM_QUIZ_UI_STRINGS,
  ...FORM_REPEAT_UI_STRINGS,
  ...FORM_PLACE_UI_STRINGS,
  ...FORM_BOOKING_UI_STRINGS,
}
