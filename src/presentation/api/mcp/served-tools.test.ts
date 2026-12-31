/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { serveToolCatalog } from './served-tools'
import { compileEveryServableTool, compileToolCatalog } from './tool-catalog'
import type { CompiledTool } from './tool-compiler'
import type { App } from '@/domain/models/app'
import type { ResolvedMcpEnvConfig } from '@/domain/models/process-env/mcp'

const app = { name: 'crm' } as unknown as App

/** A tool carrying nothing but its name. */
const toolNamed = (name: string): CompiledTool => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true },
})

describe('serveToolCatalog', () => {
  test('refuses two full names served under one name among every tool the instance could serve', () => {
    // `crm_notes.v2_status` and `crm_notes_v2_status` are both served as
    // `crm_notes_v2_status`; only the second is compiled at this boot.
    const thisBoot = [toolNamed('crm_notes_v2_status')]
    const servable = [...thisBoot, toolNamed('crm_notes.v2_status')]
    expect(() => serveToolCatalog(app, thisBoot, servable)).toThrow(
      /'crm_notes_v2_status' and 'crm_notes\.v2_status' are both served as 'crm_notes_v2_status'/
    )
  })

  test('serves this boot alone when every servable name is unique', () => {
    const thisBoot = [toolNamed('crm_notes_status')]
    const served = serveToolCatalog(app, thisBoot, [...thisBoot, toolNamed('crm_other_status')])
    expect(served.tools.map((tool) => tool.name)).toEqual(['crm_notes_status'])
    expect(served.names.servedOf('crm_notes_status')).toBe('crm_notes_status')
  })
})

describe('compileEveryServableTool', () => {
  test('compiles the families a switch leaves out at this boot', () => {
    const config = {
      confirmDestructive: true,
      exposeInternals: false,
    } as unknown as ResolvedMcpEnvConfig
    const thisBoot = compileToolCatalog(app, config).map((tool) => tool.name)
    const servable = compileEveryServableTool(app).map((tool) => tool.name)
    expect(thisBoot.some((name) => name.startsWith('crm_system_'))).toBe(false)
    expect(servable.some((name) => name.startsWith('crm_system_'))).toBe(true)
    expect(servable.some((name) => name.startsWith('crm_admin_'))).toBe(true)
    expect(servable).toEqual(expect.arrayContaining(thisBoot))
  })
})
