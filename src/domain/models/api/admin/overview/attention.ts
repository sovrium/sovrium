/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/attention` — the Welcome page's "what needs
 * me?" read.
 *
 * This is the companion of `GET /api/admin/overview`, not a replacement. The
 * overview answers *"how big is this instance?"* with one headline scalar per
 * domain; attention answers *"what is wrong with it right now?"* with the six
 * pulse cells the console's landing page renders above its tile grid, plus the
 * per-tile SUB-LINE figures the same page renders under each headline number.
 * Both back the one surface (`src/admin/config/pages/home.ts`), which is why
 * this schema lives beside `overview.ts` rather than in a family of its own.
 *
 * WHY THE BODY IS FLAT
 * --------------------
 * The consumer is a DECLARATIVE page, not a React component. Its cells and
 * sub-lines are authored as `$record.<key>` bindings, and a `$record.` path is
 * a FLAT key — it cannot reach into a nested object. A nested
 * `{ failedRuns: { count, detail } }` would decode perfectly and then bind to
 * nothing, silently rendering an empty strip. So every value here is a scalar
 * or a string at the top level, and the grouping that would have been nesting
 * is carried by the NAME (`failedRuns` / `failedRunsDetail`).
 *
 * That flatness is also the S4 response gate doing its job: a body that cannot
 * express a nested object cannot accidentally carry a raw DB row.
 *
 * THE ANCHOR: `since` IS THE PROCESS BOOT
 * ---------------------------------------
 * The strip is headed "Since this instance started", and `since` is exactly
 * `GET /api/admin/config/version`'s `startedAt` — the module-import timestamp
 * frozen for the process lifetime (`PROCESS_STARTED_AT` in
 * `presentation/api/admin/overview-routes.ts`). It is deliberately NOT a
 * "since you last looked" figure: no per-operator last-visit state exists
 * anywhere in the admin surface, and inventing one would mean a write on a
 * read-only console (ADR-022). Anchoring on the boot instead gives every
 * operator the same number, needs no storage, and is self-explaining — a
 * restart is a thing an operator does on purpose and can therefore reason
 * about.
 *
 * TWO CLASSES OF CELL, AND THE HEADER IS HONEST ABOUT ONLY ONE
 * ------------------------------------------------------------
 * The six cells do not all mean the same kind of thing, and implementing them
 * as though they did is the likeliest way to get this wrong:
 *
 *  - **Since-boot EVENT counts** — `failedRuns`, `recentSubmissions`. These
 *    count rows created after `since`. A restart RESETS them to `0`.
 *  - **Current-STATE counts** — `variablesUnset`, `tokensExpired`,
 *    `invitationsPending`, `automationsPaused`. These count what is true right
 *    now. A restart does NOT reset them; an automation paused last week is
 *    still paused, and must still be reported.
 *
 * Both are truthfully "since this instance started" — a state that holds now
 * has held for the whole process lifetime — but only the first pair is
 * *windowed* by `since`. Do not add a `created_at > since` predicate to the
 * four state cells: it would hide exactly the long-standing problems the strip
 * exists to surface.
 *
 * DETAIL STRINGS NAME SUBJECTS, NEVER VALUES (S4)
 * -----------------------------------------------
 * Each cell carries a short human-readable `…Detail` rendered under its number
 * — "deal-won-invoice ×2 · quote-to-pdf ×2". A detail names the SUBJECTS that
 * make up the count (an automation name, a variable NAME, a connection name)
 * and never their contents. `variablesUnsetDetail` in particular carries the
 * variable's NAME and must never carry its value — the cell counts variables
 * that are unset, so there is no value to leak, but a later "expiring secret"
 * cell reusing this shape would have one.
 *
 * ZERO AND ITS DETAIL
 * -------------------
 * A cell reporting `0` carries an EMPTY detail: there are no subjects to name,
 * and the page renders the number with no sub-line. A cell reporting a
 * non-zero count names at least one subject. This is a contract rather than a
 * convention because the page has no other way to decide whether to reserve
 * the sub-line's row.
 *
 * A DEGRADED SOURCE IS NOT A ZERO — SEE {@link attentionDegradedField}
 * --------------------------------------------------------------------
 * The rule is `overview.ts`'s (see the `degraded` marker section of the source
 * story): a `0` emitted because a source could not be read is indistinguishable
 * from a `0` emitted because there is genuinely nothing wrong, and the operator
 * reads calm where the truth is an outage. It holds here too, adapted to a flat
 * body: an unreadable source contributes its zero AND names itself in
 * `degraded`.
 *
 * WHAT EACH FIGURE IS SOURCED FROM (all reductions the config layer cannot do)
 * ---------------------------------------------------------------------------
 * Only `failedRuns` has a scalar available today (automations-overview
 * `totals.failures_24h`, and even that is a fixed-24h window rather than a
 * since-boot one). Every other figure is a LIST REDUCTION over an existing
 * admin read — which is the whole reason this endpoint exists rather than the
 * page binding nine `kpi` islands:
 *
 *  - `failedRuns`          ← automation runs with a failed result, since `since`
 *  - `variablesUnset`      ← `/api/admin/env` variables where `required ∧ !isSet`
 *  - `tokensExpired`       ← `/api/admin/connections` rows an operator must (re)connect: listed
 *                            status `expired`, `not-connected` or `reconnect-needed` (never
 *                            `expiring-soon`, which the runtime refreshes on its own)
 *  - `invitationsPending`  ← `/api/admin/invitations` items whose status is `pending`
 *  - `recentSubmissions`   ← form submissions created since `since`
 *  - `automationsPaused`   ← automations whose state is `paused`
 *  - `findingsCount`       ← the organisation read's findings (the same derivation, not a second one)
 *  - `securityAlerts` / `updateAvailable` / `releaseStatus` ← the last release check, held in
 *                            memory by the server: this read never makes one
 *  - `attentionItems`      ← how many of the eight attention figures are above zero
 *  - `tableFields`         ← sum of declared field counts across `app.tables[]`
 *  - `automationsDisabled` ← automations whose state is `disabled`
 *  - `agentsSystem`        ← whether the built-in System Agent can run (`0` or `1`)
 *  - `bucketsSystem`       ← whether the built-in system bucket exists (`0` or `1`)
 *  - `bucketsS3` / `bucketsLocal` ← declared buckets grouped by resolved provider
 *  - `linksConfig` / `linksDb`    ← links grouped by source (config-declared vs stored)
 *  - `usersBanned`         ← users whose `banned` flag is set
 *  - `teams`               ← configured teams
 *  - `<family>Noun`        ← the word after each tile count, inflected for it in the reader's language
 *
 * @see src/domain/models/api/admin/overview/overview.ts (the sibling headline roll-up)
 * @see src/domain/models/api/admin/config/version.ts (`startedAt` — the `since` anchor)
 * @see docs/user-stories/as-business-admin/admin/dashboard/overview.md
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import {
  instanceFactsResponseSchema,
  releaseStatusLevelSchema,
} from '@/domain/models/api/admin/instance/instance'

/**
 * A non-negative count, described at its call site.
 *
 * The description is a PARAMETER rather than a shared string because each of
 * these becomes an OpenAPI field description, and one generic sentence across
 * sixteen fields would document none of them. `annotate` runs BEFORE `check`
 * deliberately: a trailing `annotate` after a `check` lands on the check node,
 * not on the schema, and the description silently vanishes from the published
 * document.
 */
const attentionCount = (description: string) =>
  Schema.Int.annotate({ description }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)))

/**
 * A cell's human-readable sub-line — a `·`-joined list of the subjects behind
 * the number, or the empty string when the count is `0`.
 *
 * Deliberately a rendered STRING rather than an array of structured subjects.
 * The consumer is a `$record.` binding on a declarative page: it can print a
 * string and cannot format a list, so shipping an array would push the join —
 * separator, truncation, ordering — into a config layer that has no way to
 * express it. Formatting server-side also bounds the body: a thousand failed
 * runs still produce one short line.
 */
const attentionDetail = (description: string) => Schema.String.annotate({ description })

/**
 * The noun a tile prints after one of its counts, in the caller's console
 * language and already inflected for that count by the language's own plural
 * rule. A string the page binds as it binds a figure, because a declarative
 * page can print a word and cannot choose one. Optional, like the health keys:
 * the read always sends it, and a client decoding an older body keeps working.
 */
const attentionNoun = (count: string, examples: string) =>
  optionalField(
    Schema.String.annotate({
      description: `The noun printed after ${count}, in the caller's console language and inflected for that exact figure by the language's plural rule, e.g. ${examples}. Optional, so a reader written before it keeps decoding.`,
    })
  )

/**
 * Names the sources that could not be read, so their zeros are a FALLBACK
 * rather than a measurement.
 *
 * PRESENT MEANS DEGRADED; there is no `degraded: ''` for a healthy read. One
 * spelling per state, so a client cannot read the empty string as "unknown" or
 * treat the key's absence as a third case. Absent is the healthy case, which
 * also makes the field additive: every decoder written before it existed keeps
 * working.
 *
 * It is a `·`-joined list of SOURCE names (`connections · invitations`) rather
 * than a boolean, because the flat body has nowhere to put a per-cell marker —
 * the overview's one-marker-per-block granularity is unavailable here. Naming
 * the sources recovers what that granularity bought: the operator can tell
 * which zeros to distrust.
 *
 * A degraded cell still emits `0` with an EMPTY detail, exactly like a
 * genuinely empty one. That is deliberate: the zero/empty-detail contract
 * stays single-meaning, and `degraded` is the ONE channel that says a figure
 * was not measured.
 */
const attentionDegradedField = optionalField(
  Schema.String.annotate({
    description:
      'Present only when at least one source could not be read: a "·"-joined list of those source names (e.g. "connections · invitations"), whose figures are therefore the zero fallback rather than a measurement. Absent when every source was read. Never the empty string.',
  }).pipe(Schema.check(Schema.isMinLength(1)))
)

/**
 * The verdict on one part of the instance: `healthy` when its probe answered,
 * `degraded` when it did not.
 *
 * TWO WORDS, NO THIRD. A probe that could not be run is a probe that failed,
 * so "unknown" collapses into `degraded` rather than reading as calm; and a
 * part the instance does not have (no AI provider configured) carries NO
 * verdict at all — its key is absent — because "not configured" is a fact the
 * Instance card states in words, not a health state.
 *
 * @public
 */
export const instanceComponentHealthSchema = Schema.Literals(['healthy', 'degraded']).annotate({
  identifier: 'InstanceComponentHealth',
  description:
    'The verdict of one bounded probe: `healthy` when it answered in time, `degraded` when it failed, timed out, or could not be run.',
})

/** @public */
export type InstanceComponentHealth = typeof instanceComponentHealthSchema.Type

/**
 * Response shape of `GET /api/admin/attention`.
 *
 * One flat envelope: the `since` anchor, six pulse cells as a
 * count + rendered-detail pair each, the findings and release items, ten tile
 * sub-line counts, and the per-request `generatedAt`. Every value is a scalar or a short string, so the
 * body can never carry a raw DB row or a secret (S4).
 *
 * Invariants (asserted by the E2E specs):
 *  - `since` === `GET /api/admin/config/version`.`startedAt`, byte-identical,
 *    and stable across every call within one process lifetime
 *  - `generatedAt` >= `since`, and advances between two reads
 *  - for each of the six cells: count `0` ⟺ detail `''`
 *  - `automationsPaused` is BOTH the sixth pulse cell's count and the
 *    Automations tile's "paused" sub-line figure — one key, one reduction, so
 *    the strip and the tile can never disagree
 *  - `findingsCount` === `GET /api/admin/organisation/graph`.`findingsCount`
 *    wherever the console serves the Organisation page, and `0` elsewhere;
 *    count `0` ⟺ `findingsDetail` `''`
 *  - `attentionItems` is the number of non-zero figures among `failedRuns`,
 *    `variablesUnset`, `tokensExpired`, `invitationsPending`,
 *    `recentSubmissions`, `findingsCount`, `securityAlerts` and
 *    `updateAvailable` — so it lies in `0..7` (the last two are never both
 *    above zero), and `0` is the one state the page draws as "All clear"
 *  - the five release keys (`securityAlerts`, `updateAvailable`, their two
 *    details and `releaseStatus`) are present TOGETHER or absent together;
 *    absent means no release check has answered here, or that an API key
 *    naming one organisation asks
 *  - `securityAlerts` > 0 ⟺ `releaseStatus` is `security-update`, and
 *    `updateAvailable` is `1` ⟺ it is `update-available`; for both,
 *    count `0` ⟺ detail `''`
 *  - `releaseStatus: 'unknown'` leaves both counts at `0` and is NOT named in
 *    `degraded`: an instance with no road to the internet is not degraded
 *  - a check that fails after a security alert or an update was found lowers
 *    neither: the counts and `releaseStatus` stay, and the detail above zero
 *    says the last check failed. No sixth key says it, the sentence does
 *  - `agentsSystem` is `0` or `1` (every app carries exactly one System Agent)
 *  - `bucketsSystem` is `0` or `1`, and `bucketsSystem + bucketsS3 + bucketsLocal`
 *    equals the buckets `/api/admin/buckets` lists
 *  - a `degraded` naming a source means that source's figures are fallbacks
 *  - `uptimeMs` equals `generatedAt − bootedAt` to within a second
 *  - `aiProviderHealth` is present ⟺ `aiProvider` is non-null
 *  - `health` is `degraded` ⟺ one of the three component verdicts is
 *    `degraded` (an absent `aiProviderHealth` counts as no verdict)
 *
 * Exposed under the OpenAPI name `AdminAttentionResponse`.
 */
export const adminAttentionResponseSchema = Schema.Struct({
  // ---- The anchor ------------------------------------------------------
  since: looseIsoDateTime({
    description:
      'ISO 8601 UTC timestamp this report is anchored on: the process boot, byte-identical to `GET /api/admin/config/version`.`startedAt` and identical across every call within one process lifetime. The two event cells (`failedRuns`, `recentSubmissions`) count only what happened after it; the four state cells report what is true now.',
  }),

  // ---- Pulse cell 1: failed runs (EVENT, windowed by `since`) -----------
  failedRuns: attentionCount(
    'Automation runs that ended in failure since `since`. `0` when no run has failed since boot.'
  ),
  failedRunsDetail: attentionDetail(
    'The failing automations with their counts, each named as the Runs page names it — its declared `label`, else its name made readable — e.g. "Deal won invoice ×2 · Quote to PDF ×2". Empty when `failedRuns` is 0.'
  ),

  // ---- Pulse cell 2: unset required variables (STATE) ------------------
  variablesUnset: attentionCount(
    'Environment variables the app declares as required that currently have no value (`required ∧ !isSet`). `0` when every required variable is set.'
  ),
  variablesUnsetDetail: attentionDetail(
    'The variable NAMES, e.g. "WORKSHOP_TZ" — never their values (S4). Empty when `variablesUnset` is 0.'
  ),

  // ---- Pulse cell 3: connections waiting on an operator (STATE) --------
  tokensExpired: attentionCount(
    'Connections an operator must connect or reconnect: those the connections list reports as `expired`, `not-connected` (an OAuth2 connection nobody has authorized yet) or `reconnect-needed` (a token nothing can renew). `expiring-soon` is not counted, since the runtime refreshes it on its own. `0` when every connection can reach its provider.'
  ),
  tokensExpiredDetail: attentionDetail(
    'Each counted connection as its name and provider, e.g. "google-drive · google" — never the token itself (S4). Empty when `tokensExpired` is 0.'
  ),

  // ---- Pulse cell 4: pending invitations (STATE) -----------------------
  invitationsPending: attentionCount(
    'Invitations still awaiting acceptance. `0` when none is outstanding, and when the app declares no organization.'
  ),
  invitationsPendingDetail: attentionDetail(
    'How long the oldest has waited, e.g. "oldest 4 days". Empty when `invitationsPending` is 0.'
  ),

  // ---- Pulse cell 5: recent submissions (EVENT, windowed by `since`) ---
  recentSubmissions: attentionCount(
    'Form submissions received since `since`. `0` when none has arrived since boot — NOT the lifetime figure, which is `GET /api/admin/overview`.`submissions.total`.'
  ),
  recentSubmissionsDetail: attentionDetail(
    'The receiving forms with their counts, each named as the Submissions page names it — its `title`, else its name made readable — e.g. "Quote request ×11 · Contact us ×1". Empty when `recentSubmissions` is 0.'
  ),

  // ---- Pulse cell 6 AND the Automations tile sub-line (STATE) ----------
  automationsPaused: attentionCount(
    'Automations whose state is `paused`. Serves BOTH the sixth pulse cell and the Automations tile sub-line — one key so the two can never disagree. `0` when none is paused.'
  ),
  automationsPausedDetail: attentionDetail(
    'The paused automations and since when, each named as the Runs page names it — its declared `label`, else its name made readable — e.g. "Lead enrich · since 9 Sep 16:20". Empty when `automationsPaused` is 0.'
  ),

  // ---- Attention item: structural findings (STATE) ---------------------
  findingsCount: attentionCount(
    'Structural findings the organisation read reports right now — equal to `GET /api/admin/organisation/graph`.`findingsCount`. `0` when it reports none, and on an app declaring no `auth` or nothing that stores data, where the console serves no Organisation page to lead to.'
  ),
  findingsDetail: attentionDetail(
    'The findings counted by severity, gravest first, naming only the severities present, e.g. "1 critical · 2 warnings". Empty when `findingsCount` is 0.'
  ),

  // ---- Attention items: the engine's own releases (STATE) ---------------
  //      From the last release check. Mutually exclusive: a security alert
  //      takes the place of the ordinary update. Optional, and absent together
  //      until a check has answered (or for good, when checks are off, and
  //      for an API key naming one organisation).
  securityAlerts: optionalField(
    attentionCount(
      'Published security advisories covering the running engine version. Above `0` exactly when `releaseStatus` is `security-update`. Absent when no release check has answered, and for an API key naming one organisation.'
    )
  ),
  securityAlertsDetail: optionalField(
    attentionDetail(
      'The advisories by identifier, severity and fixed-in version, gravest first and three at most, then the command that upgrades this install when upgrading helps, in the caller\'s console language, e.g. "Sovrium v0.50.0 is affected: GHSA-aaaa-bbbb-cccc (high), fixed in v0.51.0. Upgrade now: sovrium update". When the last check failed, a sentence before the command says so and that this comes from an earlier one. Empty when `securityAlerts` is 0.'
    )
  ),
  updateAvailable: optionalField(
    attentionCount(
      'Whether a newer engine release exists that no security alert already points to: `0` or `1`, and `1` exactly when `releaseStatus` is `update-available`. Absent when no release check has answered, and for an API key naming one organisation.'
    ).pipe(Schema.check(Schema.isLessThanOrEqualTo(1)))
  ),
  updateAvailableDetail: optionalField(
    attentionDetail(
      'The newest and the running engine versions, then the command that upgrades this install, in the caller\'s console language, e.g. "Sovrium v0.51.0 is out, you run v0.50.0. To upgrade: sovrium update". Says before the command when the security advisories could not be read, or when the last check failed and this comes from an earlier one. Empty when `updateAvailable` is 0.'
    )
  ),
  releaseStatus: optionalField(releaseStatusLevelSchema),

  // ---- The attention list's own size -----------------------------------
  attentionItems: attentionCount(
    'How many attention items are not at zero: one each for `failedRuns`, `variablesUnset`, `tokensExpired`, `invitationsPending`, `recentSubmissions`, `findingsCount`, `securityAlerts` and `updateAvailable` whose count is above 0 — a count of ITEMS, not the sum of their figures. `automationsPaused` is not an item: a paused automation is a choice an operator made, and it stays a figure of the Automations tile. `0` means nothing needs attention.'
  ),

  // ---- Tile sub-lines (STATE; no detail strings — the tiles render the
  //      figures inline, e.g. "1 local · 2 on S3") ------------------------
  tableFields: attentionCount(
    'Declared fields summed across every configured table — the Tables tile sub-line. `0` when no table is configured.'
  ),
  automationsDisabled: attentionCount(
    'Automations whose state is `disabled` — the second half of the Automations tile sub-line. Disjoint from `automationsPaused`: an automation is disabled OR paused, never both.'
  ),
  agentsSystem: attentionCount(
    'Whether the built-in System Agent can run here — the Agents tile sub-line. `0` or `1`: `1` wherever an AI provider is configured.'
  ),
  bucketsSystem: attentionCount(
    'Whether the built-in system bucket exists here — the first figure of the Buckets tile sub-line. `1` when a storage provider resolves, else `0`. Declared buckets are counted by `bucketsS3` / `bucketsLocal`, so the three sum to the buckets the console lists.'
  ),
  bucketsS3: attentionCount(
    'Declared buckets resolving to the S3 provider — the first half of the Buckets tile sub-line.'
  ),
  bucketsLocal: attentionCount(
    'Declared buckets resolving to the local-filesystem provider — the second half of the Buckets tile sub-line.'
  ),
  linksConfig: attentionCount(
    'Links declared in the app config — the first half of the Links tile sub-line.'
  ),
  linksDb: attentionCount(
    'Links stored in the database — the second half of the Links tile sub-line. `linksConfig + linksDb` equals `GET /api/admin/links`.`total`.'
  ),
  usersBanned: attentionCount(
    'Users whose `banned` flag is set — the Users tile sub-line. Never exceeds `GET /api/admin/overview`.`users.total`.'
  ),
  teams: attentionCount(
    'Configured teams — the Roles / teams tile sub-line. `0` when the app declares no organization.'
  ),

  // ---- Tile nouns: the word after each count, in the reader's language ---
  tablesNoun: attentionNoun(
    'the Tables tile count (the declared tables)',
    '"table", "tables"; "table", "tables" in French'
  ),
  fieldsNoun: attentionNoun('`tableFields`', '"field", "fields"; "champ", "champs" in French'),
  automationsNoun: attentionNoun(
    'the Automations tile count (the declared automations)',
    '"automation", "automations"; "automatisation", "automatisations" in French'
  ),
  formsNoun: attentionNoun(
    'the Forms tile count (the declared forms)',
    '"form", "forms"; "formulaire", "formulaires" in French'
  ),
  agentsNoun: attentionNoun('the Agents tile count (the declared agents)', '"agent", "agents"'),
  bucketsNoun: attentionNoun(
    'the Buckets tile count (the declared buckets)',
    '"bucket", "buckets"'
  ),
  pagesNoun: attentionNoun(
    'the Pages tile count (the declared pages)',
    '"pages" for 0 in English, "page" for 0 in French'
  ),
  linksNoun: attentionNoun(
    'the Links tile count (`linksConfig + linksDb`)',
    '"link", "links"; "lien", "liens" in French'
  ),
  rolesNoun: attentionNoun(
    'the Roles tile count (`GET /api/admin/roles`.`total`)',
    '"role", "roles"; "rôle", "rôles" in French'
  ),
  teamsNoun: attentionNoun('`teams`', '"team", "teams"; "équipe", "équipes" in French'),
  bannedNoun: attentionNoun('`usersBanned`', '"banned"; "banni", "bannis" in French'),

  // ---- Instance health: the facts `GET /api/admin/instance` names, under
  //      its names and with its values, so the overview's one record can
  //      draw them beside its tiles. Words only — never an address or a key.
  version: instanceFactsResponseSchema.fields.version,
  bootedAt: instanceFactsResponseSchema.fields.bootedAt,
  database: instanceFactsResponseSchema.fields.database,
  storage: instanceFactsResponseSchema.fields.storage,
  aiProvider: instanceFactsResponseSchema.fields.aiProvider,

  // ---- Instance health: how long it has been up, and one bounded probe per
  //      part the Instance card names. Each probe is cheap, never waits past
  //      its timeout, and the AI one is CACHED, so reading the overview never
  //      stalls on, or hammers, a provider. All optional so the read stays
  //      decodable by every client written before them.
  uptimeMs: optionalField(
    attentionCount(
      'Milliseconds this instance has been up when the report was computed: `generatedAt` minus `bootedAt`. Resets to near 0 on a restart. Rendered by the console as a duration ("Up for 3 h 12 min").'
    )
  ),
  health: optionalField(
    instanceComponentHealthSchema.annotate({
      description:
        'The instance as a whole: `degraded` when ANY of `databaseHealth`, `storageHealth` or `aiProviderHealth` is `degraded`, else `healthy`. A part the instance does not have (no AI provider) does not count against it.',
    })
  ),
  databaseHealth: optionalField(
    instanceComponentHealthSchema.annotate({
      description:
        'Whether the database answered a trivial query (`SELECT 1`) within a short timeout (2 s) on this read. Probed on every read: it is the cheapest call the instance makes.',
    })
  ),
  storageHealth: optionalField(
    instanceComponentHealthSchema.annotate({
      description:
        'Whether the file storage provider resolved and answered its cheapest read within a short timeout (2 s): the data directory is readable for `local`, the storage table is queryable for `bytea`, the bucket answers a metadata request for `s3`. The `s3` verdict is cached for 60 s, like the AI one.',
    })
  ),
  aiProviderHealth: optionalField(
    instanceComponentHealthSchema.annotate({
      description:
        'Whether the AI provider `aiProvider` names answered a reachability request within a short timeout (2 s): any HTTP answer below 500 from its endpoint is `healthy`, a refused connection, a timeout or a 5xx is `degraded`. The provider is the one the provider precedence resolves; the request lists models and never asks for a completion, so it spends no tokens. CACHED for 60 s per provider and endpoint, so an overview read waits on it at most once a minute. ABSENT exactly when `aiProvider` is null: an instance with no AI provider has nothing to judge.',
    })
  ),

  // ---- Freshness + honesty --------------------------------------------
  generatedAt: looseIsoDateTime({
    description:
      'ISO 8601 UTC timestamp of when this report was computed. Per-request (unlike `since`, which timestamps the process), so it advances between two reads and is always >= `since`.',
  }),
  degraded: attentionDegradedField,
}).annotate({ identifier: 'AdminAttentionResponse' })

/** @public */
export type AdminAttentionResponse = typeof adminAttentionResponseSchema.Type
