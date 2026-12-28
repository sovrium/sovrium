# The Sovrium App: Settings

> The desktop app's settings: the app's name, the AI it uses, the language, where the app lives, and updates.

Use when the person asks: "where are the settings of the Sovrium app", "change the name shown in Sovrium", "use another AI in the Sovrium app", "switch the Sovrium app to French", "stop the Sovrium app from updating itself".

Settings open from the app's name at the top of the panel. Only the name is changed from Settings; every other change to the app is asked in the chat, and no other setting edits the configuration file.

## What Settings holds

- **For this app**: **Name**, with **Rename**, then **Put online**, **Host it yourself**, **Passwords and keys**, **The app's folder**.
- **For all apps**: the AI in use, with **Change**, which opens the same AI choice as the first run, and under it one line saying the own key works best to build a whole app, then Sovrium Cloud AI; **Use your own AI tool**, which lets another AI tool on this computer change your apps; the language, French or English; update checks.

## Rename the app

**Rename** (also **Rename this app…** in the menu on the app's name) opens one box holding the app's name. Saving writes the new name to the configuration as the app's `displayName`, through the typed operation `set_brand` and the same checks as a change the AI makes; the identifier `name` stays, so the app's address and its data do not move.

- The new name shows at once at the top of the panel, in Settings, in the window title and in "Your apps".
- The rename is a History entry that **Go back** undoes.
- A rename sent while the AI is changing the app is saved once that change is done.
- The AI is not given `set_brand`: when the person asks it for a new name, point them to **Rename**.

## Passwords and keys

**Passwords and keys** lists the passwords and keys this app's configuration declares, each by the service it serves, and whether it is set. The list is read from the configuration alone, as `sovrium env declared --json` prints it. A value can be set, replaced or removed, never read back. It is kept in the computer's keychain under this app and handed to the app when it runs; it never reaches the AI, the chat or the app's folder.

- A value saved here is used at once: the app's engine restarts with it, and the value is written in no file of the app's folder.
- A password or key pasted into the message box is held on this computer and never reaches the AI; the chat offers **Open Passwords and keys**, which opens this sheet.

## Updates

The app updates itself, engine included, and installs an update only when its signature matches Sovrium's update key. The check asks `sovrium.com/desktop/latest.json`, then downloads from the matching GitHub release, and sends nothing about the person or the app. Switched off in Settings, the app contacts nothing.

After the update to 0.52.0, an app with a long automation run history can pause for short moments while it reads that history once, in the background. There is nothing to do.

## Constraints

- Refused as a name: an empty or blank name, a name on more than one line, a name over 100 characters. The box stays open with a sentence saying why; the configuration is unchanged.
- A key goes in the AI choice, never in the chat: a key pasted or typed into the message box is held on this computer and never reaches the AI.

## Prove it live

Renaming the app in Settings to "Atelier Lune & Fils" leaves `name` as it was, and History lists the rename. The configuration then reads:

```yaml
name: atelier-lune
displayName: Atelier Lune & Fils # what Rename wrote; name, the address and the data stay
```

## Next steps

- **The Sovrium App**: the first run, asking for a change, and several apps.
- **Undo and Reset**: the history, and going back a version.
