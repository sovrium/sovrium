/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { AgentSkillLoadError, AgentSkills } from '@/application/ports/services/agent-skills'
import { listAgentSkills, loadAgentSkill, loadSkillReference } from './agent-skills'
import type { AgentSkillsShape } from '@/application/ports/services/agent-skills'

/**
 * The contract the agent runtime builds its skill index and its `load_skill`
 * tool on: each read asks the store for the CALLING agent's skills, by name,
 * and a server that loaded no skills answers with none rather than failing to
 * resolve a service.
 */

const quoteAgent = { name: 'quote-agent' }

const store: AgentSkillsShape = {
  list: (agentName) =>
    agentName === 'quote-agent' ? [{ name: 'quote-review', description: 'Review a quote.' }] : [],
  load: (agentName, skillName) =>
    agentName === 'quote-agent' && skillName === 'quote-review'
      ? Effect.succeed({
          name: 'quote-review',
          description: 'Review a quote.',
          body: 'Body',
          references: ['references/grid.md'],
        })
      : Effect.fail(new AgentSkillLoadError({ reason: 'not-listed', message: 'not listed' })),
  loadReference: (agentName, skillName, path) =>
    Effect.succeed(`${agentName}/${skillName}/${path}`),
}

const withStore = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.result(effect.pipe(Effect.provideService(AgentSkills, store))))

describe('agent skills use-cases', () => {
  test('list the calling agent its own skills', async () => {
    const result = await withStore(listAgentSkills(quoteAgent))
    expect(Result.isSuccess(result) && result.success).toEqual([
      { name: 'quote-review', description: 'Review a quote.' },
    ])
  })

  test('load a skill and a reference for the calling agent', async () => {
    const skill = await withStore(loadAgentSkill(quoteAgent, 'quote-review'))
    expect(Result.isSuccess(skill) && skill.success.references).toEqual(['references/grid.md'])
    const reference = await withStore(loadSkillReference(quoteAgent, 'quote-review', 'a.md'))
    expect(Result.isSuccess(reference) && reference.success).toBe('quote-agent/quote-review/a.md')
  })

  test('surface a refusal as a typed failure', async () => {
    const result = await withStore(loadAgentSkill({ name: 'support-agent' }, 'quote-review'))
    expect(Result.isFailure(result) && result.failure.reason).toBe('not-listed')
  })

  test('a server that loaded no skills lists none and refuses every load', async () => {
    expect(await Effect.runPromise(listAgentSkills(quoteAgent))).toEqual([])
    const result = await Effect.runPromise(
      Effect.result(loadSkillReference(quoteAgent, 'quote-review', 'a.md'))
    )
    expect(Result.isFailure(result) && result.failure.message).toMatch(
      /not one of this agent's skills/
    )
  })
})
