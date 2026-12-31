/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for AI Eco-Conception Provider Routing
 *
 * User Story: US-AI-ECO-ROUTING
 * Standing Rule: R3 (docs/architecture/patterns/ecoconception.md)
 * ADR: 013 (Ecoconception as Platform Property)
 *
 * Contract: `ECO_AI_PROVIDER_PRECEDENCE` env var controls AI provider routing:
 *   - local-first (default): prefer Ollama, fall back to AI_PROVIDER cloud
 *   - cloud-first: prefer AI_PROVIDER cloud, fall back to Ollama
 *   - local-only: Ollama exclusively; fail if Ollama unreachable
 *
 * Observability: `/api/health` exposes `body.ai.resolvedProvider` so operators
 * can see which provider AI calls are actually routed to (not just which is
 * declared in AI_PROVIDER).
 *
 * Reachability: an Ollama "reachability probe" hits `GET ${OLLAMA_BASE_URL}/api/tags`
 * with a short timeout. The mock AI server's `/ollama/api/tags` endpoint controls
 * whether Ollama appears reachable in tests.
 */

test.describe('US-AI-ECO-ROUTING: AI Eco-Conception Provider Routing', () => {
  test(
    'APP-AI-ECO-ROUTING-001: local-first routes AI calls to Ollama when reachable',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: ECO_AI_PROVIDER_PRECEDENCE=local-first, Ollama reachable, Anthropic configured as cloud fallback
      await ai.seedResponse('Test prompt', 'Ollama-served response')

      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        {
          name: 'eco-local-first-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ai-call',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'generate',
                  type: 'ai',
                  operator: 'generate',
                  props: {
                    prompt: 'Test prompt',
                  },
                },
              ],
            },
          ],
        },
        {
          // useAi=true keeps the mock-server testId in AI_API_KEY so the
          // Ollama-routed request is recorded under this test's testId; the
          // `env` overrides below switch AI_PROVIDER to a cloud provider that
          // the eco resolver overrides in favour of the reachable Ollama.
          useAi: true,
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
            AI_PROVIDER: 'anthropic',
            ANTHROPIC_API_KEY: 'sk-ant-test-cloud-fallback',
            OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: Health endpoint is queried after startup
      const healthResponse = await request.get('/api/health')
      const health = await healthResponse.json()

      // THEN: The resolved provider is Ollama (not Anthropic)
      expect(health.ai?.resolvedProvider).toBe('ollama')
      expect(health.ai?.precedence).toBe('local-first')

      // AND: AI calls are routed to the Ollama endpoint, NOT Anthropic
      const triggerResponse = await request.post('/api/automations/ai-call/trigger')
      expect(triggerResponse.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req?.endpoint).toMatch(/\/ollama\/api\/chat/)
    }
  )

  test(
    'APP-AI-ECO-ROUTING-002: local-first falls back to cloud when Ollama unreachable',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: ECO_AI_PROVIDER_PRECEDENCE=local-first, Ollama configured but unreachable (bad port)
      await ai.seedResponse('Test prompt', 'Cloud fallback response')

      await startServerWithSchema(
        {
          name: 'eco-fallback-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          useAi: true, // anthropic cloud uses default mock routing
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
            AI_PROVIDER: 'openai',
            OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: Health endpoint is queried
      const healthResponse = await request.get('/api/health')
      const health = await healthResponse.json()

      // THEN: Resolver detected Ollama unreachable, fell back to configured cloud (openai)
      expect(health.ai?.resolvedProvider).toBe('openai')
      expect(health.ai?.precedence).toBe('local-first')
      expect(health.ai?.fallbackReason).toMatch(/ollama.*unreachable/i)
    }
  )

  test(
    'APP-AI-ECO-ROUTING-003: cloud-first routes to cloud provider even when Ollama is reachable',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: ECO_AI_PROVIDER_PRECEDENCE=cloud-first with both cloud (openai) and Ollama (reachable) configured
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        {
          name: 'eco-cloud-first-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          useAi: true,
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first',
            AI_PROVIDER: 'openai',
            OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: Health is queried with Ollama reachable
      const healthResponse = await request.get('/api/health')
      const health = await healthResponse.json()

      // THEN: cloud-first wins; resolvedProvider is openai
      expect(health.ai?.resolvedProvider).toBe('openai')
      expect(health.ai?.precedence).toBe('cloud-first')
    }
  )

  test(
    'APP-AI-ECO-ROUTING-004: local-only fails clearly when Ollama unreachable',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: ECO_AI_PROVIDER_PRECEDENCE=local-only with an unreachable Ollama base URL,
      // AND an app that actually USES AI — an agent whose whole purpose is to
      // reach a model. The agent is what makes the refusal a service to the
      // operator rather than an obstruction: `local-only` promises there is no
      // cloud fallback, so booting this app would hand them a running server
      // whose assistant can never answer. An app with no AI surface is
      // unaffected by the same environment and boots normally
      // (APP-AI-ECO-ROUTING-006).
      // WHEN: The runtime attempts to start the server (no cloud fallback permitted in local-only mode)
      // THEN: Startup fails with an operator-facing error naming local-only and Ollama unreachability (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          {
            name: 'eco-local-only-app',
            // `auth` is a PREREQUISITE of declaring an agent, not decoration:
            // agents operate under auth roles and their approval decisions are
            // role-gated, so a config with an agent and no `auth` is refused
            // before the eco gate is ever reached.
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              {
                name: 'assistant',
                role: 'member',
                systemPrompt: 'You are a helpful in-app assistant.',
              },
            ],
          },
          {
            useAi: false,
            env: {
              ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
              OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
            },
          }
        )
      ).rejects.toThrow(/local-only.*ollama.*unreachable/i)
    }
  )

  test(
    'APP-AI-ECO-ROUTING-006: local-only does not block an app that uses no AI',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The same hostile environment as APP-AI-ECO-ROUTING-004 —
      // `local-only` precedence with an unreachable Ollama — but an app with no
      // AI surface at all: no agent, no `ai-*` field, no `ai` automation action,
      // no AI page component.
      //
      // `ECO_AI_PROVIDER_PRECEDENCE` is an ENV var, so it is set once for a
      // host and inherited by every app that runs on it. An operator who runs
      // one AI app under `local-only` and one plain marketing site should not
      // find the marketing site refusing to boot because a model they never
      // asked for is unreachable. The refusal has to be about the app, not
      // about the environment it happens to sit in.
      await startServerWithSchema(
        {
          name: 'eco-local-only-no-ai-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', content: 'No AI here.' }],
            },
          ],
        },
        {
          useAi: false,
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
            OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
          },
        }
      )

      // WHEN/THEN: The server is up and serving. Asserting a live response
      // rather than merely "the promise resolved" is what makes this a claim
      // about a working app: a boot that got far enough to resolve and then
      // failed to bind would satisfy the weaker form.
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
    }
  )

  test(
    'APP-AI-ECO-ROUTING-007: local-only fails clearly when the only AI surface is a chat placed for one screen size',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the hostile environment of APP-AI-ECO-ROUTING-004 — `local-only`
      // precedence with an unreachable Ollama — and a help page whose assistant
      // chat is declared only for wide screens, under the page container's
      // `responsive.lg.children`. Narrow screens get a plain contact line
      // instead. That chat is an AI surface like any other: on a laptop it is
      // there, and it can never answer.
      // WHEN: the runtime attempts to start the server
      // THEN: startup fails with the same operator-facing error as for an app
      // whose chat sits directly in the page
      await expect(
        startServerWithSchema(
          {
            name: 'eco-local-only-responsive-chat-app',
            pages: [
              {
                name: 'help',
                path: '/help',
                meta: { lang: 'en-US', title: 'Help', description: 'Ask the assistant' },
                components: [
                  {
                    type: 'container',
                    responsive: {
                      mobile: {
                        children: [
                          { type: 'text', element: 'p', content: 'Write to help@example.com.' },
                        ],
                      },
                      lg: { children: [{ type: 'ai-chat' }] },
                    },
                  },
                ],
              },
            ],
          },
          {
            useAi: false,
            env: {
              ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
              OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
            },
          }
        )
      ).rejects.toThrow(/local-only.*ollama.*unreachable/i)
    }
  )

  test(
    'APP-AI-ECO-ROUTING-005: /api/health exposes resolvedProvider for observability',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, ai }) => {
      // GIVEN: Server started with local-first precedence and a reachable Ollama plus configured Anthropic
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        { name: 'eco-health-app' },
        {
          useAi: false,
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
            AI_PROVIDER: 'anthropic',
            ANTHROPIC_API_KEY: 'sk-ant-test',
            OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
          },
        }
      )

      // WHEN: Operators query /api/health to observe the eco resolver's routing decision
      const response = await request.get('/api/health')
      const body = await response.json()

      // THEN: The health response surfaces the resolver's decision (precedence, resolvedProvider, ollamaReachable, configured)
      // Required observability surface
      expect(body.ai).toBeDefined()
      expect(body.ai.precedence).toBe('local-first')
      expect(body.ai.resolvedProvider).toMatch(/^(ollama|anthropic)$/)
      expect(typeof body.ai.ollamaReachable).toBe('boolean')
      expect(body.ai.configured).toBe('anthropic')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AI-ECO-ROUTING-REGRESSION: full local-first → cloud fallback workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      test.setTimeout(120_000)

      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        {
          name: 'eco-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ai-call',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'generate',
                  type: 'ai',
                  operator: 'generate',
                  props: { prompt: 'Greet the user' },
                },
              ],
            },
          ],
        },
        {
          useAi: false,
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
            AI_PROVIDER: 'openai',
            AI_API_KEY: 'sk-test',
            OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
          },
        }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse('Greet', 'Hello from Ollama')

      await test.step('APP-AI-ECO-ROUTING-001: local-first prefers Ollama when reachable', async () => {
        const health = await (await request.get('/api/health')).json()
        expect(health.ai?.resolvedProvider).toBe('ollama')
      })

      await test.step('APP-AI-ECO-ROUTING-002: local-first falls back to cloud when Ollama unreachable', async () => {
        // Stop the running server and restart with an unreachable Ollama base URL
        // so the resolver detects Ollama as down and falls back to the configured cloud (openai).
        // The mock AI server seeded earlier handles the cloud-routed call.
        await ai.seedResponse('Test prompt', 'Cloud fallback response')
        await startServerWithSchema(
          {
            name: 'eco-regression-fallback-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            useAi: true,
            env: {
              ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
              AI_PROVIDER: 'openai',
              AI_API_KEY: 'sk-test',
              OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
            },
          }
        )
        await createAuthenticatedAdmin()
        const health = await (await request.get('/api/health')).json()
        expect(health.ai?.resolvedProvider).toBe('openai')
        expect(health.ai?.fallbackReason).toMatch(/ollama.*unreachable/i)
      })

      await test.step('APP-AI-ECO-ROUTING-003: cloud-first prefers cloud even when Ollama reachable', async () => {
        await startServerWithSchema(
          {
            name: 'eco-regression-cloud-first-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            useAi: true,
            env: {
              ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first',
              AI_PROVIDER: 'openai',
              AI_API_KEY: 'sk-test',
              OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
            },
          }
        )
        await createAuthenticatedAdmin()
        const health = await (await request.get('/api/health')).json()
        expect(health.ai?.resolvedProvider).toBe('openai')
        expect(health.ai?.precedence).toBe('cloud-first')
      })

      await test.step('APP-AI-ECO-ROUTING-004: local-only fails when Ollama unreachable', async () => {
        // The agent is what makes the refusal about THIS app: `local-only`
        // promises no cloud fallback, so an app that declares an assistant
        // would boot with one that can never answer.
        await expect(
          startServerWithSchema(
            {
              name: 'eco-regression-local-only-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              agents: [
                {
                  name: 'assistant',
                  role: 'member',
                  systemPrompt: 'You are a helpful in-app assistant.',
                },
              ],
            },
            {
              useAi: false,
              env: {
                ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
                OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
              },
            }
          )
        ).rejects.toThrow(/local-only.*ollama.*unreachable/i)
      })

      await test.step('APP-AI-ECO-ROUTING-005: health endpoint exposes routing decision', async () => {
        const health = await (await request.get('/api/health')).json()
        expect(health.ai?.precedence).toBe('cloud-first')
        expect(typeof health.ai?.ollamaReachable).toBe('boolean')
      })

      // Ordered LAST because it replaces the running server: the step above
      // reads the health of the cloud-first server started by -003, and a
      // successful boot in between would answer for a different app.
      await test.step('APP-AI-ECO-ROUTING-006: local-only does not block an app that uses no AI', async () => {
        await startServerWithSchema(
          {
            name: 'eco-regression-local-only-no-ai-app',
            pages: [
              { name: 'home', path: '/', components: [{ type: 'text', content: 'No AI here.' }] },
            ],
          },
          {
            useAi: false,
            env: {
              ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
              OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
            },
          }
        )
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
      })

      // ── Story 2: APP-AI-ECO-ROUTING-REGRESSION-2
      {
        await test.step('APP-AI-ECO-ROUTING-REGRESSION-2: a chat declared for one screen size is an AI surface for the local-only refusal — APP-AI-ECO-ROUTING-007: local-only fails when the only AI surface is a chat placed for one screen size', async () => {
          await ai.reset()

          await expect(
            startServerWithSchema(
              {
                name: 'eco-regression-responsive-chat-app',
                pages: [
                  {
                    name: 'help',
                    path: '/help',
                    meta: { lang: 'en-US', title: 'Help', description: 'Ask the assistant' },
                    components: [
                      {
                        type: 'container',
                        responsive: {
                          mobile: {
                            children: [
                              { type: 'text', element: 'p', content: 'Write to help@example.com.' },
                            ],
                          },
                          lg: { children: [{ type: 'ai-chat' }] },
                        },
                      },
                    ],
                  },
                ],
              },
              {
                freshDatabase: true,
                useAi: false,
                env: {
                  ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
                  OLLAMA_BASE_URL: 'http://127.0.0.1:1', // unreachable
                },
              }
            )
          ).rejects.toThrow(/local-only.*ollama.*unreachable/i)
        })
      }
    }
  )
})
