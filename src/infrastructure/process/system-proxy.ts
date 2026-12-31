/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lookup } from 'node:dns/promises'

/**
 * Whether this machine's own settings (macOS network settings, Windows
 * Internet options, a Linux desktop's proxy panel) send its traffic through a
 * proxy or a configuration script.
 *
 * A browser follows those settings by itself, and the script form can only be
 * read by one. The answer is a yes or no: a caller about to give the browser a
 * proxy of its own does not, on a machine where that would cut it off.
 */

/** Run a system command and read what it prints; empty when it is missing or fails. */
export type ReadCommand = (argv: readonly string[]) => Promise<string>

/** How long one command, or the lookup of the automatic-configuration host, may take. */
const READ_TIMEOUT_MS = 3000

const readCommand: ReadCommand = async (argv) => {
  try {
    const child = Bun.spawn([...argv], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: READ_TIMEOUT_MS,
      windowsHide: true,
    })
    return await new Response(child.stdout).text()
  } catch {
    // The command is not on this machine: its settings are not in use either.
    return ''
  }
}

/** Whether the network answers `wpad`, the host Windows asks for its proxy script by default. */
const wpadAnswers = async (): Promise<boolean> => {
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const late = new Promise<boolean>((resolve) => {
    timer.id = setTimeout(() => resolve(false), READ_TIMEOUT_MS)
  })
  const answered = lookup('wpad').then(
    () => true,
    () => false
  )
  return Promise.race([answered, late]).finally(() => clearTimeout(timer.id))
}

const MAC_PROXY =
  /\b(?:HTTPEnable|HTTPSEnable|SOCKSEnable|ProxyAutoConfigEnable|ProxyAutoDiscoveryEnable) : 1\b/

const WINDOWS_PROXY = /\bProxyEnable\s+REG_DWORD\s+0x1\b|\bAutoConfigURL\s+REG_SZ\s+\S/

const INTERNET_SETTINGS = String.raw`Software\Microsoft\Windows\CurrentVersion\Internet Settings`

/** The proxy panel of each Linux desktop, and what it prints when one is set. */
const LINUX_PANELS: readonly { readonly argv: readonly string[]; readonly set: RegExp }[] = [
  { argv: ['gsettings', 'get', 'org.gnome.system.proxy', 'mode'], set: /manual|auto/ },
  ...['kreadconfig6', 'kreadconfig5'].map((command) => ({
    argv: [command, '--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', 'ProxyType'],
    set: /^\s*[1-4]\b/,
  })),
]

/** Whether the process runs in a desktop session, the only place a panel sets a proxy. */
const isDesktopSession = (env: Readonly<Record<string, string | undefined>>): boolean =>
  (env['XDG_CURRENT_DESKTOP'] ?? env['DESKTOP_SESSION'] ?? '') !== ''

/** Whether the machine's own settings name a proxy. `read` and `wpad` are injected for tests. */
export const hasSystemProxy = async (
  platform: string = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  read: ReadCommand = readCommand,
  wpad: () => Promise<boolean> = wpadAnswers
): Promise<boolean> => {
  if (platform === 'darwin') return MAC_PROXY.test(await read(['/usr/sbin/scutil', '--proxy']))
  if (platform === 'win32') {
    const hives = await Promise.all(
      ['HKCU', 'HKLM'].map((hive) => read(['reg', 'query', `${hive}\\${INTERNET_SETTINGS}`]))
    )
    return hives.some((settings) => WINDOWS_PROXY.test(settings)) || wpad()
  }
  // No desktop session, no panel: a server's proxy is in its environment.
  if (!isDesktopSession(env)) return false
  const panels = await Promise.all(
    LINUX_PANELS.map(async ({ argv, set }) => set.test(await read(argv)))
  )
  return panels.includes(true)
}
