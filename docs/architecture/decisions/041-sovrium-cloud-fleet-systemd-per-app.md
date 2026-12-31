# ADR 041: Sovrium Cloud Runs a Fleet of Single-App Instances — One systemd Unit per App, Never Tenancy Inside One

**Status**: Proposed. The engine half (D2, D3, D5, D6) has shipped.
**Date**: 2026-10-08
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Native Admin Dashboard as a Read-Only Operational Data Console (ADR-022)](./022-admin-dashboard-operational-data-console.md) — this ADR is its A10, [Sovrium Ships as a Free Desktop App (ADR-036)](./036-desktop-app-local-development-environment.md) — D8 key custody, [The Business Apps Leave the Engine Repository (ADR-038)](./038-business-apps-leave-the-engine-repo.md), [Document Rendering Engines (ADR-040)](./040-document-rendering-engines.md) — the renderer that sizes the memory cap, [Per-app security baseline](../patterns/per-app-security-baseline.md), [Pre-launch security checklist](../patterns/pre-launch-security-checklist.md)

---

> **Scope of this record.** It holds what the engine and its users need: why one process serves one
> app, what the ban on config mutation over HTTP means, and what the binary offers someone who runs
> several apps on one machine.

---

## Context

Several apps can be hosted on one machine: one process per app, a
reverse proxy with wildcard TLS in front, one logical PostgreSQL database and role per app, and
S3-compatible object storage.

Three facts bound the shape before any option is compared.

1. **One process runs one configuration.** `code/runTypescript` runs an author's code to
   isolate failures (`src/application/use-cases/automations/action-handlers/code.ts`), so an app's
   config is inside the trust boundary of the process that runs it. **That alone forces one process
   per app**; and since a deployment serves one app
   as one Better Auth organization, tenancy inside one instance is ruled out as a design.

   > **Superseded in part by [ADR-185](./185-customer-organisations-on-better-auth.md).** The second
   > half of that sentence no longer holds: one app may serve many customer organisations, which are
   > **data** in its one configuration. The first half stands unchanged. Two customers'
   > _configurations_ never share a process, so Cloud still runs one process per app. "Tenancy inside
   > one instance", here and in the title, means several apps in one process.

2. **systemd already provides the unit.** Caps, confinement, restart policy and readiness ordering
   are properties of a unit file. Starting many apps at the same instant overloads a small machine,
   so starts are staggered.
3. **The config-over-HTTP ban stands** (ADR-022 D2, A8, A9; `CLAUDE.md`). A hosting product needs a
   way to put a new config in front of a running app. That way has to be compatible with the ban,
   not an exception to it: D2 says how.

## Decision

### D1 — The unit: one systemd unit per app, capped and confined

Every hosted app is one instance of a systemd template unit running the released `sovrium` binary
against that app's release directory. The settings that matter to anyone who writes such a unit:

| Concern     | Setting                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity    | `DynamicUser=yes` with a `StateDirectory` per app: a distinct UID each; the config sits outside the state directory                             |
| Filesystem  | `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, writes limited to the state directory                                            |
| Privilege   | `NoNewPrivileges=true`, empty `CapabilityBoundingSet`, `RestrictSUIDSGID=true`, `LockPersonality=true`                                          |
| Memory      | `MemoryMax=768M`, `MemoryHigh=640M`: a lower cap throttles the ADR-040 renderer; size on `memory.current` plus headroom, never on `memory.peak` |
| CPU / tasks | `CPUQuota` and `TasksMax` per plan                                                                                                              |
| Network     | deny the cloud provider's link-local metadata addresses                                                                                         |
| Bind        | loopback or a Unix socket only; the reverse proxy is the only public listener                                                                   |
| Starts      | staggered, with an `ExecStartPost` readiness loop on `/api/health` before the unit counts as started                                            |

**Sleep-on-idle is a host composition, not a descriptor handover.** `Bun.serve` takes `port` or
`unix` but no inherited `fd`, so classic socket activation cannot hand the listening socket to the
app. Instead the engine binds a Unix socket (`SOVRIUM_LISTEN_UNIX`) and exits when idle
(`SOVRIUM_IDLE_EXIT_SECONDS`, never while a request is in flight, an automation is running or a cron
is due), and the host fronts each app with a `.socket` unit and `systemd-socket-proxyd`. Two things
were measured: `PartOf=` does not stop the app when the proxy idles out, so the proxy unit stops it in
`ExecStopPost`; and suspending an app means stopping its `.socket` too, since stopping the service
alone does not stick while the socket is active.

The renderer is installed from the Google Chrome deb, never Ubuntu's snap Chromium, which escapes the
unit's cgroup and so its cap.

### D2 — A deploy is a file written by another principal (the ban, made precise)

The ban on config mutation over HTTP is **kept**, and this ADR states it precisely enough to host
apps under it:

> **No app accepts a mutation of its OWN configuration over its OWN HTTP surface.**

A deploy does not do that. A deploy is **a file written into ANOTHER unit's release directory by
ANOTHER principal**, and the target app picks it up through the ordinary boot or watch path, exactly
as it would pick up an edit made by hand. That is the shape
[ADR-022 A8](./022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2)
already authorised for the desktop app: _the tool writes the file, the watcher applies it._ What A8
did across a process boundary on one machine, D2 does across a unit boundary.

Three consequences are part of the ruling, not commentary on it:

- **The receiving app never parses a deploy.** The control plane accepts a bundle as data on its own
  surface, validates it and stores it; it never applies it to itself. The agent on the machine
  writes it into another unit's directory; it never applies it to itself either.
- **The applied artefact is a resolved, validated JSON config** (`project/app.json` in the bundle),
  never TypeScript, so nothing in a deploy executes before the target app's own boot validation.
- **The bundle never travels in a webhook body**, which a trigger would persist with its run.
  `sovrium deploy` uploads the archive to a bucket with the caller's API key, then posts a small
  webhook carrying only the object key and its sha256, on a trigger whose `auth: { type: 'session' }`
  resolves the caller.

ADR-022's amendment log carries an A10 stub that points here; A8's bounded list of surfaces is
unchanged. D2 authorises no `/_admin` surface and no HTTP write tool.

### D3 — The `instance/*` action family, and the gate in front of it

An app that manages other apps drives their units through an automation action family, `instance/*`.
Because these actions reach beyond the app's own process, the gate is layered:

1. **Operator gate.** `SOVRIUM_HOST_ACTIONS=1` must be set in the environment. It is checked **in
   every `instance/*` handler** and **at boot**, where an app declaring `instance/*` without the
   variable is refused.
2. **No code alongside.** An app declaring `instance/*` **and** `code/runTypescript` is refused at
   boot (Context fact 1).
3. **Never an agent tool.** `instance/*` is never added to the agent tool list; a test asserts its
   absence.
4. **Only the slug reaches argv.** It is validated against a strict pattern and is the only
   caller-supplied value that ever reaches a command line.
5. **A subprocess, timed.** systemd is driven by `systemctl` through a process port with a timeout
   and a capped output, not a D-Bus client library.
6. **polkit, scoped.** The agent's user may `start`, `stop` and `restart` the app units and nothing
   else, through a polkit rule keyed on the unit name **and** the verb. On polkit 124, `enable`,
   `mask`, `daemon-reload`, `kill`, `set-property`, `systemd-run` and every other unit are denied.
   No `sudoers` fallback is needed.

`apply` verifies the bundle before writing a release, and `health` probes loopback only, never
through the outbound-URL validator.

### D4 — A hosting platform is itself made of Sovrium apps

The control plane and the agent on each machine are two ordinary Sovrium apps, on a **released**
binary. The control plane never runs on a machine that hosts customer apps. The agent **pulls** its
desired state and
reconciles local units; a poke may ask it to look again sooner, but carries no command.

### D5 — Everything the fleet needs from the binary is free

Per [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1, nothing that runs on an
operator's machine is gated. The unit-friendly listener, health and readiness, limits, idle exit, the
`instance/*` family, `sovrium bundle`, `sovrium login` and `sovrium deploy` all ship in the public
binary and work against any compatible control plane. **Only Sovrium's own control plane is
private**: Sovrium-run compute, which is what ADR-020 D3 sells.

**Login holds a key, never a session.** The device-authorization answer is a raw session token and
Sovrium deliberately has no bearer-session plugin, so the CLI does not redeem it. A Sovrium endpoint,
`POST /api/auth/device/api-key`, redeems the approved device code server-side and mints an API key
for that user, returned once; the plain token path is refused for the CLI's client. The CLI stores
only the key (mode 0600) and sends it as `x-api-key`.

### D6 — Signed artefacts, with one custody model

- **One primitive.** Ed25519 through `node:crypto` `sign`/`verify(null, …)`, which works under
  `bun run` and in the compiled binary. No dependency is added.
- **Bundles** carry a detached **Ed25519** signature over their manifest, made by the control plane
  and verified before a release is written, against `SOVRIUM_BUNDLE_PUBLIC_KEYS=<id>:<base64>[,…]`.
- **Release archives** carry a detached Ed25519 `.sig` made in CI. The private key's custody
  follows [ADR-036](./036-desktop-app-local-development-environment.md) D8: a CI secret plus an
  offline copy, because a lost key strands every installed copy. The public keys are embedded in the
  binary; rotation embeds N+1 in release N and signs with it from N+1, keeping N verifiable until
  N+2. `sovrium update` checks the signature beside the sha256, which alone proves integrity against
  the same origin, not authorship, and fails closed (`src/cli/commands/update-verify.ts`).

### D7 — One database and one role per app; the machine stays stateless

Every hosted app gets one database, one role and one object-storage prefix, so a machine holds no
customer data that is not reproducible. How they are provisioned is a hosting choice, not the
engine's.

### D8 — One release carries the engine half

Everything the binary needs for the fleet lands on `main` first and ships in **one** `release:` cut.
The apps that use it bump their pin afterwards, one change-set each.

## Consequences

**Positive**

- **One trust boundary per app.** A config, including any code it carries, can only ever reach its
  own process, its own state directory and its own database role.
- **The ban survives hosting.** D2 lets a hosted product redeploy apps without any app gaining a
  config-write surface, and gives a future reviewer one sentence to test a proposal against.
- **Self-hosters get the same tooling.** Everything in D5 works for an operator who runs their own
  fleet, which is what ADR-020 promises.

**Negative / trade-offs**

- **Memory is paid per app.** Each app is a process of its own, where
  in-process tenancy would share it. Sleep-on-idle is the lever, not tenancy.
- **Apps on one machine share its kernel**, and the agent starts and stops their units: D3's
  six layers bound it, and none of them is optional.

## Alternatives considered

1. **In-process multi-tenancy** (many apps, one process). Rejected: one process runs one
   configuration (Context fact 1), and the engine models one app per deployment. Tenancy would mean a
   rewrite of authorisation, storage and every cache, to save the per-process memory D1 caps instead.
   (2026-12-23: still rejected. [ADR-185](./185-customer-organisations-on-better-auth.md) is the other case, one app serving many
   customer organisations.)
2. **A private fork of the engine for Cloud.** Rejected: ADR-020 D1 makes the fleet behaviour free,
   and a fork would ship a different binary to paying customers than to self-hosters.
3. **A container platform, one container per app.** Rejected on the price per app.
4. **Docker or Kubernetes as a requirement.** Rejected: systemd already gives the caps, the
   confinement and the restart policy, and a container runtime adds a daemon, an image pipeline and a
   second isolation model to operate for no capability the unit lacks.
5. **A D-Bus client library instead of `systemctl`.** Rejected: the polkit action is the same either
   way, and a subprocess through a timed, killable port is one well-understood dependency fewer.
6. **Socket activation by fd adoption.** Rejected: `Bun.serve` cannot adopt an inherited fd; the
   socket proxy in D1 reaches the same behaviour without it.

## Review

Review by **2027-04-08**, or earlier at any proposal to run two apps in one process, or for an app to
accept its own config over HTTP.

## References

- `src/application/use-cases/automations/action-handlers/code.ts` — the sandbox's own statement of what it is not
- `src/cli/commands/update-verify.ts` — the sha256 and signature checks
- `src/domain/models/app/automations/actions/instance-actions.docs.md` — the `instance/*` family, for its users
- `src/cli/commands/env-vars-hosting-fleet.docs.md` — the variables of D1 and D3
- [ADR-022 A8](./022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) — "the tool writes the file, the watcher applies it"
