# People Sign In, Then See What I Asked For

> **Feature Area**: App changes - sign-in made and found by conversation
> **Role**: Business owner
> **E2E Specs**: `specs/ai/sign-in-by-conversation.spec.ts`, `specs/ai/edit-operations.spec.ts`
> **Contract**: [`US-AI-EDIT-OPERATIONS`](edit-operations.md) · DEC-1938, DEC-1942, DEC-1943, DEC-1944, DEC-1950 and DEC-1956 in [decisions.md](../../decisions.md)
> **Companion Stories**: [the app opens signed in](../desktop/app-pane-sign-in.md) (`US-DESKTOP-APP-PANE-SIGN-IN`)

## Context

A person asks for "a page of my suppliers that I see after signing in", in those words, to whichever
AI they use, the smallest one included. Sign-in is part of every app: the accounts, the sign-in page
and the first administrator are built in. So the person never decides how sign-in works, and the AI
never has to plan it: the page or the rule that needs sign-in turns it on, with the plain default,
and the answer says what was chosen. Nothing becomes visible to more people on the way.

---

## US-AI-SIGN-IN-BY-CONVERSATION: Have my app ask people to sign in, by asking for what they should see

**As a** business owner,
**I want to** ask for a page or a rule for the people who sign in, and find my app asking them to
sign in, with my own account first,
**so that** I keep my records to my team without learning how sign-in is built.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-087             | GIVEN an app without sign-in whose catalogue page and products visitors can open, WHEN a page of bookings for signed-in people is added, THEN nothing is held, nobody can sign up by themselves, the products stay open, and a signed-out visitor of the bookings page is sent to sign in, the catalogue still open                                                                                                                                                                                                                                             | ✅     |
| CLI-OP-088             | GIVEN bookings anyone may see, WHEN a page of them for signed-in people is added, THEN the page is added, the bookings stay visible to anyone, and the summary says so and hands over the rule that keeps them for signed-in people                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-OP-089             | GIVEN any app, WHEN a kind of thing called Users, or Utilisateurs, is added, THEN it is refused and nothing is written, the summary saying the people who sign in are built into the app, while Employees are added as a kind of thing like any other                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-OP-090             | GIVEN an app with sign-in and one without, WHEN the sign-in page is searched for as login or as connexion, THEN the first answers with the sign-in page to open, and the second says nobody signs in yet and how a page for signed-in people turns it on; nothing is written                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-030           | A bare `init` writes an app people sign in to with email and password, where nobody signs up by themselves, in `app.yaml` and in `app.ts`, and the app validates                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-OP-092             | GIVEN an app nobody signs in to, WHEN a page of bookings for signed-in people is added from the terminal, THEN the answer says first that sign-in is on, then how a first administrator is made: a printed account under dev, a one-time token a started app prints, or admin create                                                                                                                                                                                                                                                                            | ✅     |
| CLI-OP-093             | GIVEN an app nobody signs in to whose bookings are already kept for signed-in people, WHEN that rule is asked for again, THEN sign-in is turned on and listed first among what changed, with the sign-in page to open, and the answer never says nothing was changed                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-OP-094             | GIVEN an app nobody signs in to with long names, WHEN a page for signed-in people is added and the answer is cut to fit, THEN the sentence saying sign-in is on still opens the answer                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-OP-095             | GIVEN any app, WHEN a kind of thing is called User accounts, or Comptes utilisateurs, or Members is renamed Users, THEN each is refused and nothing is written, while a kind of thing called Members is added like any other                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-OP-096             | GIVEN suppliers added with a Portal password and a Mot de passe Wi-Fi, WHEN they are added, THEN both details are stored and never shown back, the answer says so, and a Passport number detail is shown as usual                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-OP-098             | GIVEN an app anyone can sign up to, WHEN suppliers are added, THEN they are added and the answer says anyone can get in by themselves and so see and change them, listing sign-up as what stays open to anyone; in an app where nobody signs up by themselves it says neither                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-OP-099             | GIVEN suppliers added with Passwords, Wi-Fi passwords, mots de passe, a Mot-de-passe and a MotDePasse, WHEN they are added, THEN each is stored and never shown back, while a Passport number and a Passage detail are shown as usual                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-OP-100             | GIVEN suppliers whose Portal code is shown to members, WHEN it is renamed Portal password, THEN it is stored and never shown back from then on, the values already kept staying stored, and the answer says so                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-OP-101             | GIVEN suppliers added with a Portal password, WHEN they are added, THEN the answer says the password is never shown back and that people who sign in to the app already have their own password, built in                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-OP-114             | GIVEN a blank app where people sign in, WHEN a form page is asked for with no kind of thing, or for a kind of thing called Connexion or login, THEN nothing is added and the answer says people already sign in, at the app's sign-in page; with no kind of thing it names the missing one and that the app tracks nothing yet, and for a kind of thing the app does not track it names the call that adds it first, then the page again; in an app nobody signs in to, the same request names the missing kind of thing and the kinds of things the app tracks | ✅     |
| CLI-INIT-032           | GIVEN an empty folder, WHEN a blank app is made in French, THEN its description is in French, French is the app's language, it still starts with sign-in and validates, and its home page is served in French                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-SIGN-IN-REGRESSION | Sign-in turned on by a page, kept by a rule, found by a question, and present from a blank app, end to end                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |

### What it means

- **The plain default.** Email and password, nobody signs up by themselves, the built-in sign-in
  page. Every account comes from the owner. The owner's own first account is made where they are:
  in the desktop app, the app's window asks for it; from a terminal, `sovrium dev` prints one, a
  started app prints a one-time token for it, and `sovrium admin create` makes one. Turning sign-in
  on this way opens nothing: what visitors could see, they still see.
- **The answer says sign-in first.** Sign-in is named first among what changed, with its page, and
  its sentence opens the answer, so a cut answer never loses it. "Nothing was changed" is said only
  when nothing was written.
- **A password is never shown back.** A detail named for a password (password, passcode, mot de
  passe, in the singular or the plural, written with spaces, hyphens or as one joined word) is
  stored and never shown to anyone, the owner included, and so is a detail renamed so: the values
  already kept stay stored and are no longer shown. The answer adds that the people who sign in
  already have their own password, built in. "Passport" and "passage" are other words, and an
  abbreviation is not read as a password, so the answer can be predicted.
- **A new kind of thing says who can reach it.** In an app anyone can get into by themselves (an
  open sign-up, or a guest way in), "every signed-in member" means anyone: the answer says so and
  lists sign-up as what stays open, and the desktop app asks the owner first.
- **A page never narrows a rule.** Over a kind of thing anyone already sees, a page for signed-in
  people is added and the kind of thing stays open; the answer hands over the rule that keeps it for
  them, because another public page may rely on it.
- **The accounts are built in.** A kind of thing named for them ("Users", "User accounts",
  "Accounts", "Utilisateurs", "Comptes"), added or renamed so, is refused, and the answer says how
  to keep a page for signed-in people. The list is short on purpose, so the answer can be predicted. People the business keeps track of (employees, club members, patients) are a kind of thing
  like any other.
- **The sign-in page can be found.** Asked where the login or sign-in page is, the answer is that
  page; in an app nobody signs in to yet, the answer says how a page for signed-in people turns it on.
- **A blank app starts with sign-in**, so the question rarely arises at all.

The rules that turn sign-in on from a page or a rule (`CLI-OP-038` to `CLI-OP-041`) are criteria of
[`US-AI-EDIT-OPERATIONS`](edit-operations.md), where each operation is described.

### Implementation References

- The operations: `src/domain/models/app/edit-operation-screen-plan-service.ts` (`set_access`,
  `add_page`), `src/domain/models/app/edit-operation-plan-service.ts` (`add_entities`,
  `where_is`).
- The blank scaffold: `src/cli/commands/init/default-scaffold.ts`.
