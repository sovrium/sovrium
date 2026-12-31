/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { SECRET_MIN_LENGTH, secretRefusal } from '@/domain/kernel/config-parsing/secret-rule'

/**
 * `SOVRIUM_METRICS_TOKEN` — the secret that opens the metrics scrape endpoint.
 *
 * Unset (or empty), the instance serves no metrics endpoint at all: the route
 * answers 404 as if it did not exist, and the instance pays nothing for it.
 * Set, a Prometheus-compatible scraper reads the server's metric instruments
 * from `GET /api/metrics` in the text exposition format by presenting the
 * token as `Authorization: Bearer <token>`; a request without it, or with
 * another one, answers 404 too, so a probe cannot tell the route exists.
 *
 * The endpoint is independent of the OTLP metrics push: either, both or
 * neither may be on.
 *
 * ## Why env and NOT AppSchema
 *
 * Who may read an instance's metrics is a property of the hosting
 * environment, not of the application: the same config runs scraped in
 * production and unscraped on a laptop, and a config key would ship the
 * secret with the config.
 *
 * ## Refused at start
 *
 * A set value shorter than 32 characters, or holding whitespace, refuses the
 * start. The refusal names the variable and the rule, never the value or its
 * length.
 */

/** The variable holding the scrape token. */
export const METRICS_TOKEN_VARIABLE = 'SOVRIUM_METRICS_TOKEN'

/** The shortest scrape token accepted: the shared secret rule's length. */
export const METRICS_TOKEN_MIN_LENGTH = SECRET_MIN_LENGTH

/** The address the scrape endpoint answers at. */
export const METRICS_ROUTE_PATH = '/api/metrics'

export const MetricsEndpointEnvSchema = Schema.Struct({
  token: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A secret of at least 32 characters, without spaces (SOVRIUM_METRICS_TOKEN). Set, GET /api/metrics serves the server metrics in the Prometheus text format to a request carrying Authorization: Bearer <token>, and answers any other request as an unknown address. Unset, there is no metrics endpoint. Read once at start: changing it takes a restart.',
        examples: ['<a random secret of at least 32 characters>'],
      })
    )
  ),
})

/** The resolved endpoint setting: absent when the endpoint is off. */
export type MetricsEndpointConfig = Schema.Schema.Type<typeof MetricsEndpointEnvSchema>

/** An unset or blank value is "not provided": the endpoint stays off. */
const provided = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value

/**
 * The sentence that refuses the start for a scrape token, or `undefined` when
 * the token is acceptable or not provided. It never contains the value or its
 * length.
 */
export const metricsTokenRefusal = (value: string | undefined): string | undefined =>
  secretRefusal(METRICS_TOKEN_VARIABLE, provided(value), { refuseWhitespace: true })

/**
 * The scrape token of an env snapshot, or `undefined` when it is unset, blank
 * or refused. Never throws: the boot check has already refused a start with a
 * malformed token, so a refused value reads as off.
 */
export const declaredMetricsToken = (
  processEnv: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const token = provided(processEnv[METRICS_TOKEN_VARIABLE])
  return metricsTokenRefusal(token) === undefined ? token : undefined
}

/**
 * Read the metrics endpoint setting from an env snapshot.
 *
 * @throws Error naming the variable when a set value is refused (see
 *   {@link metricsTokenRefusal}); the boot check surfaces it before the port binds.
 */
export const parseMetricsEndpointConfig = (
  processEnv: Readonly<Record<string, string | undefined>>
): MetricsEndpointConfig => {
  const raw = processEnv[METRICS_TOKEN_VARIABLE]
  const refusal = metricsTokenRefusal(raw)
  // eslint-disable-next-line functional/no-throw-statements -- fail-loud: the boot check names the variable before the port binds
  if (refusal !== undefined) throw new Error(refusal)
  return Schema.decodeSync(MetricsEndpointEnvSchema)({ token: provided(raw) })
}
