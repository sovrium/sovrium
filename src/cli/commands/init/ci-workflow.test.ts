/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CI_WORKFLOW_PATHS, ciForgeOf, ciWorkflowText, type CiForge } from './ci-workflow'

const FORGES = Object.keys(CI_WORKFLOW_PATHS) as readonly CiForge[]
const inputs = { configFile: 'app.yaml', version: '1.2.3' }

describe('ciWorkflowText', () => {
  test.each(FORGES)('%p validates, previews, deploys and removes a branch preview', (forge) => {
    const text = ciWorkflowText(forge, inputs)
    expect(text).toContain('sovrium validate app.yaml')
    expect(text).toContain('sovrium deploy --ci app.yaml')
    expect(text).toContain('sovrium preview --branch')
    expect(text).toContain('--delete --ci')
    // The pinned release: the installer's version, or GitLab's image tag.
    expect(text).toContain(forge === 'gitlab' ? 'ghcr.io/sovrium/sovrium:1.2.3' : '--version 1.2.3')
  })

  test.each(['github', 'forgejo'] as const)(
    '%p hands each key to its one step and pins every action by commit',
    (forge) => {
      const text = ciWorkflowText(forge, inputs)
      // No key at workflow or job level: each sits in the env of one step.
      text
        .split('\n')
        .filter((line) => /SOVRIUM_(PREVIEW_)?API_KEY:/.test(line))
        .forEach((line) => expect(line.length - line.trimStart().length).toBe(10))
      expect(text).toContain('${{ secrets.SOVRIUM_PREVIEW_API_KEY }}')
      text
        .split('\n')
        .filter((line) => /\buses:/.test(line))
        .forEach((line) => expect(line).toMatch(/@[0-9a-f]{40}\b/))
    }
  )

  test.each(FORGES)('%p names the key by its secret only, never a value', (forge) => {
    const text = ciWorkflowText(forge, inputs)
    expect(text).not.toMatch(/SOVRIUM_API_KEY:\s*['"]?[A-Za-z0-9_]{8,}['"]?\s*$/m)
    if (forge !== 'gitlab') expect(text).toContain('${{ secrets.SOVRIUM_API_KEY }}')
  })

  test('passes a branch name to the shell through a variable, never pasted into the script', () => {
    const text = ciWorkflowText('github', inputs)
    expect(text).not.toContain('--branch ${{')
    expect(text).toContain('--branch "$BRANCH"')
  })
})

describe('ciForgeOf', () => {
  test('accepts the three forges', () => {
    expect(FORGES.map((forge) => ciForgeOf(forge))).toEqual(['github', 'forgejo', 'gitlab'])
  })

  test('refuses another forge, naming the three', () => {
    expect(() => ciForgeOf('bitbucket')).toThrow()
    try {
      ciForgeOf('bitbucket')
    } catch (refusal) {
      const text = JSON.stringify(refusal)
      for (const forge of FORGES) expect(text).toContain(forge)
    }
  })
})
