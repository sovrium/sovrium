# Sovrium Admin — Vision

> **Canonical vision for the Sovrium Admin business app.** This is the app-level source of truth
> that feeds the user stories in this directory and the E2E specs under `specs/admin/console/`. It
> is the per-app distillation of the company vision in
> [`docs/vision/VISION.md`](../../../../vision/VISION.md), anchored to the two-surface
> configuration-as-code model and to the operator half of it.
>
> This document answers **why / who / scope**. For the **live what + status** see [§27b of
> `FEATURES.md`](../../../FEATURES.md#27b-operator-console--rendered-surfaces); for per-flow
> acceptance criteria see the sibling `*.md` files; for the running behaviour see `src/admin/app.ts`
> and `src/admin/config/`.
>
> **Grounding.** This vision is a distillation of decisions already written
> down:
> [ADR-022](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) (the
> console is a read-only operational data console, never a config editor),
> [ADR-033](../../../../architecture/decisions/033-apps-admin-first-class-embedded-app.md) (the
> console is `src/admin/`, embedded and mounted by default, D1–D4),
> [ADR-024](../../../../architecture/decisions/024-restraint-as-the-design-default.md) (restraint as
> the design default, superseded by
> [ADR-045](../../../../architecture/decisions/045-shadcn-as-the-design-system.md): shadcn/ui is the
> design system). Where this file and one of those disagree, the ADR wins and this file is wrong.
>
> **The product record is [`docs/vision/VISION.md`](../../../../vision/VISION.md).** The one
> business claim below, that the config-EDITING plane belongs to paid Cloud and never to the
> self-hosted binary, is taken from VISION §5 and from
> [ADR-020](../../../../architecture/decisions/020-monetization-free-selfhost-paid-hosting.md) D1
> and D3. It changes only after VISION.md or ADR-020 does.

---

## 1. What this app is

`src/admin/` is the operator console: a complete Sovrium app — `app.ts`, `config/pages/**`,
`config/i18n/**` — that the release **compiles into the binary as a preset** and
**mounts by default** at `/_admin` in every running app.

Two consequences follow, and they are the whole of the app's identity:

- **It is an app, but not one an operator runs.** An operator's config never contains it, and it
  cannot be moved: the base is fixed at `/_admin`. The operator's only say is whether it is served
  at all (`admin: false`, or the `SOVRIUM_ADMIN=off` environment kill switch). Its specs therefore
  boot an ordinary auth-enabled operator app and drive `/_admin` — never `src/admin/app.ts`, which
  is a config nobody executes on its own.
- **It is the dogfood proof.** The console is built out of the same components, the same
  `table`, the same `design` tokens Sovrium hands its users. If a console page needs something
  AppSchema cannot express, that is a platform gap, and it is filed as one.

## 2. Why it exists — the job to be done

Someone is running a self-hosted Sovrium instance. Something needs checking: a record, a failed
automation run, an account, a number that looked wrong yesterday. They did not choose to be here.

The console's job is to let them **see what is true and leave** — without SSH, without `psql`,
without reading the config file. That is the whole job, and every page in this contract is answerable
to it.

The design-system console is the second job, and a narrower one: show an operator, and an agent,
what their own `design` declaration actually produced.

## 3. Audience & roles

| Who                     | Reach                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------- |
| **The operator**        | `admin` (or an app's declared top role). The only audience. Sees every console surface. |
| **Any other account**   | **404 on every console path** — never 401, never 403 (standing rule S1).                |
| **An anonymous caller** | 404, except the three-path public carve-out: login, forgot-password, reset-password.    |
| **An agent**            | Reads the design system through the exports the "For agents" page hands it.             |

There is exactly one operator persona. There is no viewer tier, no editor tier, and no per-surface
role: a single admin guard gates the whole mount.

## 4. Goals & non-goals

**Goals**

- Every runtime-data domain reachable from one persistent shell: records, runs, analytics,
  submissions, accounts, files, conversations, connections, links, footprint.
- Cross-entity ⌘K search that answers "where is this thing" in one keystroke.
- A design-system console that reads THIS instance's declaration back to its operator.
- Restyling the console is editing a `design` declaration — never patching `src/`. The console
  inherits the host app's `design` and otherwise renders on the binary's default, generated from the
  pinned shadcn registry snapshot (ADR-045 D1, D12). The console declares no `design` and inherits
  the host's whole `design`, sizes included: a compact or roomy host draws a compact or roomy
  console (DEC-1689).
- The D4 guarantee: an operator can neither break nor degrade the console. Only `design` cascades.

**Non-goals**

- **Config editing.** Not a draft, not a diff, not a publish, not a ledger. ADR-022 is categorical,
  and the config-EDITING plane is a paid Sovrium Cloud surface.
- **A second admin.** `admin: false` disables the prebuilt console so an operator can build their
  own; it does not make this one editable.
- **Pixel baselines.** The console's specs assert behaviour and structure, never appearance. The console is data-dense at shadcn/ui's own scale and plain in its words ([DEC-1689](../../../decisions.md)).
- **Multiple locales.** The chrome is English (`en` / `en-US`, `detectBrowser: false`). Declaring a
  second supported locale would advertise a translation that does not exist; per-mount
  `translations` is the seam that localises a mount's own labels.
- **Per-mount `design` in v1.** A second mount is a path, and inherits the app's design.

## 5. Success criteria

- An operator answers "what happened in my instance?" from `/_admin` alone — no shell, no SQL.
- A restyle is one file and a hot reload (`bun run app:admin`), with no `src/` diff.
- Every console page is authored config: zero TypeScript page builders survive in `src/`.
- The whole console renders under an operator's own `design` without a single page breaking (D4).

## 6. Surfaces & primary flows

| Surface               | Path                                               | Flow                                                                      |
| --------------------- | -------------------------------------------------- | ------------------------------------------------------------------------- |
| Sign-in and recovery  | `/_admin/login`, `/_admin/{forgot,reset}-password` | The only public paths under the mount; exact-match, never a prefix        |
| Overview              | `/_admin`                                          | What needs attention first, the app's assistant, KPI tiles                |
| Data destinations     | `/_admin/{records,submissions,files,…}`            | Only what the host declares; a bare destination opens its first object    |
| ⌘K palette            | anywhere                                           | Cross-entity search over `GET /api/admin/search`, and the app's assistant |
| Developers docs       | `/_admin/api`, `/_admin/mcp`                       | Integration docs composed from the live operator config                   |
| Design-system console | `/_admin/design-system/…`                          | overview, foundations, the app's components, brand, voice — no engine kit |
| Account cluster       | `/_admin/profile`, `/_admin/gdpr`                  | My profile, My data, Sign out; API keys are under Developers              |

## 7. Design & voice references

The console carries no brand of its own: it renders on the binary's native design system, shadcn/ui
([ADR-045](../../../../architecture/decisions/045-shadcn-as-the-design-system.md) D12). It declares
no `design` key: it renders on the base-nova default with Geist and takes the host's design. It has
no mount defaults of its own: the engine's defaults — an unset `colorScheme` following the system,
and a github-light/github-dark code-block pair when no theme is named — reach it like any app, and
any design the host declares overrides them.

The console carries no scale of its own ([DEC-1689](../../../decisions.md)): no type steps, spacing
or density, so the host's sizes reach it as its colours do. It is a professional operator's tool:
data-dense at shadcn/ui's own default scale, with `dashboard-01`, `sidebar-07` and `data-table` as
its density reference, and plain enough that someone who never read the config can finish any page's
task. Plain language is the test, not size: DEC-1300's criteria on actions, words, the way back,
confirmations and dead ends apply, and the size floor is WCAG 2.1 AA with a 24px target minimum.

The copy follows
[voice & microcopy](../../../../architecture/patterns/voice-and-microcopy.md).

The console's register is operator writing: name what is true, name the next action, and get out of
the way. It never celebrates, and it never asks for attention it has not earned by being the answer.
The "joyful" console of DEC-1300 means ease only, the joy of things that just work, never a moment
of delight.

## 8. Positioning

The engine — including this console — is **free forever in self-hosted mode**. What the self-hosted
binary deliberately omits is the visual/AI **config-editing** plane; that belongs to managed Sovrium
Cloud. A read-only operational console is what makes the free tier honest: an operator can run,
observe and administer a real instance without paying, and without ever being handed an editor that
would quietly make the config a second source of truth.

## 9. Phasing intent

The direction is per-mount `translations`, and whatever platform gaps the next preset page exposes.
New capability the console needs is filed as a PLATFORM user story with its own specs under
`specs/{feature-area}/`, never as coverage living only in this app tree.

## 10. Where the rest lives

This folder's contract is deliberately half of the console. The platform half — the mount and its
kill switch, the guards and the anti-enumeration contract, the `/api/admin/*` read endpoints,
pagination, and the D4 design cascade — lives beside it: stories under the sibling
`docs/user-stories/as-business-admin/admin/` folders, specs under the rest of `specs/admin/`, both
halves indexed in [`docs/user-stories/FEATURES.md`](../../../FEATURES.md).

That split is what stops a platform capability from having its only coverage inside an app tree.
Delete `src/admin/` tomorrow and everything in the binary contract still has to hold.
