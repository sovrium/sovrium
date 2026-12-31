# The App Opens Signed In, and Stays Inside Its Window

> **Feature Area**: Desktop - the app pane's sign-in and containment
> **Role**: Business owner
> **Decision**: DEC-1955, DEC-1957 (the time limit proved at the unit level), DEC-1922 (the session asked on the engine's channel, ADR-092 D7 replaced), DEC-1942 and DEC-1952 (the owner's first account, and what the shell does with its address), DEC-1928, DEC-1935 (when the engine refuses); [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md) A1
> **Companion Stories**: the engine's side, [a session for the app's owner](../../as-developer/authentication/desktop-session.md) (`US-AUTH-DESKTOP-SESSION`)

## Context

The person built the app; opening it in Sovrium should not ask them to sign in to it. When the window
opens, the app on the right is already signed in as its owner, with the owner's own role, so they see
what they would see in a browser after signing in, nothing more. The session is asked for on the private
line between Sovrium and the app's engine, never through a web address, and lives only in that app's
window: another app's window, the person's browser and any other program on the computer never hold it.
The app pane shows the app and nothing else: links to other sites open in the person's browser, and
downloads go to their Downloads folder.

---

## US-DESKTOP-APP-PANE-SIGN-IN: Use my own app at once, signed in as me, and only in its window

**As a** business owner,
**I want to** find my app open and signed in as me whenever its window opens,
**so that** I use it at once, and nothing outside that window can act as me.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                             | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-APP-PANE-SIGN-IN-001 | GIVEN an app people sign in to, WHEN its window opens, THEN the app on the right is signed in as its owner, with no sign-in screen                                                                                                    | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-002 | GIVEN an app nobody signs in to, WHEN its window opens, THEN the app opens as it would for any visitor, and nothing is asked                                                                                                          | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-003 | GIVEN an app with no owner account yet, WHEN its window opens, THEN the app's window opens the app's own first-account page, where the owner makes their account with their own password, and no account is made for them without one | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-004 | GIVEN two apps open, WHEN the person looks at each window, THEN each is signed in to its own app only, and signing out of one leaves the other signed in                                                                              | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-005 | GIVEN the app open in its window, WHEN the person chooses "Open in browser", THEN the browser opens the app without the window's session: the browser signs in on its own                                                             | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-006 | GIVEN a link in the app to another site, WHEN the person follows it, THEN it opens in the person's browser, and the app pane stays on the app                                                                                         | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-007 | GIVEN a file the app offers to download, WHEN the person downloads it, THEN it is saved in their Downloads folder and nowhere else                                                                                                    | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-008 | GIVEN the app pane, WHEN a page of the app runs, THEN it can reach none of Sovrium's own commands                                                                                                                                     | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-009 | GIVEN Sovrium quit, WHEN it is opened again, THEN the app is signed in afresh, and the session of the last time signs nobody in                                                                                                       | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-010 | GIVEN a first-account address that does not parse, or carries a user name, a password or a query, WHEN the engine hands it over, THEN the pane opens nothing                                                                          | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-011 | GIVEN a first-account address whose scheme, host or port differs from the app the pane already shows, WHEN the engine hands it over, THEN the pane opens nothing                                                                      | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-012 | GIVEN a first-account address, WHEN it is opened, THEN it opens in the app's window only, never in the browser or the chat panel                                                                                                      | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-013 | GIVEN a first-account address opened, WHEN the person goes back, or Sovrium is opened again, THEN it is in no log, no history and no restored window                                                                                  | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-014 | GIVEN a first-account address that fails a check, WHEN the pane would open it, THEN it shows the line it shows when the engine refuses, and nothing more                                                                              | [ ]    |
| APP-DESKTOP-APP-PANE-SIGN-IN-015 | GIVEN the owner asked the chat to show them a page while the first-account page was up, WHEN they make their account there, THEN the app opens that page signed in as them, with no sign-in screen                                    | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-016 | GIVEN the window open, WHEN Sovrium refuses to sign the app in, THEN the chat shows one plain line, "Sign in to open your app here.", and it goes once the app is signed in; any other signal shows nothing                           | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-017 | GIVEN the owner asked to see no page while the first-account page was up, WHEN they make their account there, THEN the app opens its home page signed in as them, with no sign-in screen                                              | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-018 | GIVEN the real Sovrium application whose app gives no answer to the first-account page, WHEN the time limit passes, THEN the pane stops waiting and the chat shows the line it shows when the sign-in is refused                      | ⏳     |
| APP-DESKTOP-APP-PANE-SIGN-IN-019 | GIVEN the line shown when the sign-in is refused, WHEN the person chooses Try again, THEN Sovrium asks the app again, once, and the line stays until the sign-in is clear                                                             | ✅     |
| APP-DESKTOP-APP-PANE-SIGN-IN-020 | GIVEN a new app whose pane shows the first-account page, WHEN the window opens on it, THEN the chat says in one sentence, in the person's language, why they make their account there, and the sentence goes once the account is made | ✅     |

### Rulings

- **The engine's side** (DEC-1922). Sign-in
  is armed only under the desktop marker, after `hello`, on a strictly local origin; a session
  of at most 12 hours, extended while the window is open and deleted when the channel ends; the
  owner with that account's real role; desktop sessions marked, left out of every export and deleted
  on a boot without the desktop; the cross-site guard on loopback under the marker.
- **The owner's first account (`-003`)** is made on the engine's own first-account page, which
  the pane opens at a one-time address the shell asks for on the engine's private line after the
  engine answers that the app has no owner yet. The owner gives their name, email and password
  there; the pane then opens signed in as them. No web address hands it out, and nothing else makes
  the account (DEC-1942).
- **What the shell does with the first-account address (`-010` to `-015`, DEC-1952).** It parses
  it with a real URL parser and fails closed; it opens it only when scheme, host and port are
  exactly the origin the pane already loads from the engine it started (the engine names its
  literal bound address, `127.0.0.1` or `[::1]`, never `localhost`); only in the app pane, never in
  the system browser or the panel; it never logs it, never keeps it in the pane's history and never
  restores it with a session; on any failed check it shows the `refused` state ("Sign in to open
  your app here.") and opens nothing; once the page says the account is made, it asks for a session
  again and the pane opens signed in. A Show me clicked in the panel while the first-account page
  is up is remembered: the pane stays on that page, and opens the page asked for once the account
  is made (`-015`); with none asked, it opens the app's home page (`-017`).
- **The shell always asks for a session**; an app nobody signs in to answers "no sign-in" and the
  pane shows what anyone sees.
- **When the engine refuses the session** (the account is not an administrator or is banned, a rule
  of the app refused it, or the engine failed), the pane shows the app's own sign-in page with one
  plain line above it, "Sign in to open your app here.", and no technical detail. Signing in there
  works as in a browser.
- **The owner's console opens from the pane** even when the app's admins must sign in with a
  passkey, and signing in from a browser never signs the pane out, nor the reverse, even when the
  app keeps one session per account.
- **The first-account time limit's proof (`-018`, DEC-1957 point 8).** The native time limit is
  proved by the shell's unit tests (`app_pane.rs`: the limit ends only the opening still sent, and a
  first-account page never reached fails like any that cannot open); the refused line and its Try
  again by `-019`. A real-app proof would need an engine held unanswered on purpose, a test-only
  mechanism the engine does not carry; the bundle spec stays written and `fixme`.
- **On macOS 10.15 to 13** the pane keeps nothing between launches: the app is signed in afresh at
  each launch, the person is told nothing, and the manual names it as a limit of those versions.

### Implementation References

- **The engine's side**: `US-AUTH-DESKTOP-SESSION` (`API-AUTH-DESKTOP-SESSION-001` to `-023`), the
  frames in `src/domain/models/api/config/desktop-session.ts`.
- **The native side**: the app pane's webview with a cookie store of its own per app, its navigation
  and download handlers, and its empty capability list, in `desktop/src-tauri/`.
- **Proofs.** Every row is the native side's. The rows the real app can show are proved by the
  `@desktop-bundle` tier, the built app driven with a test AI that adds a page for signed-in people to a new app, which
  already has sign-in and no owner from the engine's scaffold (`specs/desktop/bundle/pane-first-account.spec.ts`): `-003` (the app's own first-account page,
  nobody signed in), `-012` (opened in the app pane only), `-013` (no token in the pane's address
  once loaded, in a log line or in a file the app keeps, and none restored after a relaunch) and
  `-015` (the owner clicks Show me on the panel's card for the Quotes page while the
  first-account page is up, makes their account in the pane, which then opens the Quotes page
  signed in, with a session cookie) and `-017` (no Show me: the pane opens the app's home page,
  signed in). The address checks, `-010`, `-011` and `-014`, are proved by
  the shell's `cargo test`. The panel's refusal line, `-016`, is proved in the desktop app's UI harness (`specs/desktop/app-pane-sign-in.spec.ts`): the native side's `pane:sign-in` signal, `refused` then `clear`, read strictly, the line in English and in French (« Connecte-toi pour ouvrir ton app ici. »). The other rows stand on `cargo test` and the packaging tier of ADR-015.
  The engine half each row stands on is proved by the
  end-to-end specs of `US-AUTH-DESKTOP-SESSION`: `-001` by `-001`, `-002` by `-006` and by
  `specs/desktop/app-pane-sign-in.spec.ts` (an app nobody signs in to opens as for any visitor, and
  no session is set), `-003` by `-014`, `-004` by `-012`, `-009` by `-009`. `-010` to `-015` and `-017` stand
  on `-024`, `-030` and `-033`.
