# The Builder When No AI May Be Used Now

> **Feature Area**: CLI - the desktop app's builder process (stdio, keyed JSON lines)
> **Command**: `sovrium assist --apps <list file> --app <id>` (started by the desktop app; never typed by the person)
> **E2E Specs**: `specs/cli/commands/assist-no-ai.spec.ts`
> **Decisions**: the rules R5, R6 and R12 of [download a local model](../../../as-business-owner/desktop/download-model.md); DEC-1921 (the builder's contract); DEC-1971 (no AI on this computer where its owner cannot be named); DEC-2126 amendments A2 (what `--check` says of a refused address) and A4 (which AI a failed call names, and a refusal of a request already sent)
> **Companion Stories**: [the desktop editor's builder](./assist.md) (`US-CLI-COMMANDS-ASSIST`, the contract these criteria extend) · [a request always ends](./assist-requests-end.md) (`US-CLI-COMMANDS-ASSIST-REQUESTS-END`, the stop these criteria reuse) · the person's side: [download a local model](../../../as-business-owner/desktop/download-model.md) (`US-DESKTOP-DOWNLOAD-MODEL`, `APP-DESKTOP-DOWNLOAD-MODEL-032` to `-034`)

---

## US-CLI-COMMANDS-ASSIST-NO-AI: When the AI I chose cannot be used yet, no other AI gets my words

**As a** person who changes their app by talking to it in the desktop app,
**I want to** have my words refused, never sent to the AI I used before, while the AI I have just chosen cannot be used yet,
**so that** my words only ever go to the AI I chose, and the window says the truth about where they go.

**Status**: `[~]` Partial

### Rulings

- **No AI is a `provider` frame.** The desktop sends `provider: null` whenever the AI the person
  kept cannot be handed to the builder yet: Sovrium's own model not running yet or failed to
  start, an Ollama the desktop cannot confirm, a key the keychain does not give. It comes in the
  same order as every other `provider` frame. The builder drops the AI it held, answers with a
  `ready` naming no provider, and answers every request after it `no-provider` until another
  provider arrives. Nothing is ever sent to the AI held before (R5).
- **A request running then stops at once, as on Stop.** The call in flight is cancelled and
  nothing more is sent to that AI; a change already applied stays, as after Stop; the request ends
  with the `no-provider` error (R6). When it had changed nothing, the words say to choose an AI,
  then to send the message again, and what the window says in their place is the desktop's (R7,
  `US-DESKTOP-DOWNLOAD-MODEL`).
- **After a change, the person is never asked for the same message again** (DEC-2126 amendment A3).
  The end then says what was done and that it stays, that something may be missing, and to ask only
  for that. This holds for every error that ends a request, the refusal of an AI's check included:
  a request waiting on a question or a card runs that check again once the person answers, and may
  have changed the app before it asked.
- **A request waiting before its run ends too** (R12). A request that has not reached its AI yet,
  waiting on the check of an AI on this computer or on the save made before it, ends with the
  `no-provider` error carrying its id when `provider: null` lands meanwhile, exactly as one that
  arrives after it. A request never goes without an end frame.
- **An AI on this computer whose owner cannot be named is refused** (DEC-1971). Before any word is sent to a local model or to a compatible server at a loopback
  address, the builder asks the system who holds its port. Where it cannot name that owner (every system but macOS and Linux, Windows among them), it refuses the server exactly as one
  another user holds: the error code `endpoint-untrusted`, no version check, no chat request,
  nothing sent. Its words name no other user, since none was seen: "An AI on this computer cannot
  be used on this system yet, so nothing was sent. Choose another AI in Settings." / « Une IA sur
  cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien n’a été envoyé.
  Choisis une autre IA dans les Réglages. » The code means "a server on this computer the builder will not send to, nothing was sent, sending again does not help" to every reader of the contract; only the words differ, because "another user runs it" would be false here. The
  desktop words it for the person (`US-DESKTOP-CHOOSE-PROVIDER`).
- **An address on this computer is the same whatever its scheme** (DEC-1971 amendment A1). A compatible server at an `https` address on this
  computer is checked exactly as its `http` form: who holds its port first, the request sent only
  when that is the person's own, and refused as above where the owner cannot be named. On this
  computer means `localhost` or a name under `.localhost` (a trailing dot allowed), any
  127.0.0.0/8 address, `::1` and `::ffff:127.x`, and `0.0.0.0` and `[::]`; the port is the one the address
  names, or 443 when it names none. The contract accepts any `https` address. An `https` address anywhere else is sent the request.
- **A name on this computer is called at the address the person's own server holds** (DEC-1971 amendment A2). A server the person runs at
  `http://localhost:<port>` often listens on 127.0.0.1 alone. In `http`, for a name or a wildcard
  (`localhost`, a name under `.localhost`, `0.0.0.0`, `[::]`), when the person's own listener holds
  the port on one or more loopback addresses and no other user's listener is on it, the builder
  calls that address itself, 127.0.0.1 first, else `::1`, so the name is never looked up. Another
  user's listener on the port is refused in the words naming another user; nobody on it is
  "not answering". In `https` the address is never rewritten, since the certificate is checked
  against the name: it is sent only when the person's own listeners hold both 127.0.0.1 and `::1`,
  and refused otherwise with `endpoint-untrusted` and words naming no other user: "Sovrium could not
  make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1
  in its address instead of localhost." / « Sovrium n’a pas pu s’assurer que cette adresse ne mène
  qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la
  place de localhost. » Another user's listener seen on the port keeps the "another user" words in
  `https` too. A literal address (127.0.0.0/8, `::1`) is called as written. The
  contract accepts such an `http` address for the person's own server ("Another service"), with
  its port: `localhost`, a name under `.localhost` (a trailing dot allowed), `0.0.0.0` and `[::]`,
  beside the loopback literals 127.0.0.1 and `[::1]`; any other `http` address is refused. A local model's address stays a loopback literal. A host with an empty label
  (`localhost..`, `a..localhost`, a leading dot, `..`) is no address on either side, in `http` and
  `https`: one trailing dot is the only one allowed. The contract refuses such a frame as invalid,
  and the builder, handed one all the same, refuses the choice `endpoint-untrusted` and sends
  nothing to it, never handing such a name to the system's resolver.
- **A request runs only on the AI its check passed**. A
  request is bound to the AI whose check it waited on. If the person chooses another AI while
  that check, or the save before the request, is pending, the request answers `no-provider` and reaches neither AI; the next request checks the new one. An AI
  whose check refused it is never sent a request. For an address on this computer, nothing is
  ever sent to the address as the person kept it before its check passes: only to the loopback address the check named.
- **A check before an AI is kept says what a request would say** (DEC-2126 amendment A2). `sovrium assist --check` refuses the same addresses as a request, with the same words: another user is named only when one was seen on the port.
- **A failed call is worded for the AI it was made to** (DEC-2126 amendment A4). The person may
  choose another AI while a call is waiting. If that call then fails, its cause and its advice are
  those of the AI that failed, never of the one chosen since, which was asked nothing.
- **"Nothing was sent" is said only of a request no AI received** (DEC-2126 amendment A4). A request
  that asked a question has already reached an AI. If the AI is refused when the person answers, the
  words say that nothing more was sent. Before a change, the three refusals become: "The AI on this
  computer cannot be trusted: another user of this computer may be running it. Nothing more was
  sent. Choose another AI in Settings." / « L’IA de cet ordinateur n’est pas sûre : un autre
  utilisateur de cet ordinateur l’a peut-être lancée. Rien de plus n’a été envoyé. Choisis une autre
  IA dans les Réglages. » (when nothing was sent, the same with "Nothing was sent." / « Rien n’a été
  envoyé. »); "An AI on this computer cannot be used on this
  system yet, so nothing more was sent. Choose another AI in Settings." / « Une IA sur cet ordinateur
  ne peut pas encore être utilisée sur ce système, donc rien de plus n’a été envoyé. Choisis une
  autre IA dans les Réglages. »; "Sovrium could not make sure this address reaches only your AI, so
  nothing more was sent. In Settings, write 127.0.0.1 in its address instead of localhost." /
  « Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien de plus n’a été
  envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost. » After a change, the words of amendment A3 say it.

### Proofs

- `CLI-ASSIST-062`, `-063` and the regression: `specs/cli/commands/assist-no-ai.spec.ts`, end to
  end against the scripted account.
- `CLI-ASSIST-064`: a unit test co-located with `src/cli/commands/assist-no-ai.ts`, which holds the check and the save open and lands `provider: null` while
  each is pending. An end-to-end spec cannot
  place that frame deterministically: the check and the save answer within milliseconds and the
  scripted account offers no way to hold them, so any E2E would race the builder and pass or fail
  by timing.
- `CLI-ASSIST-069`: two unit tests. No end-to-end spec can force
  an owner that cannot be named on macOS or Linux: the platform is read from the process, and the engine has no setting that overrides it. Beside
  `src/infrastructure/ai/local-model-endpoint.ts`: the owner of a port, read on a system other than
  macOS and Linux (the platform handed in, as a parameter of the reading function), is
  `unchecked`. Beside `src/cli/commands/assist-provider.ts`: `checkLocalEndpoint` handed an
  `unchecked` owner answers `refused` with `endpoint-untrusted`, never asks the version and never
  opens a connection, and `errorWords` for that refusal gives the sentence above in each language.
  The half one user can see stays `CLI-ASSIST-015`: an owner that is the person's own is still sent
  the request.
- `CLI-ASSIST-070`: unit tests beside `src/cli/commands/assist-provider.ts`, for the same reason as `-069`. `localEndpointOf` answers each of
  `https://localhost:8443/v1`, `https://api.localhost:8443/v1`, `https://localhost.:8443/v1`,
  `https://localhost/v1`, `https://127.0.0.1:8443/v1`, `https://127.42.0.7:8443/v1`,
  `https://[::1]:8443/v1`, `https://[::ffff:127.0.0.1]:8443/v1`, `https://0.0.0.0:8443/v1` and `https://[::]:8443/v1` with
  that address, as a server whose owner is checked (`localModel: false`), exactly as it answers
  `http://127.0.0.1:8443/v1`; and nothing for `https://models.example.com/v1`,
  `https://192.168.1.20:8443/v1` and `https://localhost.example.com/v1`, which are not on this
  computer. `checkLocalEndpoint` handed `https://localhost:8443/v1`, `https://[::1]:8443/v1`,
  `https://0.0.0.0:8443/v1` and `https://[::]:8443/v1` on a system whose owner cannot be named answers `refused` with
  `endpoint-untrusted`, never opening a connection.
- `CLI-ASSIST-071`: unit tests beside `src/cli/commands/assist-provider.ts`, for the same reason as
  `-069` (no end-to-end spec can place another user's listener, nor a listener on one loopback
  address only, deterministically on every runner). `callAddressOf`, handed an address and the
  owner of each loopback address it may reach (as `listenersVerdict` gives it for that address
  alone), answers the address to call or why nothing is sent: `http://localhost:1234/v1`, a name
  under `.localhost`, `localhost.`, `0.0.0.0`, `[::]` and `http://localhost/v1`, held by the person
  on 127.0.0.1 only, are called at `http://127.0.0.1:1234/v1` (or `http://127.0.0.1/v1`); held on
  both, at 127.0.0.1; on `::1` only, at `http://[::1]:1234/v1`; another user's listener is refused
  `endpoint-untrusted` with the "another user" words; nobody is left to the check that it answers;
  an owner this system cannot name is refused as in `-069`. In `https`, held on both, the address
  is called as written; on one only, refused `endpoint-untrusted` with the new words in each
  language, which name no user. A literal address is called as written. On macOS and Linux,
  `checkLocalEndpoint` for `http://localhost:<port>/v1` with a listener of this process on
  127.0.0.1 only answers `ok` with the address to call, `http://127.0.0.1:<port>/v1`, and for its
  `https` form the refusal with the new words. The chat request of the turn is then made at the
  address the check answered.
  The contract's half is pinned by the shared vectors beside
  `src/domain/models/api/config/builder-channel.ts`, read by `builder-channel.test.ts` and by the
  desktop's own contract test: `http://localhost:1234/v1`, `http://api.localhost:1234/v1`,
  `http://localhost.:1234/v1`, `http://0.0.0.0:1234/v1` and `http://[::]:1234/v1` accepted for an
  `openai-compatible` key; `http://localhost.example.com:1234/v1`, `http://localhost/v1` (no port)
  and `http://127.0.0.2:1234/v1` refused. A host with an empty label is pinned by the same vectors:
  `https://localhost..:8443/v1`, `http://localhost..:1234/v1`, `https://a..localhost:8443/v1`,
  `http://a..localhost:1234/v1`, `https://.localhost:8443/v1`, `http://.localhost:1234/v1` and
  `https://..:8443/v1` refused, `https://localhost.:8443/v1` accepted. The builder's half is
  proven in `src/cli/commands/assist-ai-choice.test.ts`: each of the six addresses above (the
  port that of a server of the person's own on 127.0.0.1), chosen then sent a request, answers
  the choice `endpoint-untrusted` and the request an error, with no call attempted at any
  address.
- `CLI-ASSIST-073`: unit tests in `src/cli/commands/assist-ai-choice.test.ts`, for the same reason
  as `-064` (no end-to-end spec can land a choice of AI while a check is pending). Each holds the
  request's check of a local model open, lands another choice meanwhile, then lets the check
  pass, with every address a call is attempted at recorded. Another AI chosen: the request
  answers `no-provider`, and no model call reaches either AI. An AI chosen whose check refuses
  it (nobody on its port): no model call reaches it, and the request answers `no-provider`. An
  AI chosen at `http://localhost:<port>` whose own check is still pending: the request answers
  `no-provider`, no call is ever attempted at the name, and a request made once that check
  passed calls `http://127.0.0.1:<port>/api/chat` alone.
- `CLI-ASSIST-099`, `-100`: end to end in `specs/cli/commands/assist-no-ai.spec.ts`. A check refused
  on an answered question or card needs unit tests, for the same reason as `-069`: for each error
  code and each kind of refusal, in both languages, a request with one change card names that change,
  asks only for what is missing, and never asks to send a message.
- `CLI-ASSIST-098`: end to end in `specs/cli/commands/assist-no-ai.spec.ts` for the address that
  could not be verified (`https://localhost`, the person's server on 127.0.0.1 alone). The system
  that cannot name who runs the AI needs a unit test, for the same reason as `-069`.
- `CLI-ASSIST-102`, `-103`: end to end in `specs/cli/commands/assist-no-ai.spec.ts`. The other two
  refusals of `-103` are held by a unit test of the words
  (`src/cli/commands/assist-failure-words.test.ts`), for the same reason as `-069`.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Status |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ASSIST-062              | GIVEN the person's own account in use, WHEN the desktop says no AI may be used now, THEN the builder answers that no AI is in use, and the next request is answered that an AI must be chosen first, with nothing sent to that account                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-ASSIST-063              | GIVEN a request of two changes running with the person's own account, WHEN the desktop says no AI may be used now, THEN the request stops at once, the change already made stays, nothing more is sent to that account, and the request ends for want of an AI                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-ASSIST-064              | GIVEN a request still waiting before it runs, on its AI's check or on the save made before it, WHEN the desktop says no AI may be used now, THEN that request ends saying an AI must be chosen first, and never goes unanswered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | [ ]    |
| CLI-ASSIST-069              | GIVEN a local model, or a compatible server at a loopback address, on a system where the builder cannot name who holds its port, WHEN a request would be sent to it, THEN the builder refuses it as an AI on this computer it cannot use, saying nothing was sent and naming no other user, and sends it nothing, not even a version check                                                                                                                                                                                                                                                                                                                                                                           | [ ]    |
| CLI-ASSIST-070              | GIVEN a compatible server at an https address on this computer (localhost or under .localhost, 127.0.0.0/8, ::1, ::ffff:127.x, 0.0.0.0, [::]), WHEN a request would be sent to it, THEN the builder checks who holds its port as for http and refuses it unless it is the person's own; an https address elsewhere is sent                                                                                                                                                                                                                                                                                                                                                                                           | [ ]    |
| CLI-ASSIST-071              | GIVEN a compatible server at a name or wildcard address on this computer (localhost, under .localhost, 0.0.0.0, [::]), in http or https, whose port the person's own server holds on 127.0.0.1 or ::1 only, WHEN a request would be sent to it, THEN in http the builder calls that loopback address itself, never the name, and in https it sends nothing and says it could not make sure the address reaches only the person's AI, naming no other user; another user's server on the port is still refused as another user's; an http address of this kind is a valid choice, never refused as not https; a host with an empty label (localhost.., a..localhost, a leading dot) is never called, in http or https | [ ]    |
| CLI-ASSIST-073              | GIVEN a request waiting on the check of the AI in use, WHEN the person chooses another AI before that check ends, THEN the request answers that an AI must be chosen first and reaches neither AI; an AI whose check refused it is never sent a request, and an address on this computer is called only at the loopback address its check named, never as the person kept it                                                                                                                                                                                                                                                                                                                                         | [ ]    |
| CLI-ASSIST-098              | GIVEN an AI on this computer refused because its address could not be verified, or because this system cannot name who runs it, WHEN the desktop checks it with `sovrium assist --check`, THEN the answer says what a request would say, and never that another user runs it                                                                                                                                                                                                                                                                                                                                                                                                                                         | ⏳     |
| CLI-ASSIST-099              | GIVEN a request that had already changed the app, running or waiting on the person's answer, WHEN no AI may be used any more, THEN the request ends saying what was done, that it stays, that something may be missing and to ask only for that, in the person's language, and never asks for the same message again                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-ASSIST-100              | GIVEN a request that had changed nothing, WHEN no AI may be used any more, THEN the request ends saying to choose an AI, then to send the message again, and names no change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-ASSIST-102              | GIVEN a request waiting on the AI it was sent to, WHEN the person chooses another AI and the first one then stops answering, THEN the request ends with the words of the AI that failed, and never names the one chosen since                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-ASSIST-103              | GIVEN a request already sent to an AI, which asked a question before any change, WHEN the AI in use is refused as the person answers, THEN the request ends saying that nothing more was sent, never that nothing was; a request no AI received is still said not to have been sent                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-ASSIST-NO-AI-REGRESSION | The builder drops the AI in use and stops its request when no AI may be used, end to end against the scripted account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |

### Implementation References

- **Contract**: `src/domain/models/api/config/builder-channel.ts` (`BuilderProviderFrameSchema`, which accepts `null`) and `builder-channel-vectors.json` (an accepted `provider: null`, a refused
  frame with no `provider`), which the desktop's native side reads in `cargo test`.
- **Builder**: `src/cli/commands/assist-ai-choice.ts` (`onProvider`, the hold a choice builds), `src/cli/commands/assist-session.ts` (`onMessage`, `onStop`),
  `src/cli/commands/assist-session-core.ts` (`ProviderHold`, `providerReady`), and the check form in
  `src/cli/commands/assist.ts`.
- **Desktop's half**: `desktop/src-tauri/src/builder_channel.rs` (the frame the shell writes).
