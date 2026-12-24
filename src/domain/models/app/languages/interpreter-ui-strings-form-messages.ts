/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sentences a form submission is refused with when a value breaks a rule
 * of its column or of the form, each naming the field by its label, and the
 * refusal of a form not open yet. Part of {@link INTERPRETER_UI_STRINGS}.
 * English is the default, French is built in, and an app rewords any of them
 * for every form under `sovrium.<key>`, keeping to the placeholders the
 * sentence takes.
 */
export const FORM_MESSAGE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** A value a column's rule refuses, with no more precise reason to give. */
  'form.notAcceptedNamed': {
    en: '{label} does not accept this value',
    fr: 'Le champ {label} n’accepte pas cette valeur',
  },
  /** A choice the field does not offer, or one its options withhold. */
  'form.optionNotOfferedNamed': {
    en: '{label} does not offer this choice',
    fr: 'Le champ {label} ne propose pas ce choix',
  },
  /** A link to a record that does not exist, or one the form does not offer. */
  'form.recordMissingNamed': {
    en: 'The record chosen for {label} no longer exists',
    fr: 'L’enregistrement choisi pour {label} n’existe plus',
  },
  /** A number below its column's `min`. */
  'form.belowMinNamed': {
    en: '{label} must be at least {min}',
    fr: 'Le champ {label} doit valoir au moins {min}',
  },
  /** A number above its column's `max`. */
  'form.aboveMaxNamed': {
    en: '{label} must be at most {max}',
    fr: 'Le champ {label} doit valoir au plus {max}',
  },
  /** A text longer than its field allows. */
  'form.tooLongNamed': {
    en: '{label} must be at most {max} characters long',
    fr: 'Le champ {label} doit contenir au plus {max} caractères',
  },
  /** A text shorter than its field's `minLength`, refused before the form is sent. */
  'form.tooShortNamed': {
    en: '{label} must be at least {min} characters',
    fr: 'Le champ {label} doit contenir au moins {min} caractères',
  },
  /** A number field holding something that is not a number. */
  'form.invalidNumberNamed': {
    en: '{label} must be a number',
    fr: 'Le champ {label} doit contenir un nombre',
  },
  /** A fraction for a whole-number field (integer, rating, progress). */
  'form.wholeNumberNamed': {
    en: '{label} must be a whole number',
    fr: '{label} doit être un nombre entier',
  },
  /** A phone number the field cannot read. */
  'form.invalidPhoneNamed': {
    en: '{label} must be a valid phone number',
    fr: 'Le champ {label} doit contenir un numéro de téléphone valide',
  },
  /** A date the field cannot read. */
  'form.invalidDateNamed': {
    en: '{label} must be a valid date',
    fr: 'Le champ {label} doit contenir une date valide',
  },
  /** A ranking that does not rank each of its options once. */
  'form.rankEachOnceNamed': {
    en: '{label} must rank each option once',
    fr: 'Le champ {label} doit classer chaque option une seule fois',
  },
  /** A grid answer naming a row or a column the grid does not list. */
  'form.matrixOffersNamed': {
    en: '{label} accepts only the rows and columns it offers',
    fr: 'Le champ {label} n’accepte que les lignes et les colonnes qu’il propose',
  },
  /** A required grid with a row unanswered. */
  'form.matrixRowMissingNamed': {
    en: '{label} needs an answer on every row',
    fr: 'Le champ {label} attend une réponse à chaque ligne',
  },
  /** The name of the colour picker beside a colour question's box. */
  'form.colourPicker': { en: '{label}, colour picker', fr: '{label}, sélecteur de couleur' },
  /** A colour question's answer that is not `#rrggbb`. */
  'form.colourInvalid': {
    en: '{label}: choose a colour',
    fr: '{label} : choisissez une couleur',
  },
  /** A time question's answer that is not a time of day from 00:00 to 23:59. */
  'form.invalidTimeNamed': {
    en: '{label} must be a time such as 14:30',
    fr: 'Le champ {label} doit contenir une heure, par exemple 14:30',
  },
  /** A duration question's answer that is not whole minutes from 0 to 9999 hours. */
  'form.invalidDurationNamed': {
    en: '{label} must be a duration in hours and minutes',
    fr: 'Le champ {label} doit contenir une durée en heures et en minutes',
  },
  /** A date range answered with one date alone, or with something that is not a date. */
  'form.invalidDateRangeNamed': {
    en: '{label} must have a start date and an end date',
    fr: 'Le champ {label} doit avoir une date de début et une date de fin',
  },
  /** A date range whose end comes before its start. */
  'form.rangeEndBeforeStartNamed': {
    en: '{label} must end on or after its start',
    fr: 'Le champ {label} doit se terminer le jour de son début ou après',
  },
  /** A value the form filled itself into a field whose options do not offer it. */
  'form.filledNotOfferedNamed': {
    en: 'This form filled “{value}” into {label}, which does not offer it',
    fr: 'Ce formulaire a rempli le champ {label} avec « {value} », qu’il ne propose pas',
  },
  /** A submission sent before the form's `availability.opensAt`. */
  'form.notYetOpen': {
    en: 'This form is not open yet',
    fr: 'Ce formulaire n’est pas encore ouvert',
  },
}
