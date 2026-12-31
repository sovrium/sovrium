/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildProbeTargets,
  classifyProbeResult,
  PROBE_MARKER_HEADER,
  runTelemetryProbes,
  type ProbeOutcome,
  type ProbeTarget,
} from './telemetry-probe'
import type { TelemetryConfig } from '@/domain/models/process-env/telemetry/telemetry'
import type { FetchLike } from '@/infrastructure/egress/with-fetch-timeout'

const tracesTarget = {
  envVar: 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  url: 'http://collector.test/v1/traces',
  noun: 'spans',
}

const status = (code: number): ProbeOutcome => ({ kind: 'status', status: code })

/** A stub transport plus the WARN lines it produced. */
const collectingDeps = (fetchImpl: FetchLike) => {
  const lines: string[] = []
  return {
    lines,
    deps: {
      fetchImpl,
      log: (message: string) => {
        lines.push(message)
      },
      timeoutMs: 50,
    },
  }
}

describe('classifyProbeResult (the classification table)', () => {
  // The two statuses that mean "there is no route here": a collector that
  // mounts no `/v1/traces` answers 404, and every span sent to it is lost.
  test.each([404, 405])('warns on %i — the route is not mounted', (code) => {
    const verdict = classifyProbeResult(tracesTarget, status(code))
    expect(verdict.level).toBe('warn')
    if (verdict.level !== 'warn') return
    expect(verdict.message).toContain('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
    expect(verdict.message).toContain('http://collector.test/v1/traces')
    expect(verdict.message).toContain(String(code))
    expect(verdict.message).toContain('spans')
  })

  test.each([401, 403])('warns on %i — reachable, credentials refused', (code) => {
    const verdict = classifyProbeResult(tracesTarget, status(code))
    expect(verdict.level).toBe('warn')
    if (verdict.level !== 'warn') return
    expect(verdict.message).toContain('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
    expect(verdict.message).toContain('credentials')
    expect(verdict.message).toContain(String(code))
  })

  // A route that answers at all is a route that exists. 400 and 413 are the
  // receiver judging THIS probe body; 429 is backpressure. None of the three
  // says anything about the operator's configuration, so none of them warns —
  // a boot line that fires on a healthy deployment trains operators to skip it.
  test.each([200, 202, 204, 400, 413, 429])('stays silent on %i — the route exists', (code) => {
    expect(classifyProbeResult(tracesTarget, status(code)).level).toBe('silent')
  })

  test('warns when the host cannot be reached at all', () => {
    const verdict = classifyProbeResult(tracesTarget, {
      kind: 'unreachable',
      detail: 'The operation timed out.',
    })
    expect(verdict.level).toBe('warn')
    if (verdict.level !== 'warn') return
    expect(verdict.message).toContain('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
    expect(verdict.message).toContain('The operation timed out.')
  })

  test('names the signal-specific variable, not a generic "export failed"', () => {
    // Three OTLP endpoints can be armed at once. A warning that does not say
    // WHICH one is wrong leaves the operator to bisect their own environment.
    const logs = classifyProbeResult(
      { envVar: 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', url: 'http://x/v1/logs', noun: 'log records' },
      status(404)
    )
    expect(logs.level === 'warn' && logs.message).toContain('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')
    expect(logs.level === 'warn' && logs.message).not.toContain('TRACES')
  })
})

describe('buildProbeTargets', () => {
  const otlpSignal = {
    endpoint: '',
    serviceName: 'svc',
    environment: 'production',
    headers: {},
    host: 'collector.test',
  }

  /** An armed error-reporting signal — the one destination that is NOT probed. */
  const errorReporting = {
    dsn: {
      scheme: 'https',
      publicKey: 'testkey',
      host: 'errors.test',
      projectId: '1',
      envelopeUrl: 'https://errors.test/api/1/envelope/',
    },
    environment: 'production',
  }

  test('probes nothing when no signal is armed', () => {
    expect(buildProbeTargets({}, {})).toHaveLength(0)
  })

  test('names the override variable when it supplied the logs endpoint', () => {
    const config: TelemetryConfig = {
      logExport: { ...otlpSignal, endpoint: 'http://collector.test/v1/logs' },
    }
    const [target] = buildProbeTargets(config, {
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://collector.test/v1/logs',
    })
    expect(target?.envVar).toBe('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')
  })

  test('names the base variable when the endpoint was derived from it', () => {
    // Sending the operator to edit `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` when that
    // variable is unset is worse than saying nothing: it points at a knob that
    // is not in play.
    const config: TelemetryConfig = {
      logExport: { ...otlpSignal, endpoint: 'http://collector.test/v1/logs' },
    }
    const [target] = buildProbeTargets(config, {
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.test',
    })
    expect(target?.envVar).toBe('OTEL_EXPORTER_OTLP_ENDPOINT')
  })

  test('probes the traces endpoint under its own gate', () => {
    const config: TelemetryConfig = {
      traces: {
        endpoint: 'http://collector.test/v1/traces',
        serviceName: 'svc',
        environment: 'production',
        headers: {},
        sampler: 'always_on',
        sampleRatio: 1,
      },
    }
    const [target] = buildProbeTargets(config, {})
    expect(target?.envVar).toBe('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
    expect(target?.body).toBe('{"resourceSpans":[]}')
    expect(target?.noun).toBe('spans')
  })

  // Probing the envelope endpoint would file a real, malformed event into the
  // operator's own error store on EVERY boot. Every OTLP probe posts an empty
  // batch and stores nothing; the envelope endpoint has no such empty form, and
  // it already reports its own failures through `sendEnvelope`'s non-2xx
  // warning. Arming errorReporting must probe nothing.
  test('never probes the error-reporting envelope endpoint', () => {
    const armedEverywhere: TelemetryConfig = {
      errorReporting,
      logExport: { ...otlpSignal, endpoint: 'http://collector.test/v1/logs' },
    }
    const urls = buildProbeTargets(armedEverywhere, {}).map((t) => t.url)
    expect(urls).not.toContain(errorReporting.dsn.envelopeUrl)
    expect(urls).toEqual(['http://collector.test/v1/logs'])
  })

  test('probes nothing when error reporting is the ONLY armed signal', () => {
    expect(buildProbeTargets({ errorReporting }, {})).toHaveLength(0)
  })

  // The collector-side half of the contract lives in `specs/fixtures/telemetry.ts`,
  // which drops any request carrying this header. A target built without it would
  // be recorded as an export and counted by specs asserting on real traffic.
  test('marks every built target as a probe', () => {
    const config: TelemetryConfig = {
      errorReporting,
      logExport: { ...otlpSignal, endpoint: 'http://collector.test/v1/logs' },
      metricsExport: {
        ...otlpSignal,
        endpoint: 'http://collector.test/v1/metrics',
        exportIntervalMs: 60_000,
      },
      traces: {
        endpoint: 'http://collector.test/v1/traces',
        serviceName: 'svc',
        environment: 'production',
        headers: {},
        sampler: 'always_on',
        sampleRatio: 1,
      },
    }
    const targets = buildProbeTargets(config, {})
    expect(targets).toHaveLength(3)
    for (const target of targets) {
      expect(target.headers[PROBE_MARKER_HEADER]).toBe('1')
    }
  })

  test('a configured header cannot unmark a probe request', () => {
    // Headers come from operator-controlled env (`OTEL_EXPORTER_OTLP_HEADERS`),
    // so the marker is merged LAST and cannot be overridden into silence.
    const config: TelemetryConfig = {
      logExport: {
        ...otlpSignal,
        endpoint: 'http://collector.test/v1/logs',
        headers: { [PROBE_MARKER_HEADER]: 'nope' },
      },
    }
    const [target] = buildProbeTargets(config, {})
    expect(target?.headers[PROBE_MARKER_HEADER]).toBe('1')
  })
})

describe('runTelemetryProbes', () => {
  const target: ProbeTarget = {
    ...tracesTarget,
    headers: { 'content-type': 'application/json' },
    body: '{"resourceSpans":[]}',
  }

  test('logs the warning when the endpoint answers 404', async () => {
    const { lines, deps } = collectingDeps(async () => new Response('', { status: 404 }))
    await runTelemetryProbes([target], deps)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
  })

  test('logs nothing when the endpoint accepts the probe', async () => {
    const { lines, deps } = collectingDeps(async () => new Response('', { status: 200 }))
    await runTelemetryProbes([target], deps)
    expect(lines).toHaveLength(0)
  })

  test('warns when the endpoint never answers, once the deadline passes', async () => {
    const { lines, deps } = collectingDeps(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('timed out')))
        })
    )
    await runTelemetryProbes([target], deps)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('could not be reached')
  })

  test('resolves — never rejects — when the fetch itself throws', async () => {
    const { lines, deps } = collectingDeps(async () => {
      throw new Error('ECONNREFUSED')
    })
    await runTelemetryProbes([target], deps)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('ECONNREFUSED')
  })
})
