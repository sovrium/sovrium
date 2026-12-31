# The Desktop App's Pane Opens Signed In, Without a Sign-In Route

> **Feature Area**: Authentication - the desktop app's session, asked for on the engine's desktop channel
> **Role**: Developer (the engine's side of the desktop app)
> **E2E Specs**: `specs/authentication/desktop-session.spec.ts`
> **Decisions**: DEC-1922 (this contract, replacing ADR-092 D7), DEC-1942 and DEC-1952 (the owner's first account and its page), DEC-1935 (what `refused` means, two-factor, the admin plane, one session at a time, a restart in place), DEC-1915 (the desktop engine listens on loopback only), DEC-1901 and DEC-1904 (an app nobody signs in to); [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md) A1; [ADR-115](../../../architecture/decisions/115-computer-action-family.md) D4 (the channel)
> **Companion Stories**: the person's side and the native shell's criteria, [the app pane opens signed in](../../as-business-owner/desktop/app-pane-sign-in.md) (`US-DESKTOP-APP-PANE-SIGN-IN`)

---

## US-AUTH-DESKTOP-SESSION: A session for the app's owner, asked for on the desktop channel and nowhere else

**As a** person who uses their own app in the desktop app,
**I want to** find it open and signed in as me, the owner, every time its window opens,
**so that** I use my app at once, and no page, link or other program on my computer can sign anyone in through it.

**Status**: `[~]` Partial

### The contract

- **The request and the answer** ride the engine's desktop channel (its stdin and stdout, keyed by
  the `hello` of this spawn): `session_request`, answered by `session`. The frames, frozen:
  `src/domain/models/api/config/desktop-session.ts`, with the vectors the native side also reads.
- **Armed** under the desktop marker, after an accepted `hello`, on a strictly local origin, and
  nowhere else. No HTTP route of the engine creates a desktop session.
- **The session** is the owner's, with the owner's real role, lives at most 12 hours unless
  extended, is marked as a desktop session, ends when the channel ends, and never travels in an
  export or a bundle.
- **The answers.** `ok` with the cookie; `no-sign-in` when nobody signs in to the app; `no-owner`
  when it has no owner account yet; `refused` whenever the engine will not make this session: the
  channel is not armed, the account asked for is not an administrator or is banned, a session rule
  of the app refused it, or the engine failed making it. The answer says no more than that.
- **The owner's first account** (DEC-1942). After `no-owner`, the desktop asks
  `first_account_request`, keyed and armed like `session_request`, and is answered `first_account`
  with a one-time address on the app's own origin, the token after `#token=`: the engine's own
  first-account page, which sends the owner's name, email and password to the first-administrator
  claim with that token. Otherwise the answer is `no-sign-in`, `has-owner` or `refused`. The token is
  the claim token the engine already makes (one use, one hour, stored hashed); a new ask replaces an
  unspent one. No HTTP route hands out the address. The address names the literal address the
  engine is bound to (`127.0.0.1`, or `[::1]` bracketed), never `localhost`; an engine bound by
  the host name `localhost` answers `refused` and hands out no address (DEC-1952).
- **The first-account page** (`/auth/first-account`) is reached only through the desktop until a
  terminal banner carries a link to it: on a server whose desktop channel is not armed it answers
  404, as it does on an app nobody signs in to and once an administrator exists. It runs only its
  own script, loads nothing else, cannot be framed, is never cached and sends no referrer; the
  token is in none of its bytes and in no line the engine writes, and once it has loaded the address
  in the window no longer carries the token. An armed desktop boot prints no first-administrator
  token in its banner (DEC-1952).
- **No second factor is asked.** The desktop process that holds the channel's key runs as the
  person on their own computer and can already read the app's database and secret; a second factor
  guards a sign-in from elsewhere, and this one cannot come from elsewhere.
- **The admin plane** admits the desktop session when admins must sign in with a passkey, for the
  same reason. **One session at a time** (`sessions.single`) leaves desktop sessions out: a browser
  sign-in does not end the pane's session, and a new pane session does not end a browser's.
- **The session follows its own use**: its cookie is set again without a lifetime, so it ends with
  the pane, and the session ends 12 hours after its last use. A session opened from it (two-factor
  set up, a password changed, acting as someone) is a desktop session too. A desktop session this
  engine did not make is answered as no session. A save that restarts the app in place keeps the
  pane signed in; a build of the app leaves it valid.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-DESKTOP-SESSION-001        | GIVEN an app people sign in to, started by the desktop app, WHEN the desktop asks for a session after `hello`, THEN the answer carries a cookie that, sent to the app, reads the owner with the owner's own role                                                                  | ✅     |
| API-AUTH-DESKTOP-SESSION-002        | GIVEN the engine started by the desktop app, WHEN any HTTP route is sent a sign-in token or a desktop session request, THEN none creates a session and none sets a session cookie                                                                                                 | ✅     |
| API-AUTH-DESKTOP-SESSION-003        | GIVEN the engine started by the desktop app, WHEN a session request arrives before `hello`, or with another key, THEN it gets no answer and creates no session                                                                                                                    | ✅     |
| API-AUTH-DESKTOP-SESSION-004        | GIVEN the desktop marker and a trusted proxy configured, WHEN the desktop asks for a session, THEN the answer is `refused` and no session exists                                                                                                                                  | ✅     |
| API-AUTH-DESKTOP-SESSION-005        | GIVEN the desktop marker and a public address configured for the app, WHEN the desktop asks for a session, THEN the answer is `refused` and no session exists                                                                                                                     | [ ]    |
| API-AUTH-DESKTOP-SESSION-006        | GIVEN an app nobody signs in to, WHEN the desktop asks for a session, THEN the answer is `no-sign-in` and no session exists                                                                                                                                                       | ✅     |
| API-AUTH-DESKTOP-SESSION-007        | GIVEN an app with two administrators, WHEN the desktop asks for a session for the second, THEN the session is the second's; for a member who is not an administrator, the answer is `refused`                                                                                     | ✅     |
| API-AUTH-DESKTOP-SESSION-008        | GIVEN a session asked for, WHEN the answer arrives, THEN it ends at most 12 hours later on the server, and its cookie value appears in no line the engine writes                                                                                                                  | ✅     |
| API-AUTH-DESKTOP-SESSION-009        | GIVEN a desktop session, WHEN the desktop goes away and the app is started again, THEN that session no longer signs anyone in                                                                                                                                                     | ✅     |
| API-AUTH-DESKTOP-SESSION-010        | GIVEN a desktop session left by an engine that stopped abruptly, WHEN the app is next started without the desktop, THEN that session no longer signs anyone in                                                                                                                    | ✅     |
| API-AUTH-DESKTOP-SESSION-011        | GIVEN the engine started by the desktop app, WHEN a request carrying the session cookie comes from another loopback port's page, THEN it is refused with 403 and changes nothing; from the app's own origin it is served                                                          | ✅     |
| API-AUTH-DESKTOP-SESSION-012        | GIVEN two apps open in the desktop app, WHEN a page of the first sends the second a request with the second's cookie, THEN the second refuses it with 403 and creates no record                                                                                                   | ✅     |
| API-AUTH-DESKTOP-SESSION-013        | GIVEN a desktop session made, WHEN the app is bundled, THEN the bundle holds no desktop session and not the secret the sign-in secret is derived from                                                                                                                             | [ ]    |
| API-AUTH-DESKTOP-SESSION-014        | GIVEN an app with no owner account yet, WHEN the desktop asks for a session, THEN the answer is `no-owner`, and no account without a password is made                                                                                                                             | ✅     |
| API-AUTH-DESKTOP-SESSION-015        | GIVEN a desktop session, WHEN the pane uses it, THEN any session cookie the answer sets again carries no lifetime, and the session ends at most 12 hours after that use; a browser sign-in's cookie carries one                                                                   | ✅     |
| API-AUTH-DESKTOP-SESSION-016        | GIVEN the engine started by the desktop app, WHEN a page on another local port posts the owner's credentials with no cookie, THEN it is refused with 403 and no cookie is set; from the app's own origin it is served                                                             | ✅     |
| API-AUTH-DESKTOP-SESSION-017        | GIVEN a session marked as a desktop session in the database by anything but this engine, WHEN it is sent to the app, THEN it signs no one in; the desktop session this engine made still reads the owner                                                                          | ✅     |
| API-AUTH-DESKTOP-SESSION-018        | GIVEN a desktop session, WHEN the owner changes their password from it, THEN the new session it opens reads the owner and ends within 12 hours; a browser sign-in lasts longer                                                                                                    | ✅     |
| API-AUTH-DESKTOP-SESSION-019        | GIVEN a desktop session, WHEN the app is built as a static site on the same database, THEN the session still reads the owner                                                                                                                                                      | ✅     |
| API-AUTH-DESKTOP-SESSION-020        | GIVEN a desktop session left by an engine that stopped abruptly, WHEN the desktop app starts the app again, THEN the old session signs no one in and a new request signs the pane in                                                                                              | ✅     |
| API-AUTH-DESKTOP-SESSION-021        | GIVEN an app whose admins must sign in with a passkey, WHEN the pane opens the admin plane with the owner's desktop session, THEN it is served; the owner's password session from a browser is still held at the door                                                             | ✅     |
| API-AUTH-DESKTOP-SESSION-022        | GIVEN an app where an account holds one session at a time, WHEN the owner signs in from a browser and the pane asks again, THEN the desktop session and the browser session side by side keep reading the owner; a second browser sign-in ends the first                          | ✅     |
| API-AUTH-DESKTOP-SESSION-023        | GIVEN a desktop session, WHEN the person saves a change that restarts the app in place, THEN the pane's session still reads the owner                                                                                                                                             | ⏳     |
| API-AUTH-DESKTOP-SESSION-024        | GIVEN an app with no owner account yet, started by the desktop app, WHEN the desktop asks for the first account, THEN it gets a one-time address on the app, whose page makes the owner an administrator with their own password, and the next session asked for reads that owner | ✅     |
| API-AUTH-DESKTOP-SESSION-025        | GIVEN the first-account address, WHEN it is asked for over HTTP, off the channel, or once an administrator exists, or its page is sent no token, a used token or a replaced one, THEN no address is given and no account is made                                                  | ✅     |
| API-AUTH-DESKTOP-SESSION-027        | GIVEN the first-account page, WHEN it is served, THEN its policy runs only its own script and loads nothing else, no page may frame it, it is never cached and it sends no referrer                                                                                               | ✅     |
| API-AUTH-DESKTOP-SESSION-028        | GIVEN an app nobody signs in to, or one that already has its first administrator, WHEN the first-account page is asked for, THEN it answers 404                                                                                                                                   | ✅     |
| API-AUTH-DESKTOP-SESSION-029        | GIVEN a one-time first-account address, WHEN its page is served and the engine runs, THEN its token is in no byte of the page or its headers and in no line the engine writes                                                                                                     | ✅     |
| API-AUTH-DESKTOP-SESSION-030        | GIVEN a one-time first-account address, WHEN the pane opens it, THEN once the page has loaded the address in the window no longer carries the token                                                                                                                               | ✅     |
| API-AUTH-DESKTOP-SESSION-031        | GIVEN an app people sign in to with no administrator yet, started without the desktop app, WHEN the first-account page is asked for, THEN it answers 404, while the desktop's engine of the same app serves it                                                                    | ✅     |
| API-AUTH-DESKTOP-SESSION-032        | GIVEN an app with no administrator yet, started by the desktop app, WHEN the engine starts, THEN its startup banner prints no first-administrator token                                                                                                                           | ✅     |
| API-AUTH-DESKTOP-SESSION-033        | GIVEN the engine started by the desktop app, WHEN it hands out a first-account address, THEN on a literal loopback bind the address names that address, never the host name localhost; on a localhost bind it is refused and no address is given                                  | ✅     |
| API-AUTH-DESKTOP-SESSION-REGRESSION | The desktop session, end to end: granted to the owner, refused off the channel, contained to its origin, ended with the channel                                                                                                                                                   | ✅     |

### Implementation References

- **Contract**: `src/domain/models/api/config/desktop-session.ts` and `desktop-session-vectors.json`.
- **The channel**: `src/infrastructure/computer/computer-desktop-channel.ts` and
  `src/infrastructure/computer/computer-desktop-frames.ts` (`keyMatches`, one `hello` per spawn).
- **The gates it reads**: `isStrictlyLocalOrigin` in `src/infrastructure/process/security-posture.ts`;
  the cross-site guard `src/presentation/api/middleware/cross-site-request-guard.ts`, armed on
  loopback under the marker.
- **The spec's desktop**: `specs/fixtures/computer-desktop.ts` (`startDesktopEngine`, `sendRaw`).
