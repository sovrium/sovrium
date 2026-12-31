/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `ready` job of `.github/workflows/issue-triage.yml`: the label
 * `status:ready` stays only when the maintainer applied it.
 *
 * The step's script is taken from the YAML and run under bash with `gh` stubbed
 * on PATH, so what is asserted is the text GitHub executes. The stub answers as
 * the API does: a role is reported as one of four permissions, and an account
 * GitHub cannot resolve is an error with its body on stdout.
 */

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { READY_LABEL } from './check-ready-issue'

/**
 * Every test here runs the workflow step in a real shell.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

interface Job {
  readonly if?: string
  readonly permissions?: Readonly<Record<string, string>>
  readonly env?: Readonly<Record<string, string>>
  readonly steps: readonly { readonly run?: string }[]
}

const WORKFLOW = join(import.meta.dir, '../../.github/workflows/issue-triage.yml')
const workflow = Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8')) as {
  readonly on: { readonly issues: { readonly types: readonly string[] } }
  readonly jobs: Readonly<Record<'triage' | 'ready', Job>>
}

const scratch: string[] = []

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Every call is one line of `calls`; `api` answers the two reads of the step. */
const GH = `
printf '%s\\n' "$*" >> "$CALLS"
case "$2" in
  repos/sovrium/sovrium/collaborators/an-account/permission)
    if [ "$PERMISSION" = unknown ]; then echo '{"message":"Not Found"}'; exit 1; fi
    echo "$PERMISSION" ;;
  repos/sovrium/sovrium/issues/12/comments) echo "$ALREADY" ;;
esac
`

const label = (permission: string, already = '0') => {
  const cwd = mkdtempSync(join(tmpdir(), 'sovrium-issue-triage-'))
  scratch.push(cwd)
  writeFileSync(join(cwd, 'gh'), `#!/usr/bin/env bash\n${GH}`)
  chmodSync(join(cwd, 'gh'), 0o755)
  const calls = join(cwd, 'calls')
  const { exitCode } = Bun.spawnSync(['bash', '-e', '-c', workflow.jobs.ready.steps[0]!.run!], {
    cwd,
    env: {
      PATH: `${cwd}:${process.env['PATH'] ?? ''}`,
      REPO: 'sovrium/sovrium',
      NUMBER: '12',
      LABELLER: 'an-account',
      CALLS: calls,
      PERMISSION: permission,
      ALREADY: already,
    },
  })
  const comment = join(cwd, 'ready.md')
  return {
    exitCode,
    writes: readFileSync(calls, 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('issue ')),
    comment: existsSync(comment) ? readFileSync(comment, 'utf8') : '',
  }
}

const REMOVED =
  'issue edit 12 --repo sovrium/sovrium --remove-label status:ready --add-label status:needs-triage'

describe('status:ready stays only when the maintainer applied it', () => {
  test('the maintainer keeps the label, and nothing is written', () => {
    expect(label('admin')).toEqual({ exitCode: 0, writes: [], comment: '' })
  })

  // `read` is what the API answers for the triage role, `write` for maintain.
  test.each(['write', 'read', 'none', 'unknown'])(
    'the permission %s loses the label, with the reason',
    (permission) => {
      const { exitCode, writes, comment } = label(permission)
      expect(exitCode).toBe(0)
      expect(writes).toEqual([
        REMOVED,
        'issue comment 12 --repo sovrium/sovrium --body-file ready.md',
      ])
      expect(comment).toContain('only the maintainer applies it')
    }
  )

  test('the reason is said once, the label is removed every time', () => {
    expect(label('read', '1').writes).toEqual([REMOVED])
  })

  test('the job runs on this label and on no other, as the account that applied it', () => {
    const { ready, triage } = workflow.jobs
    expect(workflow.on.issues.types).toContain('labeled')
    expect(ready.if).toBe(
      `github.event_name == 'issues' && github.event.action == 'labeled' && github.event.label.name == '${READY_LABEL}'`
    )
    expect(ready.env?.['LABELLER']).toBe('${{ github.event.sender.login }}')
    expect(ready.permissions).toEqual({ issues: 'write' })
    expect(triage.if).toContain("github.event.action != 'labeled'")
  })
})
