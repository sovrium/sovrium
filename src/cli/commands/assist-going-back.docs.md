# Going Back on a Change

> In the desktop app, **History** puts an app back as it was before any change listed there. The AI in the chat has no undo: a wrong change is corrected by asking for another one.

Use when the person asks: "undo what the AI just did", "put my app back as it was this morning", "I lost a column, can I get it back?", "why won't it go back?".

## Operation

No operation ships for this. The person opens **History** in the app's window, clicks **Go back to before this change** and says yes to the card. An AI outside the desktop app corrects a wrong change with another one. From a terminal, in the app's folder, an earlier version of the files comes back, without the values (**Config History and Reset**):

```console
$ sovrium history
$ sovrium history restore 2 app.yaml
```

## Constraints

- One line per change, renames and goings back included, newest first; of earlier windows, the newest 50 within 90 days. A stopped request is listed with no way back.
- Going back always asks first. The card says how many later changes go too, counts the records that stay or the values that would go, and names the values that cannot come back. One that opens records to anyone, sends some outside or brings back an automation acting by itself says so.
- It is itself a new line on top, which can be gone back on. Nothing leaves the list.
- Every file of the app returns to what it held, one key aside (`allowDestructive`, below). The files requests created since go with it; one the person added stays.
- Records stay, those added since included.
- Not brought back: records deleted since, and the values of a kind of thing removed whole.

## Constraints on values

- Values go after the yes when the app put back has no place for them: a detail the change added, a choice it added, a kind they no longer fit. The card counts them first; blank text is not counted. Their kind of thing then carries `allowDestructive: true`, as when the AI removes a detail. Going back on that brings them back.
- Values come back when a change the person agreed to had taken them: a removed detail, a choice that went, a kind some did not fit. Up to 100,000 values of each detail. A value entered since is kept while the app still holds the detail; once the app has started without it, going back returns the values as they were when it was removed. The files of an attachment detail come back with it. In the app that runs beside the window, a page already open is drawn again to show them.
- When the app that runs has not taken the files put back, the new line ends with the values still missing: "Not back yet: 2 note of steps." Go back on that same change once more.
- When a change or a going back did not finish, the top line says so and can be gone back on: "Going back stopped on the way: …" or "A change was left unfinished." With no new line, nothing was done.
- The values are kept beside the change's line in History and last as long as it does: 90 days, among the newest 50 lines of earlier windows. They come back once.
- The card says what has no copy, before any yes: "Values that cannot come back: 5 phone of clients." That is values past the 100,000, a copy that could not be written, or the numbers the app gives by itself, which it gives again. With no number: a detail an AI outside the desktop app removed, one renamed while the app was stopped, or one that went in a change an earlier version of Sovrium listed.

## Constraints on refusals

Nothing is written when:

- the change added a kind of thing that now holds records: it says so at once, with their number (3 suppliers), those in the trash included. Delete them for good in the app first, then go back;
- a detail every record must fill would lose its value, with no default to take its place;
- a file it would take away was changed outside the chat since;
- it brings back a file of a hidden folder or a protected location, or goes through a link out of the project;
- a file belongs to another account, or the app put back would not load, or the app that runs, else its database, refuses it.

## Prove it live

After going back, the change's card in History has a line "Went back to before: …" above it, and `sovrium op where_is --json '{"query":"Due date"}'` in the app's folder no longer finds what the change added.
