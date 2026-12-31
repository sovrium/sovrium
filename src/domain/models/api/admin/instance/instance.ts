/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/instance` — the facts the console's two
 * Developers docs pages need in order to compose themselves.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/instance.md
 *
 * ─── WHY THIS PUBLISHES FACTS AND NOT SENTENCES ───────────────────
 *
 * The `/api` and `/mcp` pages print addresses and commands an operator pastes
 * into a shell. The tempting shape for an endpoint serving them is the finished
 * artifact — a `registerCurl` string, a joined list of example requests — and it
 * is refused. Three reasons, none of them taste:
 *
 *  - The prose is the CONSOLE's, and the console is not this endpoint's only
 *    reader. `/api/admin/*` is in the published OpenAPI document, so a rendered
 *    curl freezes a comment line, its backslash continuations and its quoting
 *    into a contract under Hyrum's law. What the page needs from that curl is
 *    two facts: the origin and the OAuth application type.
 *  - It forecloses translation. `$t:` substitution runs over `props`, so a
 *    server-rendered English comment inside a code block can never be
 *    translated, while the same line composed in config from `$record.origin`
 *    can.
 *  - It is not reusable, which is the test that matters. Another config app
 *    cannot consume this console's sentences; it can consume this instance's
 *    origin.
 *
 * The rule the whole payload is built to: **a field is refused when it embeds a
 * choice that belongs to the console — a word, a sentence, a label, an ordering
 * meant to be read. A field is admitted when it is a fact the console cannot
 * compute** (a count, a derived boolean, a resolved origin, an RFC-computed
 * enum). `defaultState` on the sibling env endpoint is the same call
 * made in the small; this is it made in the large.
 *
 * Consequently there is no `apiBaseUrl` and no `mcpEndpoint` here:
 * `${origin}/api` and `${origin}/mcp` are compositions the config performs with
 * one substitution, and publishing them would be the endpoint doing the page's
 * job.
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * A read-only reflection of the running configuration, so ADR-022 amendment A1
 * governs it exactly as it governs `/api/admin/config/schema` and
 * `/api/admin/env`: reading is observability, mutating is authoring. There is no
 * request schema because there is nothing a caller can send but a page size.
 *
 * The anti-enumeration 404 (rule S1) is wired upstream by `requireAdminTier()`,
 * which 404s both the missing-session and the wrong-role caller. Nothing here
 * carries a value, a credential, or a path on the host.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The `application_type` an OAuth client registering a redirect URI on THIS
 * instance's own origin must send (RFC 8252 §7.3, RFC 7591).
 *
 * A computed FACT about the instance, not a label: an `http` loopback redirect
 * URI is legal only for a `native` client, and every other origin — notably a
 * deployed `https` one — is genuinely `web`. Omitting the field defaults a
 * client to `web`, which is refused `400 invalid_redirect_uri` on the
 * zero-config self-hosted posture, so a console printing a registration body
 * without it hands the operator a command that cannot work.
 *
 * The console cannot compute this: config has no URL parser and no way to test a
 * host against the three loopback spellings the RFC names.
 */
export const oauthApplicationTypeSchema = Schema.Literals(['native', 'web']).annotate({
  identifier: 'OAuthApplicationType',
  description:
    "The application_type a client registering a redirect URI on this instance's origin must send. `native` for an http loopback origin (RFC 8252 §7.3), `web` otherwise.",
})

/** @public */
export type OAuthApplicationType = typeof oauthApplicationTypeSchema.Type

/**
 * One declared table, by the name its REST routes are keyed on.
 *
 * The identifier a docs page composes `GET /api/tables/<name>/records` from,
 * and the table's own declared name for people (`label`) that the page's
 * comment line reads. The label is not a console word — it is the app's, the
 * same one the overview endpoint gives the table — which is why it is admitted
 * under the rule above. The per-table roll-up an operator might also
 * want — row counts, soft-deleted backlog, last write — already has its own
 * endpoint at `/api/admin/tables/overview`. Two projections of the same entity
 * that disagree is the failure mode a second aggregation path always produces.
 */
export const instanceTableSchema = Schema.Struct({
  name: Schema.String.annotate({
    description: "The table's name, as its REST routes are keyed on it",
  }),
  label: optionalField(
    Schema.String.annotate({
      description:
        "The name a person reads for the table as a collection, in the caller's console language: its `labelPlural`, else its `label`, with a `$t:` key resolved, else its `name` made readable (`site_visits` reads `Site visits`), the same name `/api/admin/tables/overview` gives the table. A fact the app declared, not a word of the console's. Display text only; the request lines keep `name`.",
      examples: ['Site visits'],
    })
  ),
}).annotate({ identifier: 'InstanceTable' })

/** @public */
export type InstanceTable = typeof instanceTableSchema.Type

/**
 * What the last release check found, in one of four words.
 *
 * FOUR WORDS, AND ABSENCE IS A FIFTH STATE. `unknown` means a check ran and
 * could not answer; it never collapses into `up-to-date`. No word at all means
 * no check has answered on this instance (the check is switched off, or the
 * first one is still running), or that an API key naming one organisation asks,
 * which is told nothing of releases. A reader must print none of them as good
 * news.
 *
 * TWO WORDS OUTLIVE A FAILED CHECK. An advisory that covers a version, and a
 * release newer than it, stay true when a later check cannot be made, so
 * `security-update` and `update-available` are kept, as found and dated from
 * the check that found them. `up-to-date` never is: it becomes `unknown`.
 */
export const releaseStatusLevelSchema = Schema.Literals([
  'up-to-date',
  'update-available',
  'security-update',
  'unknown',
]).annotate({
  identifier: 'ReleaseStatusLevel',
  description:
    'What the last release check found: `security-update` when a published security advisory covers the running engine version (whether or not a release fixes it yet), `update-available` when a newer release exists and no advisory is known to cover the running version, `up-to-date` when neither holds, `unknown` when the check could not tell. `unknown` is never good news. A later check that failed replaces neither of the first two: they stay as found, and `releaseCheckFailedAt` says so.',
})

/** @public */
export type ReleaseStatusLevel = typeof releaseStatusLevelSchema.Type

/**
 * One published security advisory covering the running engine version.
 *
 * Its words are the advisory's own (GitHub publishes them), not the console's,
 * so the facts-not-sentences rule admits `summary`.
 */
export const releaseSecurityAdvisorySchema = Schema.Struct({
  id: Schema.String.annotate({
    description: 'The advisory identifier',
    examples: ['GHSA-aaaa-bbbb-cccc'],
  }),
  severity: Schema.String.annotate({
    description:
      'The severity word the advisory was published with, usually `critical`, `high`, `medium` or `low`. Passed through as published, so a reader must accept another word.',
    examples: ['high'],
  }),
  summary: Schema.String.annotate({
    description: 'The one-line summary the advisory was published with',
  }),
  url: Schema.String.annotate({ description: 'The https address of the published advisory' }),
  fixedIn: Schema.NullOr(Schema.String).annotate({
    description:
      'The first engine version that fixes it, without a leading `v`, or null while no release does.',
    examples: ['0.51.0'],
  }),
}).annotate({ identifier: 'ReleaseSecurityAdvisory' })

/** @public */
export type ReleaseSecurityAdvisory = typeof releaseSecurityAdvisorySchema.Type

/**
 * `GET /api/admin/instance` — every fact the API and MCP docs pages gate and
 * template on.
 *
 * The counts are FLAT rather than nested under a `counts` object, and that is
 * load-bearing rather than stylistic: `visibility.record` names ONE record
 * field, so a nested `counts.table` is unreachable by the gate that has to
 * decide whether a category heading renders at all.
 */
export const instanceFactsResponseSchema = Schema.Struct({
  origin: Schema.String.annotate({
    description:
      'The instance\'s resolved public origin, no trailing slash. BASE_URL, else the proxy/Host headers, else the request URL: the order the docs pages already encode. Config composes "$record.origin/api", and the MCP address from it and `mcpMountPath`.',
    examples: ['https://app.example.com'],
  }),
  version: Schema.NullOr(Schema.String).annotate({
    description: "The running config's declared `app.version`, or null when it declares none.",
  }),
  apiKeysEnabled: Schema.Boolean.annotate({
    description:
      'Whether the app opted into `auth.apiKeys`. The API page gates its key-management pointer on this: without the opt-in the endpoints and the page both 404, and a link to a 404 is worse than no link.',
  }),
  oauthApplicationType: oauthApplicationTypeSchema,
  exampleTable: Schema.NullOr(Schema.String).annotate({
    description:
      "The FIRST declared table's name: the one the single-call examples (cURL, JavaScript, the create line) are written against. Null when the app declares no table. Declaration order, so every example on the page names the same table.",
  }),
  exampleTableLabel: optionalField(
    Schema.String.annotate({
      description:
        "The `exampleTable`'s name as a person reads it, in the caller's console language, the same reading as each `tables[].label`. Absent when the app declares no table.",
      examples: ['Clients'],
    })
  ),
  tableCount: Schema.Finite.annotate({
    description:
      'How many tables the config declares. The gate for "this app has an API surface at all": a fact, where "no tables yet" is a sentence the console keeps.',
  }),
  tables: Schema.Array(instanceTableSchema).annotate({
    description:
      "The declared tables in DECLARATION order: the operator's own grouping, which is information. Capped by the `limit` query param. Read for its ROWS by the API page's example block, which folds one `GET /api/tables/$record.name/records` line per table into a single code block.",
  }),
  mcpToolCount: Schema.Finite.annotate({
    description:
      'Total MCP tools this config compiles: five per table and one per manual automation. Zero only for a config with neither, and the MCP page gates its empty state on it.',
  }),
  mcpToolCountTable: Schema.Finite.annotate({
    description:
      'MCP tools in the `table` category. The MCP page gates that category\'s heading on `{ field: mcpToolCountTable, gt: 0 }`, which is why the count is published and the heading word "Data" is not.',
  }),
  mcpToolCountAutomation: Schema.Finite.annotate({
    description: "MCP tools in the `automation` category; gates that category's heading.",
  }),
  mcpEnabled: Schema.Boolean.annotate({
    description:
      'Whether the MCP endpoint is served (`MCP_ENABLED`). The MCP page gates its connection steps on it and, when false, says the endpoint is off instead of printing steps that lead nowhere.',
  }),
  mcpMountPath: Schema.String.annotate({
    description:
      'The path the MCP endpoint is mounted at (`MCP_MOUNT_PATH`, `/mcp` by default), the same value the OAuth resource identifier is built from. Config composes the endpoint address from `origin` and this path, so it never writes `/mcp` itself.',
    examples: ['/mcp'],
  }),
  publicBaseUrl: Schema.Boolean.annotate({
    description:
      'Whether `BASE_URL` names an address a hosted AI client can reach: set, and not a loopback host. False while it is unset or loopback, which is when the MCP page asks for the public https address.',
  }),
  apiNetworkRule: Schema.Boolean.annotate({
    description:
      'Whether a network rule (`auth.networkAccess`) limits the API for some role: a rule naming the `api` surface or naming none. The MCP page warns then that AI clients calling from their vendor’s servers are refused outside the listed networks.',
  }),
  generatedAt: looseIsoDateTime({
    description:
      'ISO 8601 UTC timestamp of the read. Per-request, because the resolved origin depends on the request that asked.',
  }),
  bootedAt: looseIsoDateTime({
    description:
      'ISO 8601 UTC instant this instance last started. The same on every read until it starts again, so a later value means a restart.',
  }),
  database: Schema.Literals(['postgresql', 'sqlite']).annotate({
    description:
      'The database engine the instance runs on: `postgresql` when `DATABASE_URL` names a PostgreSQL server, `sqlite` otherwise. The engine only, never its address or credentials.',
  }),
  storage: Schema.String.annotate({
    description:
      'The file storage provider, the same word `GET /api/admin/storage/status` reads: `local`, `s3` or `bytea`. The provider only, never a bucket key or secret.',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  aiProvider: Schema.NullOr(
    Schema.String.annotate({
      description:
        'The AI provider the instance would call, as the provider precedence (`ECO_AI_PROVIDER_PRECEDENCE`) resolves it from the environment, a configured Ollama taken as reachable: `ollama`, `openai`, `anthropic`, … Null when the app declares nothing that calls an AI model, or when no provider is configured. Never a key or an address.',
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),

  // ---- The engine and its releases. `version` above is the APP's own.
  //      The five check facts come from the release checks, which run in the
  //      background: this read never waits on one and never starts one. All
  //      optional, so a reader written before them keeps decoding.
  engineVersion: optionalField(
    Schema.String.annotate({
      description:
        "The version of the Sovrium engine this instance runs, without a leading `v`. Not `version`, which is the app's own. Always sent, whether or not releases are checked; optional so a reader written before it keeps decoding.",
      examples: ['0.50.0'],
    })
  ),
  releaseStatus: optionalField(releaseStatusLevelSchema),
  releaseCheckedAt: optionalField(
    looseIsoDateTime({
      description:
        'ISO 8601 UTC instant the check behind `releaseStatus` was made: `latestVersion` and `securityAdvisories` date from it too. A restart keeps it with the result. Present exactly when `releaseStatus` is.',
    })
  ),
  releaseCheckFailedAt: optionalField(
    looseIsoDateTime({
      description:
        'ISO 8601 UTC instant of the last release check, when it failed and `releaseStatus` is therefore still what an earlier check found. For a `security-update`, a check that could not read the advisories failed, even if it named a newer release. Always later than `releaseCheckedAt`, and only beside `security-update` or `update-available`. Absent when the last check is the one `releaseStatus` comes from, `unknown` included, and for an API key naming one organisation.',
    })
  ),
  latestVersion: optionalField(
    Schema.String.annotate({
      description:
        'The newest published engine version, without a leading `v`. Present when `releaseStatus` is `up-to-date`, `update-available` or `security-update`; absent when it is `unknown`, when no check has answered, and for an API key naming one organisation.',
      examples: ['0.51.0'],
    })
  ),
  securityAdvisories: optionalField(
    Schema.Array(releaseSecurityAdvisorySchema).annotate({
      description:
        'The published security advisories covering the running engine version, gravest first. At least one when `releaseStatus` is `security-update`. An EMPTY list means the advisories were read and none covers it; an ABSENT one means they were not read, which can also happen under `update-available`, or that an API key naming one organisation asks.',
    })
  ),
}).annotate({ identifier: 'InstanceFactsResponse' })

/** @public */
export type InstanceFactsResponse = typeof instanceFactsResponseSchema.Type

/**
 * Query parameters for `GET /api/admin/instance`.
 *
 * `limit` caps the `tables` list. A plain optional string, matching the handler:
 * a value that is not a positive integer is treated as ABSENT (the whole list),
 * never refused — `limit` narrows a display list, so the honest degradation is
 * showing everything.
 */
export const instanceFactsQuerySchema = Schema.Struct({
  limit: optionalField(
    Schema.String.annotate({
      description:
        'Cap on the `tables` list. A value that is not a positive integer is ignored and every table is listed.',
      examples: ['5'],
    })
  ),
}).annotate({ identifier: 'InstanceFactsQuery' })

/** @public */
export type InstanceFactsQuery = typeof instanceFactsQuerySchema.Type
