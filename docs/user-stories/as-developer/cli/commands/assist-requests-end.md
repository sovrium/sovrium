# A Builder Request Always Ends

> **Feature Area**: CLI - the desktop app's builder process (stdio, keyed JSON lines)
> **Command**: `sovrium assist --apps <list file> --app <id>` (started by the desktop app; never typed by the person)
> **E2E Specs**: `specs/cli/commands/assist-requests-end.spec.ts`
> **Decisions**: DEC-1956 (a request always ends, Stop always answers, the engine's answer that steers a page asked for with no kind of thing), DEC-1957 (Stop cancels the model call in flight, a give-up after a partial success, no plan card), DEC-1958 amendment A1 (a no on any card ends the request), DEC-1963 (the builder's examples name real things and never contradict the engine), DEC-2126 with its amendments A2 (the cause of a failed AI call, how long to wait, and a failure after a change) and A4 (a failure of Sovrium itself)
> **Companion Stories**: [the desktop editor's builder](./assist.md) (`US-CLI-COMMANDS-ASSIST`, the contract these criteria extend) · the person's side: [edit the app live](../../../as-business-owner/desktop/edit-live.md) (`US-DESKTOP-EDIT-LIVE`, `APP-DESKTOP-EDIT-LIVE-024` to `-026`) · [sign-in by conversation](../../../as-business-owner/ai/sign-in-by-conversation.md) (`CLI-OP-114`)

---

## US-CLI-COMMANDS-ASSIST-REQUESTS-END: Every request the person sends ends, in words they can act on

**As a** person who changes their app by talking to it in the desktop app,
**I want to** see every request I send end, with what was done, what was not and what I can try next,
**so that** the window is never left busy and I always know how to go on.

**Status**: `[x]` Complete

### Rulings

- **A request ends in one of three ways**: `done` (the builder's own words in a `content` frame
  just before it), `stopped`, or `error`. Nothing is left waiting on the person unless a card or a
  question with choices asks for an answer.
- **The give-up is words, not a question.** When the retries are spent, the builder says what it
  understood, what it could not do and why, and one example request to try, quoted, in the
  person's language, with no operation name; then `done`. The next message is a new request, sent
  with the conversation so far.
- **Stop always answers at once**, for a request waiting on the model, one waiting on a card and
  one waiting on a question: `stopped`, with what was kept and what was not done. A model call in
  flight is cancelled; a write already started finishes and is listed.
- **A no on a confirmation card ends the request** (any card: data lost, records opened to
  anyone, records sent outside the app, sample data removed, going back). Nothing is written, the
  builder answers `done`, not `stopped`, and the model is not asked to go on: the person said no
  to what the request was for, and asking again is a new request. Changes the request made before
  the card stay, each with its own card.
- **A give-up after a partial success** says what was done, then what was not, then one request to
  try; "nothing changed" is said only when nothing was written.
- **No plan card.** The builder sends no `plan` frame: its steps say what is being done. The
  model's own text beside its calls is never sent to the panel.
- **The engine steers.** A page asked for with no kind of thing is answered with what is missing,
  what the app holds and the call that makes a kind of thing; in an app people sign in to, a form with no kind of thing or a sign-in-named one is answered with the sign-in page the app has (`CLI-OP-114`). The core request, in French and in English, ends with the list asked for.
- **The builder's examples never steer the other way.** An example in the builder's instructions
  names the real things of a business ("Suppliers"), never a stand-in a model takes as a name
  ("what they want to see", "something", "X"); and none tells the model to do what the app's
  description or an operation rules out or does: add a page or a kind of thing for
  signing in where sign-in is on (a new app has it), or a list page for a kind of thing it has
  just added, which already gets one.
- **What a provider attaches to a tool call goes back with it.** Some providers sign the call they
  make and refuse the rest of the request when the signature is missing. The builder returns it
  unread and unchanged (DEC-2104).
- **An AI that cannot answer is named as the cause.** Too busy, or the limit reached for now: wait a
  few minutes and, if it still does not answer, wait until tomorrow or choose another AI. No length
  of wait is promised, since a limit can last a minute, a day or a month. No credit left, or a
  spending limit reached: add credit, raise the limit, or choose another AI, then send the message
  again. A model call that fails is never said to be "on our side", whatever the provider answered.
- **The advice fits where the AI runs** (DEC-2126, amendment A2).
  - _Does not answer_: an AI on this computer is one to check that it is running. With an online
    account, the person tries again first, then checks the connection or chooses another AI: the
    reply may have come too late, or been one the builder cannot read.
  - _Refuses_: only an online account is said to have refused a key. Ollama was given none by the
    person, who checks that they are signed in to their Ollama account. Another server on this
    computer is set up again.
  - _Does not know the model_: "not installed on this computer" is for Ollama only. Anywhere else
    the address may be the wrong one, so the model set for the AI was not found, and the person
    sets their AI up again.
- **"Send your message", not "again", where there may be no earlier one.** These three are also said
  when the person chooses an AI or when it is checked before it is kept.
- **A failure after a change says what was done.** The change stays, with its card, and the
  person is not asked to send the message again: a second send would make it twice. It is never
  silent either: something may be missing, and they ask only for that. The builder does not say that
  the rest was not made, because the change may have been all they asked for (DEC-2126).
- **A failure of Sovrium itself ends the request too** (DEC-2126 amendment A4). When the builder
  cannot go on for a reason of its own, such as a conversation it can no longer write down, the
  request ends with the `internal` error, once, and the next request is taken. The AI is not named:
  it did nothing wrong, and may not have been asked. Before a change: "Sovrium stopped working on
  your request. Send it again." / « Sovrium n’a pas pu aller au bout de ta demande. Envoie-la de
  nouveau. » After one: "Sovrium stopped working on your request. What was done stays in your app,
  but something may be missing: ask only for what is missing." / « Sovrium n’a pas pu aller au bout
  de ta demande. Ce qui a été fait reste dans ton app, mais il manque peut-être quelque chose :
  demande seulement ce qui manque. » One sentence in each language, wherever it is said: the window
  says the same ones when the builder itself ends (`APP-DESKTOP-EDIT-LIVE-024`, `-031`). A Stop that
  fails the same way ends the same way.
- **A going back ends too, and says how** (DEC-2174). It is no request, so its end names none. Done:
  the builder tells the change as it stands in History, "Went back to before: …", then the app's
  name. Not done: an `error`. A change that is no longer in History is said to be so, and so is a yes
  to a question that is closed: "That question is no longer open, so this yes did nothing. Ask again
  if you still want it." / « Cette question n’est plus ouverte : ce oui n’a rien fait. Redemande si tu
  le veux encore. » When the question belongs to a request that still waits on it, that request ends
  with these words. When the builder itself ends during a going back, the window says it.
- **What cannot be kept ends the request, and what can be made again is.** An answer, a step or a
  change that cannot be written to the conversation ends the request in the words above, rather than
  going on with a conversation that misses it. A folder of checkpoints that went away is made again,
  and the request goes on.

#### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ASSIST-051                     | GIVEN a request whose calls the model keeps getting wrong, WHEN the retries are spent, THEN the request ends: the builder says what it understood, what it could not do and why, and one example request to try, in the person's language and with no operation name, then the request is over and nothing stays waiting                                                                                                                                  | ✅     |
| CLI-ASSIST-052                     | GIVEN a request waiting on a confirmation card, WHEN the person chooses Stop, THEN the builder answers at once that the request stopped, with what was kept and what was not done                                                                                                                                                                                                                                                                         | ✅     |
| CLI-ASSIST-053                     | GIVEN a blank app where people sign in, and a model that first asks for form pages for "login", for a kind of thing it made up and for none, WHEN the person asks, in French and in English, for a sign-in page and then the list of suppliers, THEN the request ends with the suppliers added, a list page for signed-in people the change card opens, a sentence saying sign-in is already on, every step naming only what the app has, and no question | ✅     |
| CLI-ASSIST-054                     | GIVEN a model that writes its own plan beside its first call, WHEN the request runs, THEN the panel is given no plan, its first step says in the builder's words and the person's language what is being done, and the model's plan text is in no frame                                                                                                                                                                                                   | ✅     |
| CLI-ASSIST-055                     | GIVEN a request whose first call changed the app and whose next answer from the model is slow, WHEN the person chooses Stop, THEN the builder answers at once that the request stopped, listing the change it kept, and the model's answer in progress is cancelled                                                                                                                                                                                       | ✅     |
| CLI-ASSIST-056                     | GIVEN a request whose first call changed the app and whose later calls the model keeps getting wrong, WHEN the retries are spent, THEN the request ends saying what was done, what could not be done, and one request to try, in the person's language, never that nothing changed                                                                                                                                                                        | ✅     |
| CLI-ASSIST-060                     | GIVEN a request waiting on a confirmation card, WHEN the person says no, THEN the request ends there as an ordinary end, not a stop: nothing is written, no change is reported, and the model is not asked to go on                                                                                                                                                                                                                                       | ✅     |
| CLI-ASSIST-061                     | GIVEN a blank app where people sign in, WHEN the person asks for a sign-in page and then the list of suppliers, THEN every example in the builder's instructions to the model names real things of a business, never a stand-in such as "what they want to see", and none tells the model to add a page or a kind of thing for signing in, which the app's description says is already on                                                                 | ✅     |
| CLI-ASSIST-090                     | GIVEN the person's own account with a provider that signs its tool calls, as Gemini does, WHEN a request takes a tool call, THEN the next request gives that call back with its signature unchanged, and the request goes on to its end                                                                                                                                                                                                                   | ✅     |
| CLI-ASSIST-093                     | GIVEN the person's own account with a provider that answers it is overloaded, or that the limit is reached for now, WHEN they send a request, THEN it ends saying the AI is too busy or at its limit, to wait, and to choose another AI if waiting is not enough, in their language, never that a minute is enough nor that something went wrong on our side                                                                                              | ✅     |
| CLI-ASSIST-094                     | GIVEN an account with no credit left, WHEN the person sends a request, THEN it ends saying the account has no credit left or has reached its spending limit, what they can do about it and then to send the message again, in their language, whether the provider says so with its status or in its answer                                                                                                                                               | ✅     |
| CLI-ASSIST-095                     | GIVEN a request that changed the app, by a call of the model or by a tapped choice, WHEN the provider then fails, THEN the request ends saying what was done, that it stays, that something may be missing and why it stopped, and never that the rest was not made, nor to send the message again                                                                                                                                                        | ✅     |
| CLI-ASSIST-097                     | GIVEN a server the person runs on this computer, other than Ollama, WHEN it refuses their request or answers that it does not know the model, THEN the request ends saying which, and to set it up again or choose another AI, in their language, and never that a key was refused nor that the model is not installed                                                                                                                                    | ✅     |
| CLI-ASSIST-101                     | GIVEN a request Sovrium itself cannot go on with, before or after a change, WHEN it fails, THEN the request ends once, saying Sovrium stopped, and to send it again or, after a change, that what was done stays and to ask only for what is missing, in the language of the window, never blaming the AI; and the next request is answered                                                                                                               | ✅     |
| CLI-ASSIST-108                     | GIVEN a change made, WHEN the person goes back to before it and says yes, THEN the window is told once that the going back is done, in the words and the language of its new line in History, before the app's name is said again                                                                                                                                                                                                                         | ✅     |
| CLI-ASSIST-109                     | GIVEN a going back on a change that History does not have, or a yes to a question that is closed, WHEN the builder receives it, THEN the window is told which, in the person's language, and nothing is written                                                                                                                                                                                                                                           | ✅     |
| CLI-ASSIST-REQUESTS-END-REGRESSION | Every request ends: the give-up, Stop or a no on a card, the core request, the plan line                                                                                                                                                                                                                                                                                                                                                                  | ✅     |

### Implementation References

- **Turn loop**: `src/cli/commands/assist-session.ts` (the pause, the stop, the settle).
- **Retry and pause**: `src/application/use-cases/ai/assist-turn.ts`.
- **Words**: `src/cli/commands/assist-words.ts`.
- **The builder's instructions**: `src/cli/commands/assist-prompt.ts` (its examples; `CLI-ASSIST-061`).
  Its proof beside the module is a unit guard over every example, in each language: no stand-in,
  no sign-in page or sign-in kind of thing to add, no list page after adding the kind of thing,
  and a list-page example says that adding the kind of thing makes it.
- **The scripted model**: `specs/fixtures/fake-llm-server.ts` on Ollama's native wire.
- **A failure of Sovrium itself** (`CLI-ASSIST-101`): `src/cli/commands/assist-own-failure.ts`.
  The spec removes the folder the conversation is kept in; a Stop that fails is held by the unit
  tests beside that file.
