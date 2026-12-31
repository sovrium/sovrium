# Put Online: Join the Sovrium Cloud Waiting List

> **Feature Area**: Desktop - Putting the app online
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-2119; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Sovrium Cloud, which will put an app online on Sovrium's machines, is paid and not open yet. For now
"Put online" is a row in the app's Settings, "Join the Sovrium Cloud waiting list, on cloud.sovrium.com",
that opens the waiting list in the person's browser. There is no sheet, no dialog, no price, no sign-in
and no deploy inside the desktop app. "Host it yourself, for free" is the row beside it
(`US-DESKTOP-HOST-IT-YOURSELF`). The deploy flow is kept below, parked, for the day
Cloud opens.

---

## US-DESKTOP-PUT-ONLINE: Join the Sovrium Cloud waiting list

**As a** business owner,
**I want to** say I want my app online on Sovrium Cloud when it opens,
**so that** I hear from Sovrium the day my team can use the app from anywhere, without me running a server.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                           | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-PUT-ONLINE-001 | GIVEN any app, WHEN the person opens Settings, THEN "Put online" is a row of that app's part, which says it joins the Sovrium Cloud waiting list on cloud.sovrium.com               | ✅     |
| APP-DESKTOP-PUT-ONLINE-002 | GIVEN the "Put online" row, WHEN the person chooses it, THEN the waiting list opens in the person's browser, and the desktop app shows no sheet, no dialog, no price and no sign-in | ✅     |
| APP-DESKTOP-PUT-ONLINE-003 | GIVEN the "Put online" row, WHEN the person chooses it, THEN nothing of the app (its file, its data, its passwords and keys) leaves this computer                                   | [ ]    |
| APP-DESKTOP-PUT-ONLINE-004 | GIVEN the window, WHEN the person looks at it outside Settings, THEN there is no "Put online" button: the panel has nothing at its bottom and there is no top bar                   | ✅     |

### Implementation References

- **Related**: `US-DESKTOP-HOST-IT-YOURSELF`, `US-DESKTOP-SETTINGS`.

### Parked until Sovrium Cloud opens

Not acceptance criteria: the deploy flow, over `sovrium login` and `sovrium deploy --ci`, from the day
Cloud opens to the desktop app (DEC-1882). From that day Sovrium Cloud is also the first AI the desktop
app offers, and one offer covers both: Sovrium hosts the app and supplies the AI that edits it (DEC-2119,
parked in `US-DESKTOP-CHOOSE-PROVIDER`).

- GIVEN any project, WHEN the person looks at the top bar, THEN "Put online" is its one primary button.
- GIVEN the Put online sheet, WHEN it opens, THEN it says Sovrium Cloud is paid and shows the price before asking the person to sign in, and offers "Host it yourself" as a secondary link.
- GIVEN a signed-in person, WHEN the app is being put online, THEN progress is shown in plain words, and the sheet ends with the app's address and a way to open it.
- GIVEN an app already online, WHEN the person makes more changes locally, THEN the sheet says what changed since it was put online and lets them send the new version.
- GIVEN a step that fails, WHEN it is reported, THEN the reply says in one sentence what went wrong and what to do next, and the local app is untouched.

Parked with them: the engine commands they drive (`src/cli/commands/deploy.ts`; stories `docs/user-stories/as-developer/cli/commands/login.md`, `docs/user-stories/as-developer/cli/commands/deploy-ci.md`).

- **Proofs.** In the desktop app's UI harness (`specs/desktop/put-online.spec.ts`): `-001`, `-002`, `-004`. By the native side (`cargo test`, packaging tier): `-003`.
