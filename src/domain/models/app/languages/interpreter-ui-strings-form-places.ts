/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of an address question and a location question: each part's box,
 * the suggestion search and its status, the device-location button and its
 * status, and the refusals naming the question. Part of
 * {@link INTERPRETER_UI_STRINGS}. English is the default, French is built in,
 * and an app rewords any of them under `sovrium.<key>`.
 */
export const FORM_PLACE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The boxes of an address, in the order it draws them. */
  'form.addressStreet': { en: 'Street', fr: 'Rue' },
  'form.addressLine2': { en: 'Address line 2', fr: "Complément d'adresse" },
  'form.addressCity': { en: 'City', fr: 'Ville' },
  'form.addressRegion': { en: 'Region', fr: 'Région' },
  'form.addressPostalCode': { en: 'Postal code', fr: 'Code postal' },
  'form.addressCountry': { en: 'Country', fr: 'Pays' },
  /** The search box suggesting addresses from the operator's geocoder. */
  'form.addressSearch': { en: 'Search for an address', fr: 'Rechercher une adresse' },
  /** Said under the search box when the geocoder cannot answer. */
  'form.addressSuggestionsUnavailable': {
    en: 'Address suggestions are unavailable. Enter the address below.',
    fr: "Les suggestions d'adresse sont indisponibles. Saisissez l'adresse ci-dessous.",
  },
  /** A required address sent without one of its parts. */
  'form.addressStreetMissingNamed': {
    en: '{label}: enter the street',
    fr: '{label} : saisissez la rue',
  },
  'form.addressCityMissingNamed': {
    en: '{label}: enter the city',
    fr: '{label} : saisissez la ville',
  },
  'form.addressPostalCodeMissingNamed': {
    en: '{label}: enter the postal code',
    fr: '{label} : saisissez le code postal',
  },
  'form.addressCountryMissingNamed': {
    en: '{label}: enter the country',
    fr: '{label} : saisissez le pays',
  },
  /** An address its boxes could not have sent: a part too long, not a part, or not text. */
  'form.invalidAddressNamed': {
    en: '{label} must be an address of text parts, each up to 200 characters',
    fr: '{label} doit être une adresse faite de parties en texte, de 200 caractères au plus chacune',
  },
  /** The two boxes of a location, its button and what it says when the device cannot answer. */
  'form.locationLatitude': { en: 'Latitude', fr: 'Latitude' },
  'form.locationLongitude': { en: 'Longitude', fr: 'Longitude' },
  'form.locationUse': { en: 'Use my location', fr: 'Utiliser ma position' },
  'form.locationUnreadable': {
    en: 'Your location could not be read. Enter it below.',
    fr: "Votre position n'a pas pu être lue. Saisissez-la ci-dessous.",
  },
  /** A location off the globe. */
  'form.invalidLocationNamed': {
    en: '{label} must be a latitude from -90 to 90 and a longitude from -180 to 180',
    fr: '{label} doit être une latitude de -90 à 90 et une longitude de -180 à 180',
  },
}
