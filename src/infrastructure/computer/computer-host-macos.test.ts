/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CAFFEINATE_PATH,
  caffeinateArgv,
  isOnline,
  LP_PATH,
  lpArgv,
  lpFailure,
  parsePmsetBattery,
  PMSET_ARGV,
} from './computer-host-macos'

describe('caffeinateArgv', () => {
  test('holds idle sleep off by absolute path, bounded by the cap and tied to the engine', () => {
    expect(caffeinateArgv(14_400_000, 4242)).toEqual([
      CAFFEINATE_PATH,
      '-i',
      '-t',
      '14400',
      '-w',
      '4242',
    ])
    expect(CAFFEINATE_PATH.startsWith('/')).toBe(true)
  })

  test('never asks for less than one second, rounding a part second up', () => {
    expect(caffeinateArgv(1500, 1)[3]).toBe('2')
    expect(caffeinateArgv(0, 1)[3]).toBe('1')
  })

  test('builds every argument from numbers, so none can start with a dash', () => {
    const argv = caffeinateArgv(60_000, 77)
    expect(argv.filter((arg) => arg.startsWith('-'))).toEqual(['-i', '-t', '-w'])
    expect(argv).toHaveLength(6)
  })
})

describe('lpArgv', () => {
  test('queues on the default printer by absolute path, the copies in one job, no file named', () => {
    expect(lpArgv(2)).toEqual([LP_PATH, '-n', '2'])
    expect(LP_PATH.startsWith('/')).toBe(true)
  })

  test('builds its one value from a number, never below one copy', () => {
    expect(lpArgv(0)).toEqual([LP_PATH, '-n', '1'])
    expect(lpArgv(3.7)).toEqual([LP_PATH, '-n', '3'])
  })
})

describe('lpFailure', () => {
  test('says there is no default printer when the queue has none', () => {
    const failure = lpFailure('lp: Error - No default destination.\n', 1)
    expect(failure.code).toBe('computer_unsupported')
    expect(failure.message).toContain('no default printer')
  })

  test('is unavailable for any other refusal', () => {
    expect(lpFailure('lp: Unable to print', 1).code).toBe('computer_unavailable')
  })
})

describe('parsePmsetBattery', () => {
  test('reads a laptop on mains with its level, as this Mac reports it', () => {
    const text =
      "Now drawing from 'AC Power'\n -InternalBattery-0 (id=23855203)\t100%; charged; 0:00 remaining present: true\n"
    expect(parsePmsetBattery(text)).toEqual({ source: 'mains', batteryPercent: 100 })
  })

  test('reads a laptop on battery', () => {
    const text =
      "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t64%; discharging; 3:12 remaining present: true\n"
    expect(parsePmsetBattery(text)).toEqual({ source: 'battery', batteryPercent: 64 })
  })

  test('gives no level for a Mac with no battery, and no source it cannot name', () => {
    expect(parsePmsetBattery("Now drawing from 'AC Power'\n")).toEqual({ source: 'mains' })
    expect(parsePmsetBattery("Now drawing from 'UPS Power'\n")).toEqual({})
    expect(parsePmsetBattery('')).toEqual({})
  })

  test('reads the power state by absolute path, with fixed arguments', () => {
    expect(PMSET_ARGV).toEqual(['/usr/bin/pmset', '-g', 'batt'])
  })
})

/** A network interface address as the system lists it. */
const interfaceAddress = (family: 'IPv4' | 'IPv6', value: string, internal = false) => ({
  address: value,
  netmask: '',
  family,
  mac: '',
  internal,
  cidr: null,
  scopeid: 0,
})

describe('isOnline', () => {
  test('is online with an address a network gave', () => {
    expect(isOnline({ en0: [interfaceAddress('IPv4', '192.168.1.20')] })).toBe(true)
  })

  test('is offline with loopback and self-assigned addresses only', () => {
    expect(
      isOnline({
        lo0: [interfaceAddress('IPv4', '127.0.0.1', true), interfaceAddress('IPv6', '::1', true)],
        en0: [interfaceAddress('IPv4', '169.254.3.4'), interfaceAddress('IPv6', 'fe80::1')],
        awdl0: undefined,
      })
    ).toBe(false)
  })
})
