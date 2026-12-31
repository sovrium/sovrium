# Sovrium — Vision

> **The product record.** What Sovrium is, why it exists, what it ships and what it refuses to
> build. Stories, specs and architecture decisions cite it by section number, so the numbering is
> stable. Where this document and a later decision disagree, the decision wins and this document is
> corrected: see the [architecture decisions](../architecture/decisions/README.md) and the
> [product decisions](../user-stories/decisions.md).
>
> It is not the manual and not a status page. What ships today is in
> [`SPEC-PROGRESS.md`](../../SPEC-PROGRESS.md) and
> [`FEATURES.md`](../user-stories/FEATURES.md); what is not there yet is in the
> [`README`](../../README.md#what-is-not-there-yet).

---

## 1. What Sovrium is

Sovrium lets a person who runs a business or a team build the app their work needs by **describing it
to an AI**, then use it every day and keep it
([ADR-092](../architecture/decisions/092-desktop-ai-chat-editor.md)).

- **The desktop app is the front door.** It is an AI chat editor: the conversation on the left, the
  live app on the right. The person starts a project, changes it by asking, sees each change applied,
  corrects a wrong one by asking again, and uses the app for real on their own machine. No start of the
  app loads sample data.
- **One configuration describes the whole app.** Underneath, one configuration (YAML, JSON or TypeScript:
  a root file and the files it names) holds the tables, the API, sign-in, pages, automations and AI
  agents, and one binary runs it. In engineering terms Sovrium is a **configuration-as-code
  interpreter**.
- **The file is what keeps the app the person's.** It can be copied, read by any AI, run on any server
  and kept under version control. The app is theirs because the file is theirs, not because they can
  write it.

A running instance has **two surfaces**
([ADR-022](../architecture/decisions/022-admin-dashboard-operational-data-console.md)):

1. **Configuration as code**: the single source of truth, and the only way to change the app's
   structure. It is validated at boot.
2. **The Admin Space** (`/_admin`): a **read-only operational data console**. It operates the running
   app's data (records, automation runs, form submissions, users, connected accounts, analytics) and
   never edits its configuration.

The desktop app is a third place, on the person's own machine, where the first surface is edited by
conversation. Nothing about it lives in the config file, so a project made there is an ordinary
project: move the folder to a server and it runs.

---

## 2. Why it exists

Left unchecked, the way software is built and sold makes people dependent on it: rented, opaque, and
engineered for lock-in rather than autonomy. An organisation rents many tools, scatters its data across
vendors' clouds, and bends its work to fit them. No-code promised a way out and brought a new
dependency: the code is gone, the lock-in is not.

Sovrium is the counter-proposal: **technology that serves human autonomy instead of manufacturing
dependence.** The name carries the promise. An instance never depends on the company behind Sovrium to
keep running.

---

## 3. Mission & values

**Mission**: to make every organisation autonomous and in control of building, maintaining and owning
its information system.

> **One Config. Complete App. Full Control.**

Four values hold the work to it:

- **Integrity**: the sovereignty promise is real, not marketing.
- **Humility**: listen and accompany; do not prescribe.
- **Care**: the small details matter; software is made for people.
- **Sovereignty**: never create a dependence on Sovrium itself.

**A line in the sand**: Sovrium never monetises sovereignty itself. You pay to accelerate your
autonomy, never to rent it.

---

## 4. Positioning & category

Sovrium is described by what the person can now do: describe the business, get an app that works the way
the team works, use it every day, and keep it. What it does together:

1. **One file for a whole information system**, as the single source of truth.
2. **An AI chat editor that is safe with any AI.** Nothing that would lose, open or send out the
   person's data is written without their yes. How much an AI can build depends on the AI chosen: a
   capable model builds an app end to end, and a small local one is private and best for small changes.
3. **Full control of data, performance and hosting**: self-hosted, and local-first by default.

A **running** app needs no AI at all.

The template catalogue is a way in for someone leaving a tool: each template is named for the
job it does, and one exists where `sovrium import` reads a tool people really keep that job's data in
([DEC-2071](../user-stories/decisions.md)), so a person arrives with their own data and leaves with an
app. A template is a first config, not a clone, and carries nothing of a tool's name or brand.

---

## 5. How Sovrium sustains itself

**The engine is free, forever**, with no licence key, no feature gate and no enterprise edition
([ADR-020](../architecture/decisions/020-monetization-free-selfhost-paid-hosting.md)). The line between
free and paid is **whose compute runs it**:

- **Free**: everything that runs on the person's own machines. The engine, the desktop app and its AI
  chat editor, a local open model or the person's own AI key, using the app locally with its data, and
  hosting it themselves.
- **Paid**: what runs on Sovrium's machines or takes Sovrium's people. Hosting an app, an AI with no key
  to bring, editing a hosted app from a web chat, and help or training.

The [`README`](../../README.md#free-and-paid) lists the paid offerings. How they are priced and sold is
not part of this record.

**Sovrium Cloud is not open yet** ([DEC-2119](../user-stories/decisions.md)). Until it is, the desktop app
offers the person's own key first and shows Sovrium Cloud AI as available soon, with no price and no way
to choose it. The day it opens, the AI choice offers Sovrium Cloud first, then the person's own key, then
a local model. The two free paths keep the complete editor and free self-hosting.

**Licence**: [Business Source License 1.1](../../LICENSE.md). Anyone may use Sovrium for any purpose,
production included, and may build an application with it and sell access to it, with one instance for all
their customers or one per customer. What the licence reserves is the platform itself: hosting
applications built for or by others, letting others create or edit their own configurations, and
reselling the engine
([ADR-075](../architecture/decisions/075-licence-grant-permits-applications-restricts-competing-platforms.md)).
Each version becomes Apache 2.0 at the latest four years after its release.

---

## 6. The product, in brief

The full reference is [`FEATURES.md`](../user-stories/FEATURES.md). This is the shape.

- **The desktop chat editor.** A change is planned in plain words, applied, and reported with a way to
  see it. A wrong change is corrected by asking for another one; History lists them all, and going back
  to before one is itself a new change that erases nothing. A change that would lose or expose data says
  what is at stake and waits for a yes. The person never needs to see a file, an option name or YAML. Its
  stories are in
  [`as-business-owner/`](../user-stories/as-business-owner/README.md).
- **Three ways to start**: from a tool the person uses today, from a ready-made app, or from a
  description.
- **Three sources of AI**: a local open model, the person's own key, or Sovrium Cloud AI (paid, not
  open yet, §5). The binary ships no model.
- **Real daily use, locally.** Data persists across sessions. Going back in History brings back the app as
  it was; the records stay, and the values an agreed change deleted come back where their record still
  exists.
- **The engine does the deterministic work.** Every AI edits through **typed edit operations** named in
  business terms. The engine resolves names, validates, plans the migration, writes the file and checks
  the result. The same operations serve the desktop app, an AI client connected on the same machine, and
  the command line.
- **The file-based workflow, for technical users.** Write the config in any editor, run
  `sovrium validate` offline, commit, deploy. The binary evolves the database schema safely at boot. Git
  is the history, the diff and the rollback.
- **The manual ships in the binary** and is written for the AI that reads it to act
  ([ADR-035](../architecture/decisions/035-documentation-co-located-with-code.md)).
- **Local-first defaults, for sovereignty**: SQLite, local file storage and a local Ollama model with no
  configuration. PostgreSQL, S3 and cloud AI providers are opt-in.
- **Ecoconception is opt-in**: performance and comfort come first by default, and frugality is a posture
  the operator chooses, never a paid tier
  ([ADR-023](../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md)).

---

## 7. Who it's for — and what we refuse to build

**Primary: the non-technical owner or team lead.** Someone who runs a business, a department or a team,
knows exactly how the work goes, and has no wish to learn a tool's internals. They describe the business,
the AI builds and changes the app, and they use it.

**Secondary: the technical generalist** (engineer, developer, hands-on admin), who keeps every path: the
file, the command line, their own AI client, version control.

**The job**: mastery and comfort. It is done when the tool does the work specifically for that
organisation, is stable and cheap, scales without cost spikes, and stays simple to change.

**Builders who sell are welcome**: a vendor may build an application with Sovrium and sell it (§5).

**Not for**: a team that wants nobody to own the result, and real-time gaming or high-frequency trading.

**What Sovrium refuses to build**: the smallest surface, the most sovereignty.

- **No visual config editor, anywhere.** The AI conversation is the one editor, and it writes the file.
  One narrow exception: the person can rename their app by hand in the desktop app.
- **No config change over HTTP** for a self-hosted app
  ([ADR-041](../architecture/decisions/041-sovrium-cloud-fleet-systemd-per-app.md)).
- **No AI required to run an app**, and no model bundled in the binary.
- **No database of its own**: SQLite locally, or the PostgreSQL the operator brings.

---

## 8. Brand, voice & story

**The person is the hero; Sovrium is the Guide.** Every surface shows what the person can now do, not
what Sovrium is. The feeling to earn: "I can put all this in place myself, even though I don't understand
the tech."

**Voice**: a trusted partner, close and warm, that takes care. In French it says `tu`, not `vous`. It is
sober and factual, with no hype and no false urgency, and it always leaves the next action. The contract
is [`voice-and-microcopy.md`](../architecture/patterns/voice-and-microcopy.md).

**Feel**: the operator console is a **"safe place"**, calm, clear and in control: a professional's tool,
dense enough to read many rows at once and plain in its words. The design system is **shadcn/ui, adopted
whole** ([ADR-045](../architecture/decisions/045-shadcn-as-the-design-system.md)), because it is the
vocabulary that developers and the AIs writing configs already know. Sovrium ships no design language of
its own on top of it. An app's look is what its config declares through four keys: `design`,
`design.components`, `classes` and `className`.

**Language**: the interface is English by default and fully internationalised. Sovereignty lives in
hosting and data, not in the interface language.

---

## 9. Company origin

Sovrium is published by ESSENTIAL SERVICES, its copyright holder.

---

## 10. Where the rest lives

- **What ships, feature by feature**: [`FEATURES.md`](../user-stories/FEATURES.md), with its live
  coverage in [`SPEC-PROGRESS.md`](../../SPEC-PROGRESS.md).
- **Why a thing is the way it is**: the [architecture decisions](../architecture/decisions/README.md) and
  the [product decisions](../user-stories/decisions.md).
- **How to use it**: the [`README`](../../README.md), and `sovrium docs` in the binary.
- **The operator console's own vision**:
  [`admin/console/VISION.md`](../user-stories/as-business-admin/admin/console/VISION.md).
- **The plugin system** named in the command-line roadmap is a later phase: no plugin is loaded at
  runtime today.
