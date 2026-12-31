/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decideFromPayload, decideWaitLoop } from './enforce-no-wait-loop'

describe('wait loops are denied', () => {
  test.each([
    // A loop over a log or output file.
    'until grep -q "^EXIT" /tmp/run.log; do sleep 15; done',
    `until rg -q "passed|failed" /private/tmp/tasks/abc.output 2>/dev/null; do sleep 10; done; tail -5 /private/tmp/tasks/abc.output`,
    // The same loop on other targets.
    'while ! curl -sf localhost:3000/api/health; do sleep 2; done',
    'while pgrep -f check-quality >/dev/null; do sleep 30; done',
    'while true; do test -f done.flag && break; sleep 5; done',
    'until [ -s out.txt ]; do sleep 1; done',
    'cd /x && until test -e y; do sleep 3; done && echo ok',
    'until\n  grep -q EXIT log\ndo\n  sleep 15\ndone',
    'until grep -q EXIT log; do caffeinate -i sleep 15; done',
    // Hidden behind a shell or eval.
    `bash -c 'until grep -q EXIT log; do sleep 15; done'`,
    `zsh -c "while ! test -f f; do sleep 1; done"`,
    `eval 'until grep -q EXIT log; do sleep 15; done'`,
    `eval "until grep -q EXIT log;" "do sleep 15; done"`,
    `bash <<'EOF'\nuntil grep -q EXIT log; do\n  sleep 15\ndone\nEOF`,
  ])('%s', (command) => {
    const decision = decideWaitLoop(command)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('--wait')
    expect(decision.reason).toContain('foreground')
    expect(decision.reason).toContain('background task')
  })
})

describe('everything else is allowed', () => {
  test.each([
    'for i in $(seq 1 30); do curl -sf localhost:3000/api/health && break; sleep 1; done',
    'for i in 1 2 3; do sleep 1; done',
    'bun run quality --wait',
    'caffeinate -i bun run quality --wait',
    'bun test:e2e:domain tables/views --wait',
    'bun run scripts/dev/e2e-run.ts --suggest',
    'bash scripts/dev/analyze-review-video.sh reviews/x',
    './scripts/release/release.ts --dry-run',
    'sleep 5',
    'git diff --name-only | while read -r f; do echo "$f"; done',
    'rg -n "until .* sleep" docs',
    'git commit -m "ban until … sleep loops"',
    `git commit -F- <<'EOF'\nuntil grep -q x; do sleep 1; done\nEOF`,
    // Unreadable, or dynamic: not caught (fail open).
    'eval "$WAIT_CMD"',
    `until grep -q "unterminated; do sleep 1; done`,
  ])('%s', (command) => {
    expect(decideWaitLoop(command).kind).toBe('allow')
  })
})

describe('payload', () => {
  test('a Bash payload is decided on its command', () => {
    const payload = {
      tool_name: 'Bash',
      tool_input: { command: 'until grep -q EXIT log; do sleep 15; done' },
    }
    expect(decideFromPayload(payload).kind).toBe('deny')
  })

  test('another tool, or no command, is allowed', () => {
    expect(decideFromPayload({ tool_name: 'Read', tool_input: {} }).kind).toBe('allow')
    expect(decideFromPayload({ tool_name: 'Bash', tool_input: {} }).kind).toBe('allow')
  })
})
