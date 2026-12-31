/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resolution status of every variable declared in `app.env[]`.
 *
 * Backs `GET /api/admin/env` and the `/_admin/env` viewer — the second surface
 * authorised by ADR-022 amendment A1. Answers the operator's mid-incident
 * question ("is `STRIPE_KEY` actually set on this box, or is it silently
 * falling back to a default?") without ever carrying the value that would
 * answer it by inspection.
 *
 * ─── SCOPE: DECLARED VARIABLES, NOT `process.env` ───────────────────────────
 *
 * This enumerates what the app DECLARES it uses. A `process.env` dump would
 * carry the database URL, the auth secret, the storage credentials and the
 * hosting platform's own injected variables — an inventory both larger than the
 * app and none of the console's business.
 *
 * ─── WHY THE STATUS IS NOT DERIVED FROM `buildEnvLookup` ────────────────────
 *
 * `buildEnvLookup` is LOSSY for is-set: it collapses "unset" and "set to the
 * empty string" to the same `''`. Deriving the status from it reports a blanked
 * variable as SET — the single most misleading answer this page could give an
 * operator mid-incident. The rungs below are therefore computed from
 * `processEnv[key]` directly, mirroring `buildEnvLookup`'s documented ORDER
 * (OS env when non-empty, then the declared default, then nothing) without
 * inheriting its collapse.
 *
 * ─── NO RESOLVED VALUE, BY CONSTRUCTION ─────────────────────────────────────
 *
 * Nothing here reads a RESOLVED value into the output. `masked` is the fixed
 * `ENV_VALUE_MASK` constant — fixed-width so it cannot become a length oracle.
 *
 * The declared `default` is the one literal that can be released, and only
 * because its author said so. `EnvVarSchema` carries a `secret` marker whose
 * polarity does the safety work: it defaults to TRUE, so a config that predates
 * it — or one whose author simply did not think about it — keeps every default
 * withheld. `default: '3000'` on a port and `default: 'sk_live_…'` on an API key
 * are the same field and only the author can tell them apart, so an unmarked
 * default is treated as a credential.
 *
 * `hasDefault` stays unconditional and independent of that gate. It answers "is
 * there a fallback at all?" for every variable, including the withheld
 * majority, and pairs with `source: 'default'` to say whether that fallback is
 * currently in force. Because it is always present, a missing `defaultValue` is
 * never ambiguous: it means withheld, never absent.
 *
 * Keys and descriptions are config-declared IDENTIFIERS authored by the
 * operator and are emitted verbatim — running a substring scrub over them would
 * rewrite `PROD_API_BASE` to `***_API_BASE` on any instance with `TIER=PROD`,
 * making the page unreadable in exactly the incident where it must be read.
 *
 * @see docs/architecture/decisions/022-admin-dashboard-operational-data-console.md (A1)
 * @see src/application/use-cases/automations/resolve-env-vars.ts — `buildEnvLookup`
 */

import { countNoun } from '@/application/use-cases/admin/count-nouns'
import { isEnvVarRequired } from '@/application/use-cases/config/validate-required-env-vars'
import { ENV_VALUE_MASK } from '@/domain/models/api/admin/env'
import { envReferencePlaceSteps } from '@/domain/models/app/env-reference-validation'
import { describeReferencePlace } from '@/domain/models/app/env-reference-words-service'
import { parseSecretStore } from '@/domain/models/process-env/secret-store'
import type { ConsoleLanguage } from '@/application/use-cases/admin/operator-language'
import type { EnvDefaultState, EnvValueSource, EnvVarStatus } from '@/domain/models/api/admin/env'
import type { App } from '@/domain/models/app'
import type { EnvVar } from '@/domain/models/app/env'
import type { EnvReferencePlaceSteps } from '@/domain/models/app/env-reference-validation'

/** Whether the instance names a secret store (a malformed one refuses the boot). */
const hasSecretStore = (processEnv: Readonly<Record<string, string | undefined>>): boolean => {
  try {
    return parseSecretStore(processEnv) !== undefined
  } catch {
    return false
  }
}

/**
 * Which rung supplied this variable, computed from the OS environment directly.
 *
 * An OS value must be non-empty to win — `BLANK_ON_PURPOSE=''` is a variable the
 * deployment explicitly blanked, and reporting it as configured would be a lie.
 * A declared default must likewise be non-empty: `default: ''` resolves to the
 * same nothing as no default at all.
 */
function resolveSource(
  envVar: EnvVar,
  processEnv: Readonly<Record<string, string | undefined>>
): EnvValueSource {
  // Read from the store inside each run: not missing, whatever the environment says.
  if (envVar.fromStore !== undefined && hasSecretStore(processEnv)) return 'store'
  const fromOs = processEnv[envVar.key]
  if (fromOs !== undefined && fromOs !== '') return 'environment'
  if (envVar.default !== undefined && envVar.default !== '') return 'default'
  return 'unset'
}

/**
 * Whether this variable's declared default may be echoed back to the operator.
 *
 * Gated on an EXPLICIT `secret: false` rather than on falsiness: `undefined`
 * must behave exactly as `true`, so that an app whose author never set the
 * marker discloses nothing. A `!envVar.secret` test would invert precisely that
 * case.
 */
function disclosesDefault(envVar: EnvVar): boolean {
  return envVar.secret === false && declaresDefault(envVar)
}

/**
 * Whether the variable has a default worth the name. `default: ''` resolves to
 * the same nothing as no default at all (see {@link resolveSource}), so it is
 * reported as none: "has a default" beside "Not set" was three words for one
 * missing value.
 */
function declaresDefault(envVar: EnvVar): boolean {
  return envVar.default !== undefined && envVar.default !== ''
}

/**
 * The declared default's state, collapsing `hasDefault` x disclosure into the
 * one three-way fact a declarative reader can gate on.
 *
 * Derived from the same two predicates the neighbouring fields use, so the
 * three can never disagree: `disclosed` is emitted if and only if
 * `defaultValue` is, and `none` if and only if `hasDefault` is false.
 */
function defaultStateOf(envVar: EnvVar): EnvDefaultState {
  if (!declaresDefault(envVar)) return 'none'
  return disclosesDefault(envVar) ? 'disclosed' : 'withheld'
}

/**
 * One variable's places in words. `kind` stays the engine's stable singular
 * kind (`webhook`, `sso`) a client filters on; `noun` is what the Used by
 * count prints for it in `language`, inflected for how many of THESE places
 * share the kind: « webhooks » when two webhooks use the value, « connection »
 * for one.
 */
function placesInWords(
  places: readonly EnvReferencePlaceSteps[],
  language: ConsoleLanguage
): NonNullable<EnvVarStatus['usedByPlaces']> {
  const described = places.map((place) => describeReferencePlace(place.steps))
  const sharing = (kind: string) => described.filter((place) => place.kind === kind).length
  return described.map((place) => ({
    kind: place.kind,
    noun: countNoun(place.kind, sharing(place.kind), language),
    words: place.words,
  }))
}

/** Project one declared variable to its status row. */
function statusOf(
  envVar: EnvVar,
  processEnv: Readonly<Record<string, string | undefined>>,
  places: readonly EnvReferencePlaceSteps[],
  language: ConsoleLanguage
): Readonly<EnvVarStatus> {
  const source = resolveSource(envVar, processEnv)
  const isSet = source !== 'unset'
  return {
    key: envVar.key,
    // Verbatim: an operator-authored description is an identifier, not a value.
    ...(envVar.description === undefined ? {} : { description: envVar.description }),
    // Resolved to its documented default of true by `isEnvVarRequired` — the
    // same reading the boot check uses — so consumers never branch on undefined.
    required: isEnvVarRequired(envVar),
    // Presence, unconditionally — the diagnostic that must keep working for the
    // withheld majority.
    hasDefault: declaresDefault(envVar),
    // The same two predicates as one gate-able fact, for a reader that cannot
    // compute `hasDefault && defaultValue === undefined` for itself.
    defaultState: defaultStateOf(envVar),
    // The literal, only where the author took responsibility for it. Absent —
    // not empty-string — otherwise, so "withheld" never becomes
    // indistinguishable from "declared with a blank default".
    ...(disclosesDefault(envVar) ? { defaultValue: envVar.default } : {}),
    isSet,
    source,
    // Where the store holds it, never a value.
    ...(source === 'store' && envVar.fromStore !== undefined
      ? { storeReference: envVar.fromStore }
      : {}),
    masked: isSet ? ENV_VALUE_MASK : null,
    // Places only, worded as `sovrium validate` words a reference; never the value.
    usedBy: places.map((place) => place.location),
    // The same places, one per entry and in the same order, in an operator's words.
    usedByPlaces: placesInWords(places, language),
  }
}

/**
 * Build the status row for every variable declared in `app.env[]`, in
 * DECLARATION order — the operator's grouping in `app.ts` is itself information
 * and an alphabetical re-sort would destroy it for no gain.
 *
 * An app declaring no `env` block yields `[]`, never `null`: "this app declares
 * no variables" is an answer, and a different one from "this endpoint could not
 * tell you". The places' nouns are phrased in `language`, the caller's console
 * language.
 *
 * @public
 */
export function buildEnvVarStatuses(
  app: App,
  processEnv: Readonly<Record<string, string | undefined>>,
  language: ConsoleLanguage = 'en'
): ReadonlyArray<Readonly<EnvVarStatus>> {
  const places = envReferencePlaceSteps(app)
  return (app.env ?? []).map((envVar) =>
    statusOf(envVar, processEnv, places.get(envVar.key) ?? [], language)
  )
}
