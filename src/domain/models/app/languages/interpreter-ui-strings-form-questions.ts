/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings a hosted form writes around its questions: a
 * ranking's move buttons, what a move announces and its keep-order box, the
 * welcome screen's button, the button an embedded video is drawn as, the
 * format under a masked field and the refusal of an answer that does not fill
 * it, the refusal of a calculation the other answers do not give, and the
 * status of a question whose chosen option another answer withdrew, and the
 * boxes of a duration and a date range with how each answer reads, and the word
 * after an optional field's label. Part of {@link INTERPRETER_UI_STRINGS}.
 * English is the default, French is built in, and an author renames any key
 * under `sovrium.<key>`.
 */
export const FORM_QUESTION_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    /** A ranking question's buttons moving one option, named after it. */
    'form.moveUp': { en: 'Move {label} up', fr: 'Monter {label}' },
    'form.moveDown': { en: 'Move {label} down', fr: 'Descendre {label}' },
    /** Said to assistive technology after a ranking's option is moved. */
    'form.rankingMoved': {
      en: '{label}, position {position} of {count}',
      fr: '{label}, position {position} sur {count}',
    },
    /** The box under a ranking that answers it with the order shown. */
    'form.rankingKeepOrder': { en: 'Keep this order', fr: 'Garder cet ordre' },
    /** The button of a hosted form's welcome screen (`display.welcome`), when it names none. */
    'form.welcomeStart': { en: 'Start', fr: 'Commencer' },
    /** The button an embedded YouTube or Vimeo video is drawn as, before anything is asked of it. */
    'form.mediaEmbedLoad': {
      en: 'Load {title} from {provider}',
      fr: 'Charger {title} depuis {provider}',
    },
    /** The format a masked answer is written in, printed under its field (`mask`). */
    'form.maskFormat': { en: 'Format: {mask}', fr: 'Format : {mask}' },
    /** A masked answer that does not fill its mask, refused by the server or held by the browser. */
    'form.maskRefused': {
      en: '{label} must be written in the format {mask}',
      fr: 'Saisissez {label} au format {mask}',
    },
    /** A posted calculation that another of its cases, or its formula, would not give. */
    'form.calculationDisagrees': {
      en: '{label} does not agree with the value computed from the other answers',
      fr: '{label} ne correspond pas à la valeur calculée à partir de vos autres réponses',
    },
    /** The Other choice of a radio or multi-select question (`other`), when it names none. */
    'form.otherChoice': { en: 'Other', fr: 'Autre' },
    /** The name of the Other choice's box, read by a screen reader. */
    'form.otherBox': { en: '{label}, your answer', fr: '{label}, votre réponse' },
    /** The Other choice picked with its box left empty. */
    'form.otherEmpty': {
      en: 'Type your answer for {label}',
      fr: 'Précisez votre réponse pour {label}',
    },
    /** The name of one mark of a rating question, read by a screen reader. */
    'form.ratingMarkOf': { en: '{rank} of {max}', fr: '{rank} sur {max}' },
    /** The two boxes of a duration question, and how its answer reads on a review and in a copy. */
    'form.durationHours': { en: 'Hours', fr: 'Heures' },
    'form.durationMinutes': { en: 'Minutes', fr: 'Minutes' },
    'form.durationValue': { en: '{hours} h {minutes} min', fr: '{hours} h {minutes} min' },
    /** The two dates of a date-range question, and how its answer reads on a review and in a copy. */
    'form.rangeStart': { en: 'Start', fr: 'Début' },
    'form.rangeEnd': { en: 'End', fr: 'Fin' },
    'form.rangeValue': { en: '{start} to {end}', fr: 'du {start} au {end}' },
    /** A choice question whose chosen option another answer withdrew (an option's `visibleWhen`). */
    'form.optionsChanged': {
      en: 'The choices for {label} changed',
      fr: 'Les choix de {label} ont changé',
    },
    /** The word after an optional field's label, in a form that marks its optional fields. */
    'form.optional': { en: 'Optional', fr: 'Facultatif' },
  }
