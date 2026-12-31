/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the engine's own sign-in page: the page served at
 * the app's sign-in path when sign-in is on and no page of the app answers
 * there. Only the page's own words live here; the forms on it keep their
 * `auth.*`, `passkey.*`, `sso.*` and `twoFactor.*` words. Part of
 * {@link INTERPRETER_UI_STRINGS} through the components table; kept apart only
 * so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 */
export const SIGN_IN_PAGE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The page's heading, and the browser tab's title. */
  'signInPage.title': { en: 'Sign in', fr: 'Connexion' },
  /** The button of the form that mails a sign-in link. */
  'signInPage.sendLink': {
    en: 'Email me a sign-in link',
    fr: 'Recevoir un lien de connexion par e-mail',
  },
  /** The heading over the code form, when the app asks for a second step. */
  'signInPage.secondStep': {
    en: 'Two-step verification',
    fr: 'Vérification en deux étapes',
  },
  /** The heading over the sign-up form, when the app is open to sign-up. */
  'signInPage.signUp': { en: 'Create an account', fr: 'Créer un compte' },
  /** Said instead of a sign-up form when the app is closed to sign-up. */
  'signInPage.signUpClosed': {
    en: 'You need an account to sign in. Ask the administrator of this app for one.',
    fr: 'Vous avez besoin d’un compte pour vous connecter. Demandez-en un à l’administrateur de cette application.',
  },
}
