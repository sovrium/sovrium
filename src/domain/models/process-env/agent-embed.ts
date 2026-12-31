/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { originEntryRefusal } from './origin-list'

/**
 * The sites allowed to show an agent as a chat widget.
 *
 * Env var: SOVRIUM_AGENT_EMBED_ORIGINS
 *
 * A comma-separated list of origins (`https://shop.example`, or `http://` to
 * `localhost` / `127.0.0.1`), in the grammar every Sovrium origin variable
 * shares (`origin-list.ts`): no path, no wildcard, no keyword. Only an agent
 * declaring `embed.enabled` may be framed by them; every other address of the
 * instance keeps refusing every frame. Unset, no site may frame an agent.
 *
 * ## Why env and NOT AppSchema
 *
 * Where an agent may be shown is a fact about where the app is hosted: the
 * config says WHICH agents may travel, the deployment says WHERE, as the form
 * embed's `SOVRIUM_FORM_EMBED_ORIGINS` does.
 *
 * Read once at start. A value naming anything that is not an origin refuses
 * the start, quoting the entry: origins are not secrets.
 */
export const AGENT_EMBED_VARIABLE = 'SOVRIUM_AGENT_EMBED_ORIGINS'

/** The parsed variable: unset, its origins, or the sentence that refuses the start. */
export type AgentEmbedOrigins =
  | { readonly _tag: 'Unset' }
  | { readonly _tag: 'Origins'; readonly origins: readonly string[] }
  | { readonly _tag: 'Refused'; readonly message: string }

/** The sentence that refuses the start for one entry that is not an origin. */
export const agentEmbedOriginRefusal = (entry: string): string =>
  `${AGENT_EMBED_VARIABLE} must list origins such as https://shop.example, separated by commas: '${entry}' is not one.`

/**
 * The origins `value` names, or the sentence that refuses the start. Unset (or
 * empty, like every other `SOVRIUM_*` variable) names none; entries are
 * separated by commas, blanks around them ignored, and one that is not an
 * origin refuses the whole list.
 */
export const parseAgentEmbedOrigins = (value: string | undefined): AgentEmbedOrigins => {
  if (value === undefined || value.trim() === '') return { _tag: 'Unset' }
  const entries = value.split(',').map((entry) => entry.trim())
  const refused = entries.find(
    (entry) => entry === '' || originEntryRefusal(AGENT_EMBED_VARIABLE, entry) !== undefined
  )
  return refused === undefined
    ? { _tag: 'Origins', origins: [...new Set(entries)] }
    : { _tag: 'Refused', message: agentEmbedOriginRefusal(refused) }
}

/** The origins of a snapshot, or none: the boot check refused a bad value. */
export const agentEmbedOriginsOf = (
  processEnv: Readonly<Record<string, string | undefined>>
): readonly string[] => {
  const parsed = parseAgentEmbedOrigins(processEnv[AGENT_EMBED_VARIABLE])
  return parsed._tag === 'Origins' ? parsed.origins : []
}
