# Use Mode

> **Feature Area**: Desktop - Daily use
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1894, DEC-2182; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

There is no preview and no separate mode: the app on the right of the window is the person's real app,
running on this computer with their own data, and the panel on the left is all the desktop app adds.
Records the person and their team enter locally persist. The app starts with nothing invented, however
it was started (see "Sample data"). The panel can be hidden so the app fills the window, leaving a
narrow rail. Each app opens in its own Sovrium window and keeps running while others are open.

---

## US-DESKTOP-USE-MODE: Use my app every day on my own computer

**As a** business owner,
**I want to** use the app I built for my real work, with the chat out of the way,
**so that** the app is a working tool from day one, not a demo I have to rebuild elsewhere.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                       | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-USE-MODE-001 | GIVEN records entered in the local app, WHEN the app is closed and opened again, THEN every record is still there                                                                                               | [ ]    |
| APP-DESKTOP-USE-MODE-011 | GIVEN the window, WHEN the person hides the panel, THEN the app fills the window beside a narrow rail (the app's logo, Chat, Context, History, Settings), and one choice on the rail brings the panel back      | ✅     |
| APP-DESKTOP-USE-MODE-012 | GIVEN an app open and a second one opened, WHEN the second app starts, THEN the first keeps running in its own window, and neither app's data is touched                                                        | [ ]    |
| APP-DESKTOP-USE-MODE-013 | GIVEN the window, WHEN the person looks at the panel, THEN it holds three tabs, Chat, Context and History, with Chat open first, and choosing a tab shows it without changing the app on the right              | ✅     |
| APP-DESKTOP-USE-MODE-014 | GIVEN the window, WHEN the panel first shows, changes width or is hidden, THEN the app beside it fills exactly the rest of the window, with nothing hidden under the panel or the rail                          | ✅     |
| APP-DESKTOP-USE-MODE-016 | GIVEN the panel hidden to its rail, the app's side sized to the rail, WHEN the person brings the panel back from the rail, THEN it opens at its full width, its tabs work, and the app beside it fills the rest | ✅     |
| APP-DESKTOP-USE-MODE-017 | GIVEN a computer set to a time zone, WHEN an app opens in the window, THEN its hours, its days and its scheduled work follow that zone, unless the app's own environment file names another                     | [ ]    |

### The computer's own time (`-017`)

An app with no time zone of its own runs in UTC (`US-INFRASTRUCTURE-OPERATOR-TIMEZONE`), which is right for a server nobody has set and wrong for a person's own computer: a reminder set for six in the evening leaves an hour or two late, and a list of what is due today turns over in the middle of the night.

The shell gives the computer's zone to the engine as `SOVRIUM_TIMEZONE`, when it starts it. What the native side's tests prove, on folders and system files written for the test:

- **The computer's zone is passed** when nothing else names one, read again at each start; an app already open keeps the zone it started with.
- **The app's own zone wins**: when an environment file the engine reads in the app's folder gives `SOVRIUM_TIMEZONE` a value, the shell passes nothing. It has to look first, because a variable passed to the engine beats those files. An empty value, a commented line and `.env.example` name no zone.
- **A zone the shell was itself launched with is kept**: it is not replaced by the computer's.
- **No readable zone passes nothing**, and neither does a name the engine would refuse: the engine does not start on a zone it does not know, so the app runs in UTC instead of failing to open.

One assertion on the built application, inside the test that starts the app for contacts and deals (`specs/desktop/bundle/start-project.spec.ts`, `APP-DESKTOP-START-PROJECT-012`): once the owner's account is made, the app's own page names the computer's zone. The page that asks for the account names none, so it cannot be read earlier. It proves nothing on a computer set to UTC, and what the zone changes in an app stays the engine's (`US-INFRASTRUCTURE-OPERATOR-TIMEZONE`).

### Sample data

No start of the desktop app loads any (DEC-2182), a link to a package that holds some included (`US-DESKTOP-START-PROJECT-005`), so nothing marks a sample there and nothing removes one. `APP-DESKTOP-USE-MODE-002` to `-010` described the mark, the line, the button, its confirmation and the way back. They are withdrawn. No test carries one of these ids, and none is used again. On the command line, `sovrium seed --remove` takes out what `sovrium seed` loaded (`US-CLI-SEEDING-DATA-REMOVE-SAMPLE-RECORDS`).

### Implementation References

- **In the code**: the shell's supervision of one engine child (`desktop/src-tauri/src/sidecar.rs`); each project already has its own data folder and port.
- **Related**: `US-DESKTOP-START-PROJECT-002` (an app of the catalogue starts with no record), `US-DESKTOP-SEVERAL-WINDOWS`, `US-DESKTOP-PUT-ONLINE`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/use-mode.spec.ts`): `-011`, `-013`, `-014` and `-016` (the native side played: the page is sized to each width the panel reports). By the native side (`cargo test`, packaging tier): `-001`, `-012` and `-017`. `-017` is built and proven there and by the assertion above; its row stays open because no end-to-end test carries the id.
