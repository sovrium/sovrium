/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The console's French catalogue, at exact key parity with `chrome.ts`,
// `console.ts`, `data.ts` and `developers.ts`, in that order.
//
// ─── ONE FILE PER ENGLISH FILE ─────────────────────────────────────────────
//
// The English table is split by area. The French one is split along the SAME
// seam, one twin per English file (`fr-chrome.ts` beside `chrome.ts`, and so on),
// each in the English file's key order, so a missing key is visible by reading
// two files side by side, and this file merges the files in the order the English
// table is merged. `parity.test.ts` holds the two key sets equal.
//
// ─── IT IS WIRED, AND THE SERVER COMPOSES IT ────────────────────────────────
//
// The operator console ships French. The choice
// is a row on `/profile` — a `select` posting `{ language }` to
// `POST /api/auth/update-user` — not a switcher in the sidebar.
//
// The signed-in operator's saved language outranks the `sovrium_language` cookie,
// and the console is composed in it server-side: `<html lang>`, the breadcrumb,
// the sidebar's captions and the landmark names all follow. That path is the
// MOUNTED console's; in the standalone preview (`bun run app:admin`, `admin:
// false`) the console is the root app and the page is `/profile`.
//
// Two consequences worth keeping:
//
//   1. ASSERT THROUGH THE SERVED BYTES, NEVER THE HYDRATED DOM. Every keyed
//      text node still ships `data-translations` carrying EVERY locale, so
//      `html.includes('Bienvenue')` is true of an English render too. Read the
//      first element of a tag out of a `page.request.get(...)` response.
//   2. IT COSTS A FEW PERCENT ON EVERY PAGE: one repeat of each string per
//      declared language.
//
// On an ENGLISH server render `<html lang>` is byte-identical with and without
// the table, and `hreflang` links are NOT emitted.
//
// `bun run app:admin` still serves the console standalone, where the ordinary
// `/{lang}/` routing applies and `http://localhost:5005/fr/` renders the whole
// console in French. It remains the cheapest way to review a translation
// without signing in.
//
// The cheap moment to translate a string is while the page it belongs to is being
// written: translating a finished console means reading every page again.
//
// ─── VOICE ─────────────────────────────────────────────────────────────────
//
// `tu`, the house rule for every Sovrium surface that speaks French.
//
// The English carries a deliberate split of person that the French keeps: the
// ACCOUNT cluster speaks in the first person, because those pages are about the
// reader's own record ("Mon profil", "Mes données", "Mon identité"), while
// guidance speaks in the second ("ton app", "tes tables"). Collapsing the two
// would make "Export or erase my data" read as an instruction from the console
// rather than as the reader's own action.
//
// ADR-024 D4 holds verbatim: state, do not sell; say what happened,
// not how you feel about it; name the next action, and only when there is one.
// No exclamation mark anywhere.
//
// ─── TYPOGRAPHY: THE NO-BREAK SPACES ARE DELIBERATE ────────────────────────
//
// French sets a space before `:` `;` `?` `!` and inside `« »`. Those are U+00A0
// (no-break space), so the punctuation cannot wrap to the next line. They are
// invisible in a diff and easy to mistake for a stray character — they are not.
// Do not "clean" them, and do not replace them with an ordinary space: a French
// operator reads `Erreur: …` as machine translation.

import frChrome from './fr-chrome'
import frCommon from './fr-common'
import frConsole from './fr-console'
import frData from './fr-data'
import frDesignSystem from './fr-design-system'
import frDevelopers from './fr-developers'
import frEngineVoice from './fr-engine-voice'
import frOrganizations from './fr-organizations'
import frSignatures from './fr-signatures'
import frSurfaces from './fr-surfaces'

export default {
  ...frChrome,
  ...frConsole,
  ...frData,
  ...frOrganizations,
  ...frSignatures,
  ...frDevelopers,
  ...frCommon,
  ...frSurfaces,
  ...frDesignSystem,
  ...frEngineVoice,
} as const
