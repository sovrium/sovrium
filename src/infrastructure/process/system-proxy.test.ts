/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasSystemProxy, type ReadCommand } from './system-proxy'

const never = async (): Promise<boolean> => false

/** A machine whose commands print what `outputs` gives, by a word of the command line. */
const machine =
  (outputs: Readonly<Record<string, string>>): ReadCommand =>
  async (argv) =>
    Object.entries(outputs).find(([word]) => argv.join(' ').includes(word))?.[1] ?? ''

const onMac = (settings: string) =>
  hasSystemProxy('darwin', {}, machine({ scutil: settings }), never)
const onWindows = (outputs: Readonly<Record<string, string>>, wpad = never) =>
  hasSystemProxy('win32', {}, machine(outputs), wpad)
const onLinux = (env: Record<string, string>, outputs: Readonly<Record<string, string>>) =>
  hasSystemProxy('linux', env, machine(outputs), never)

describe('the proxy of the machine’s own settings', () => {
  test('macOS: a proxy or a configuration script counts, exceptions alone do not', async () => {
    expect(
      await onMac('<dictionary> {\n  ExceptionsList : <array> {\n    0 : *.local\n  }\n}')
    ).toBe(false)
    expect(await onMac('  HTTPEnable : 0\n  HTTPSEnable : 0\n  ProxyAutoConfigEnable : 0')).toBe(
      false
    )
    expect(await onMac('  HTTPSEnable : 1\n  HTTPSProxy : proxy.corp')).toBe(true)
    expect(await onMac('  SOCKSEnable : 1')).toBe(true)
    expect(await onMac('  ProxyAutoConfigEnable : 1')).toBe(true)
  })

  test('Windows: a proxy, a script, or a network that answers for one', async () => {
    expect(await onWindows({ HKCU: '    ProxyEnable    REG_DWORD    0x0' })).toBe(false)
    expect(await onWindows({ HKCU: '    ProxyEnable    REG_DWORD    0x1' })).toBe(true)
    expect(await onWindows({ HKLM: '    ProxyEnable    REG_DWORD    0x1' })).toBe(true)
    expect(
      await onWindows({ HKCU: '    AutoConfigURL    REG_SZ    http://proxy.corp/p.pac' })
    ).toBe(true)
    expect(await onWindows({}, async () => true)).toBe(true)
  })

  test('Linux: a desktop panel, asked only in a desktop session', async () => {
    const gnome = { XDG_CURRENT_DESKTOP: 'GNOME' }
    expect(await onLinux(gnome, { gsettings: "'none'\n" })).toBe(false)
    expect(await onLinux(gnome, { gsettings: "'manual'\n" })).toBe(true)
    expect(await onLinux(gnome, { gsettings: "'auto'\n" })).toBe(true)
    expect(await onLinux({ XDG_CURRENT_DESKTOP: 'KDE' }, { kreadconfig6: '1\n' })).toBe(true)
    expect(await onLinux({ XDG_CURRENT_DESKTOP: 'KDE' }, { kreadconfig5: '0\n' })).toBe(false)
    expect(await onLinux({}, { gsettings: "'manual'\n" })).toBe(false)
  })

  test('a command this machine does not have reads as no proxy', async () => {
    expect(await hasSystemProxy('linux', { XDG_CURRENT_DESKTOP: 'none' }, undefined, never)).toBe(
      false
    )
  })
})
