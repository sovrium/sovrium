/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Connections
 *
 * Source: src/domain/models/app/connections/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (18 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 *
 * Connections define reusable authentication configurations for external services.
 * They support apiKey, oauth2, basic, and bearer connection types.
 * OAuth2 connections support grantType, PKCE, audience, authenticationMethod,
 * extraAuthParams, extraTokenParams, and scope (app or user).
 */

test.describe('US-AUTOMATIONS-CONNECTIONS-CONFIGURATION: Connections', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-001: should accept connections defined as top-level array with name, type, and props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Configuration with connections as top-level array
      // WHEN: Server starts with valid connections
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'my-openai',
              type: 'apiKey',
              props: {
                key: 'sk-test-key-12345',
                header: 'Authorization',
                prefix: 'Bearer',
              },
            },
            {
              name: 'internal-api',
              type: 'bearer',
              props: {
                token: 'static-token-abc',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: Server starts successfully with connections configured
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-002: should reject duplicate connection names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Configuration with two connections sharing the same name
      // WHEN: Server starts with duplicate connection names
      // THEN: Validation rejects with error about duplicate names
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'my-service',
              type: 'apiKey',
              props: {
                key: 'key-1',
                header: 'X-API-Key',
              },
            },
            {
              name: 'my-service',
              type: 'bearer',
              props: {
                token: 'token-1',
              },
            },
          ],
        })
      ).rejects.toThrow(/duplicate|unique/i)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-003: should accept apiKey connection with key, header, and prefix props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An apiKey connection with all supported props
      // WHEN: Server starts with valid apiKey connection
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'openai-key',
              type: 'apiKey',
              props: {
                key: 'sk-proj-abc123def456',
                header: 'Authorization',
                prefix: 'Bearer',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: apiKey connection is accepted with key, header, and prefix
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-004: should accept oauth2 connection with core props (clientId, clientSecret, authorizationUrl, tokenUrl, scopes, redirectUri)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An oauth2 connection with core OAuth2 props
      // WHEN: Server starts with valid oauth2 connection
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'google-drive',
              type: 'oauth2',
              props: {
                clientId: 'google-client-id-123',
                clientSecret: 'google-client-secret-456',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: [
                  'https://www.googleapis.com/auth/drive',
                  'https://www.googleapis.com/auth/drive.file',
                ],
                redirectUri: 'https://myapp.example/api/connections/google-drive/callback',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: oauth2 connection is accepted with all core props
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-005: should accept basic connection with username and password props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A basic connection with username and password
      // WHEN: Server starts with valid basic connection
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'legacy-erp',
              type: 'basic',
              props: {
                username: 'erp-admin',
                password: 'erp-secret-password-789',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: basic connection is accepted with username and password
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-006: should accept bearer connection with token prop',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A bearer connection with token prop
      // WHEN: Server starts with valid bearer connection
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'internal-api',
              type: 'bearer',
              props: {
                token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.example-jwt-token',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: bearer connection is accepted with token prop
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-007: should support $env.VAR_NAME references in connection props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Connections using $env.VAR_NAME references for secrets
      // WHEN: Server starts with env variable references
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            { key: 'OPENAI_API_KEY', required: false },
            { key: 'ERP_USERNAME', required: false },
            { key: 'ERP_PASSWORD', required: false },
          ],
          connections: [
            {
              name: 'openai-env',
              type: 'apiKey',
              props: {
                key: '$env.OPENAI_API_KEY',
                header: 'Authorization',
                prefix: 'Bearer',
              },
            },
            {
              name: 'erp-env',
              type: 'basic',
              props: {
                username: '$env.ERP_USERNAME',
                password: '$env.ERP_PASSWORD',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: $env references are accepted in connection props
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-008: should reject actions referencing a connection name that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An automation action referencing a non-existent connection
      // WHEN: Server starts with invalid connection reference
      // THEN: Validation rejects with error about missing connection
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'my-openai',
              type: 'apiKey',
              props: {
                key: 'sk-test-key',
                header: 'Authorization',
                prefix: 'Bearer',
              },
            },
          ],
          automations: [
            {
              name: 'test-workflow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'callApi',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('data'),
                    method: 'GET',
                    connection: 'non-existent-connection',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/connection.*not.*exist|unknown.*connection/i)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-009: should never expose connection secret values in logs or run history',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Server started with connections containing secret values
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'secret-api',
            type: 'apiKey',
            props: {
              key: 'SUPER_SECRET_KEY_DO_NOT_LOG',
              header: 'X-API-Key',
            },
          },
        ],
      })

      // WHEN: Navigating to any admin or monitoring page
      await page.goto('/')

      // THEN: The secret key value must not appear anywhere in the page content
      const pageContent = await page.content()
      expect(pageContent).not.toContain('SUPER_SECRET_KEY_DO_NOT_LOG')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-010: should accept oauth2 connection with grantType (authorizationCode or clientCredentials)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connections with different grant types
      // WHEN: Server starts with authorizationCode grant type
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'auth-code-conn',
              type: 'oauth2',
              props: {
                clientId: 'client-id-123',
                clientSecret: 'client-secret-456',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read', 'write'],
                redirectUri: 'https://myapp.example/callback',
                grantType: 'authorizationCode',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // WHEN: Server starts with clientCredentials grant type
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'client-creds-conn',
              type: 'oauth2',
              props: {
                clientId: 'service-id-789',
                clientSecret: 'service-secret-012',
                tokenUrl: mockServer.getTokenUrl(),
                grantType: 'clientCredentials',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: Both grant types are accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-011: should accept oauth2 connection with pkce (S256, plain, none)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connections with different PKCE settings
      // WHEN: Server starts with pkce: S256
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'pkce-s256',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['openid'],
                redirectUri: 'https://myapp.example/callback',
                grantType: 'authorizationCode',
                pkce: 'S256',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // WHEN: Server starts with pkce: plain
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'pkce-plain',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['openid'],
                redirectUri: 'https://myapp.example/callback',
                grantType: 'authorizationCode',
                pkce: 'plain',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // WHEN: Server starts with pkce: none
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'pkce-none',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['openid'],
                redirectUri: 'https://myapp.example/callback',
                grantType: 'authorizationCode',
                pkce: 'none',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: All PKCE settings (S256, plain, none) are accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-012: should accept oauth2 connection with audience parameter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connection with audience parameter
      // WHEN: Server starts with audience configured
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'audience-conn',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['api:read'],
                redirectUri: 'https://myapp.example/callback',
                audience: mockServer.getApiUrl(),
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: audience parameter is accepted in oauth2 connection
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-013: should accept oauth2 connection with authenticationMethod (header or body)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connections with different authentication methods
      // WHEN: Server starts with authenticationMethod: header
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'auth-header',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                tokenUrl: mockServer.getTokenUrl(),
                grantType: 'clientCredentials',
                authenticationMethod: 'header',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // WHEN: Server starts with authenticationMethod: body
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'auth-body',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                tokenUrl: mockServer.getTokenUrl(),
                grantType: 'clientCredentials',
                authenticationMethod: 'body',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: Both authentication methods (header, body) are accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-014: should accept oauth2 connection with extraAuthParams as key-value pairs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connection with extraAuthParams
      // WHEN: Server starts with extra authorization parameters
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'google-extra-auth',
              type: 'oauth2',
              props: {
                clientId: 'google-client-id',
                clientSecret: 'google-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['https://www.googleapis.com/auth/drive'],
                redirectUri: 'https://myapp.example/callback',
                extraAuthParams: {
                  access_type: 'offline',
                  prompt: 'consent',
                  login_hint: 'user@example.com',
                },
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: extraAuthParams key-value pairs are accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-015: should accept oauth2 connection with extraTokenParams as key-value pairs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: OAuth2 connection with extraTokenParams
      // WHEN: Server starts with extra token parameters
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'google-extra-token',
              type: 'oauth2',
              props: {
                clientId: 'google-client-id',
                clientSecret: 'google-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['https://www.googleapis.com/auth/drive'],
                redirectUri: 'https://myapp.example/callback',
                extraTokenParams: {
                  include_granted_scopes: 'true',
                  access_type: 'offline',
                },
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: extraTokenParams key-value pairs are accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-016: should accept oauth2 connection with scope: app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An oauth2 connection with explicit scope: app
      // WHEN: Server starts with scope: app configured
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'company-slack',
              type: 'oauth2',
              props: {
                clientId: 'slack-client-id',
                clientSecret: 'slack-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['chat:write', 'channels:read'],
                scope: 'app',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: oauth2 connection with scope: app is accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-017: should accept oauth2 connection with scope: user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An oauth2 connection with scope: user for per-user tokens
      // WHEN: Server starts with scope: user configured
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'user-google-drive',
              type: 'oauth2',
              props: {
                clientId: 'google-client-id',
                clientSecret: 'google-client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['https://www.googleapis.com/auth/drive.file'],
                scope: 'user',
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: oauth2 connection with scope: user is accepted
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-018: should treat omitted scope as app (default behavior)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An oauth2 connection without explicit scope field
      // WHEN: Server starts with no scope specified
      await expect(
        startServerWithSchema({
          name: 'test-app',
          connections: [
            {
              name: 'default-scope-conn',
              type: 'oauth2',
              props: {
                clientId: 'client-id',
                clientSecret: 'client-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['read'],
                // No scope field — should default to 'app' behavior
              },
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: Connection is accepted and treated as scope: app by default
    }
  )

  // ============================================================================
  // REGRESSION TESTS (@regression)
  // Optimized tests verifying components work together efficiently
  // Generated from @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-REGRESSION: Regression test for connection configuration',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // 18 sequential server boots. The 30s local default is not a budget for that (CI allows
      // 180s), so the timeout is sized to the repo's regression convention.
      test.setTimeout(180_000)

      await test.step('APP-AUTOMATION-CONNECTION-001: Accepts connections as top-level array', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'test-api',
                type: 'apiKey',
                props: { key: 'sk-test', header: 'Authorization', prefix: 'Bearer' },
              },
              {
                name: 'test-oauth',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-002: Rejects duplicate names', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              { name: 'dup', type: 'bearer', props: { token: 'a' } },
              { name: 'dup', type: 'bearer', props: { token: 'b' } },
            ],
          })
        ).rejects.toThrow(/duplicate|unique/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-003: Accepts apiKey connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'ak',
                type: 'apiKey',
                props: { key: 'k', header: 'Authorization', prefix: 'Bearer' },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-004: Accepts oauth2 connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'oa',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['read'],
                  redirectUri: 'https://myapp.example/cb',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-005: Accepts basic connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'b', type: 'basic', props: { username: 'u', password: 'p' } }],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-006: Accepts bearer connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'br', type: 'bearer', props: { token: 't' } }],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-007: Supports $env references', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            env: [{ key: 'KEY', required: false }],
            connections: [
              { name: 'e', type: 'apiKey', props: { key: '$env.KEY', header: 'X-Key' } },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-008: Rejects invalid connection ref', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'real', type: 'bearer', props: { token: 't' } }],
            automations: [
              {
                name: 'wf',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'c',
                    type: 'http',
                    operator: 'request',
                    props: { url: 'https://a.example', method: 'GET', connection: 'fake' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/connection.*not.*exist|unknown.*connection/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-009: Secrets not exposed', async () => {
        // Secret exposure is tested in the @spec test with page content check;
        // here we verify the connection with secret values is accepted
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              { name: 'sec', type: 'apiKey', props: { key: 'SECRET_VAL', header: 'X-Key' } },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-010: Accepts grantType', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'gt',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-011: Accepts pkce', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'pkce-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['openid'],
                  redirectUri: 'https://myapp.example/cb',
                  grantType: 'authorizationCode',
                  pkce: 'S256',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-012: Accepts audience', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'aud-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                  audience: mockServer.getApiUrl(),
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-013: Accepts authenticationMethod', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'am-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                  authenticationMethod: 'body',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-014: Accepts extraAuthParams', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'eap-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive'],
                  redirectUri: 'https://myapp.example/cb',
                  extraAuthParams: { access_type: 'offline', prompt: 'consent' },
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-015: Accepts extraTokenParams', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'etp-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive'],
                  redirectUri: 'https://myapp.example/cb',
                  extraTokenParams: { include_granted_scopes: 'true' },
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-016: Accepts scope app', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'app-scope',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['chat:write'],
                  scope: 'app',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-017: Accepts scope user', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'user-scope',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive.file'],
                  scope: 'user',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-018: Omitted scope defaults to app', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'no-scope',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['read'],
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      // ── Story 2: APP-AUTOMATION-CONNECTION-ACTIONS-REGRESSION
      {
        await test.step('APP-AUTOMATION-CONNECTION-ACTIONS-REGRESSION: Regression test for connection action authentication', async () => {
          // GIVEN: Server with connections and automations using them
          await startServerWithSchema(
            {
              name: 'test-app',
              connections: [
                {
                  name: 'my-api',
                  type: 'bearer',
                  props: { token: 'test-token' },
                  baseUrl: mockServer.getApiUrl(''),
                },
                {
                  name: 'my-apikey',
                  type: 'apiKey',
                  props: { key: 'sk-key', header: 'Authorization', prefix: 'Bearer' },
                },
                { name: 'my-basic', type: 'basic', props: { username: 'admin', password: 'pass' } },
              ],
              automations: [
                {
                  name: 'conn-action',
                  trigger: { type: 'manual' },
                  actions: [
                    {
                      name: 'call',
                      type: 'http',
                      operator: 'get',
                      props: { url: mockServer.getApiUrl(), connection: 'my-api' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-AUTOMATION-CONNECTION-001: Connections configured', async () => {
          // The server started successfully with 3 connection types above
          // Verify we can start with this configuration (already done in GIVEN)
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [{ name: 'ak', type: 'apiKey', props: { key: 'k', header: 'X-Key' } }],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-002: Names are unique', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                { name: 'dup', type: 'bearer', props: { token: 'a' } },
                { name: 'dup', type: 'bearer', props: { token: 'b' } },
              ],
            })
          ).rejects.toThrow(/duplicate|unique/i)
        })

        await test.step('APP-AUTOMATION-CONNECTION-003: apiKey connection accepted', async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'ak',
                  type: 'apiKey',
                  props: { key: 'sk-key', header: 'Authorization', prefix: 'Bearer' },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-004: oauth2 connection accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'oa',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['read'],
                    redirectUri: 'https://myapp.example/cb',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-005: basic connection accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [{ name: 'b', type: 'basic', props: { username: 'u', password: 'p' } }],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-006: bearer connection accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [{ name: 'br', type: 'bearer', props: { token: 't' } }],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-007: $env references supported', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              env: [{ key: 'KEY', required: false }],
              connections: [
                { name: 'e', type: 'apiKey', props: { key: '$env.KEY', header: 'X-Key' } },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-008: Invalid connection ref rejected', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [{ name: 'real', type: 'bearer', props: { token: 't' } }],
              automations: [
                {
                  name: 'wf',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'c',
                      type: 'http',
                      operator: 'request',
                      props: { url: 'https://a.example', method: 'GET', connection: 'fake' },
                    },
                  ],
                },
              ],
            })
          ).rejects.toThrow(/connection.*not.*exist|unknown.*connection/i)
        })

        await test.step('APP-AUTOMATION-CONNECTION-009: Secrets not exposed', async () => {
          // Verify connections with secrets are accepted (page content check is in @spec test)
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                { name: 'sec', type: 'apiKey', props: { key: 'MY_SECRET', header: 'X-Key' } },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-010: grantType accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'gt',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    tokenUrl: mockServer.getTokenUrl(),
                    grantType: 'clientCredentials',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-011: pkce accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'pkce-conn',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['openid'],
                    redirectUri: 'https://myapp.example/cb',
                    grantType: 'authorizationCode',
                    pkce: 'S256',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-012: audience accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'aud-conn',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    tokenUrl: mockServer.getTokenUrl(),
                    grantType: 'clientCredentials',
                    audience: mockServer.getApiUrl(),
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-013: authenticationMethod accepted', async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'am-conn',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    tokenUrl: mockServer.getTokenUrl(),
                    grantType: 'clientCredentials',
                    authenticationMethod: 'header',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-014: extraAuthParams accepted', async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'eap-conn',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['drive'],
                    redirectUri: 'https://myapp.example/cb',
                    extraAuthParams: { access_type: 'offline' },
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-015: extraTokenParams accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'etp-conn',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['drive'],
                    redirectUri: 'https://myapp.example/cb',
                    extraTokenParams: { include_granted_scopes: 'true' },
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-016: scope app accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'app-scope',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['chat:write'],
                    scope: 'app',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-017: scope user accepted', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'user-scope',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['drive.file'],
                    scope: 'user',
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })

        await test.step('APP-AUTOMATION-CONNECTION-018: Omitted scope defaults to app', async () => {
          // Re-boot: whether this config boots is the outcome under test
          await expect(
            startServerWithSchema({
              name: 'test-app',
              connections: [
                {
                  name: 'no-scope',
                  type: 'oauth2',
                  props: {
                    clientId: 'id',
                    clientSecret: 'secret',
                    authorizationUrl: mockServer.getAuthorizationUrl(),
                    tokenUrl: mockServer.getTokenUrl(),
                    scopes: ['read'],
                  },
                },
              ],
            })
          ).resolves.not.toThrow()
        })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 127 s — the three former regressions take 40.7 s, 43.1 s and 43.0 s on CI; folding this one in too would take the test past 120 s
  test(
    'APP-AUTOMATION-CONNECTION-CONFIGURATION-REGRESSION: user can complete full connections workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, page, mockServer }) => {
      // 18 sequential server boots — see APP-AUTOMATION-CONNECTION-REGRESSION.
      test.setTimeout(180_000)

      await test.step('APP-AUTOMATION-CONNECTION-001: Accepts connections as top-level array', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'my-openai',
                type: 'apiKey',
                props: { key: 'sk-test-key', header: 'Authorization', prefix: 'Bearer' },
              },
              {
                name: 'internal-api',
                type: 'bearer',
                props: { token: 'static-token-abc' },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-002: Rejects duplicate connection names', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              { name: 'dup', type: 'bearer', props: { token: 'a' } },
              { name: 'dup', type: 'bearer', props: { token: 'b' } },
            ],
          })
        ).rejects.toThrow(/duplicate|unique/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-003: Accepts apiKey connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'api-key-conn',
                type: 'apiKey',
                props: { key: 'sk-abc', header: 'Authorization', prefix: 'Bearer' },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-004: Accepts oauth2 connection with core props', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'google-drive',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['https://www.googleapis.com/auth/drive'],
                  redirectUri: 'https://myapp.example/callback',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-005: Accepts basic connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              { name: 'erp', type: 'basic', props: { username: 'admin', password: 'pass' } },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-006: Accepts bearer connection', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'api', type: 'bearer', props: { token: 'jwt-token' } }],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-007: Supports $env references', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            env: [{ key: 'API_KEY', required: false }],
            connections: [
              {
                name: 'env-conn',
                type: 'apiKey',
                props: { key: '$env.API_KEY', header: 'X-Key' },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-008: Rejects invalid connection references', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'real', type: 'bearer', props: { token: 'tok' } }],
            automations: [
              {
                name: 'wf',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'call',
                    type: 'http',
                    operator: 'request',
                    props: { url: mockServer.getApiUrl(), method: 'GET', connection: 'fake' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/connection.*not.*exist|unknown.*connection/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-009: Secrets not exposed in page content', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            { name: 'sec', type: 'apiKey', props: { key: 'TOP_SECRET_XYZ', header: 'X-Key' } },
          ],
        })
        await page.goto('/')
        const content = await page.content()
        expect(content).not.toContain('TOP_SECRET_XYZ')
      })

      await test.step('APP-AUTOMATION-CONNECTION-010: Accepts grantType values', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'cc-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-011: Accepts pkce values', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'pkce-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['openid'],
                  redirectUri: 'https://myapp.example/cb',
                  grantType: 'authorizationCode',
                  pkce: 'S256',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-012: Accepts audience parameter', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'aud-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                  audience: mockServer.getApiUrl(),
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-013: Accepts authenticationMethod values', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'am-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  tokenUrl: mockServer.getTokenUrl(),
                  grantType: 'clientCredentials',
                  authenticationMethod: 'body',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-014: Accepts extraAuthParams', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'eap-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive'],
                  redirectUri: 'https://myapp.example/cb',
                  extraAuthParams: { access_type: 'offline', prompt: 'consent' },
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-015: Accepts extraTokenParams', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'etp-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive'],
                  redirectUri: 'https://myapp.example/cb',
                  extraTokenParams: { include_granted_scopes: 'true' },
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-016: Accepts scope: app', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'app-scope-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['chat:write'],
                  scope: 'app',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-017: Accepts scope: user', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'user-scope-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['https://www.googleapis.com/auth/drive.file'],
                  scope: 'user',
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-CONNECTION-018: Omitted scope defaults to app', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [
              {
                name: 'no-scope-conn',
                type: 'oauth2',
                props: {
                  clientId: 'id',
                  clientSecret: 'secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['read'],
                },
              },
            ],
          })
        ).resolves.not.toThrow()
      })
    }
  )
})
