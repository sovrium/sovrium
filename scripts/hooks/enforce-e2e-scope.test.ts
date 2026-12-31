/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decideFromPayload, decideScope } from './enforce-e2e-scope'

describe('direct Playwright runs', () => {
  test.each([
    'bunx playwright test',
    'bunx playwright test specs/tables/x.spec.ts --grep ID',
    'npx playwright test',
    'bun x playwright test',
    'bun --bun ./node_modules/.bin/playwright test specs/a.spec.ts',
    './node_modules/.bin/playwright test',
    'cd specs && bunx playwright test',
    'caffeinate -i bunx playwright test --workers=1',
    `sh -c 'bunx playwright test'`,
  ])('denied for a lane: %s', (command) => {
    expect(decideScope(command, 'spec-implementer').kind).toBe('deny')
  })

  test.each([
    'bunx playwright test --list',
    'bunx playwright test --help',
    'bunx playwright show-report',
    'bunx playwright install chromium',
    'bun test:e2e -- specs/tables/x.spec.ts --grep ID',
    'bun test:e2e:domain tables/views --wait',
    'grep -r "playwright test" docs',
    'echo playwright test',
  ])('allowed: %s', (command) => {
    expect(decideScope(command, 'spec-implementer').kind).toBe('allow')
  })
})

describe('SOVRIUM_FULL_REGRESSION', () => {
  test.each([
    'SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression --wait',
    'export SOVRIUM_FULL_REGRESSION=1',
    'env SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression',
    'cd x && SOVRIUM_FULL_REGRESSION=1 bun run y',
    'SOVRIUM_FULL_REGRESSION=1 echo "unterminated',
  ])('setting it is denied: %s', (command) => {
    expect(decideScope(command, 'repo-toolchain-architect').kind).toBe('deny')
  })

  test.each(['echo $SOVRIUM_FULL_REGRESSION', 'grep -rn SOVRIUM_FULL_REGRESSION= scripts'])(
    'reading it is allowed: %s',
    (command) => {
      expect(decideScope(command, 'repo-toolchain-architect').kind).toBe('allow')
    }
  )

  test('the main conversation (no agent_type) is denied too, and told who may', () => {
    const decision = decideScope('SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression', undefined)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('release-manager')
    expect(decision.reason).toContain('bun test:e2e:domain')
  })
})

const payload = (agentType?: string) => ({
  tool_name: 'Bash',
  tool_input: { command: 'SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression' },
  ...(agentType === undefined ? {} : { agent_type: agentType, agent_id: 'a' }),
})

describe('release-manager', () => {
  test('may set the variable and call Playwright', () => {
    expect(
      decideScope('SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression --wait', 'release-manager')
        .kind
    ).toBe('allow')
    expect(decideScope('bunx playwright test', 'release-manager').kind).toBe('allow')
  })

  test('is read from the payload', () => {
    expect(decideFromPayload(payload('release-manager')).kind).toBe('allow')
    expect(decideFromPayload(payload('spec-implementer')).kind).toBe('deny')
    expect(decideFromPayload(payload()).kind).toBe('deny')
  })
})
