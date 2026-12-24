# Troubleshooting: the Sovrium App

> A window that opens on nothing, a project that never starts, a change that does not appear, and an app whose two halves disagree about the version.

Use when the person asks: "the app window is blank", "my project never starts", "I changed something and nothing happened", "the app says the versions differ".

Problems with the app's window. The operating system's warnings on a fresh download are in **Troubleshooting: the App's Download Warnings**; the engine's own errors are in **Troubleshooting: Startup & Config**.

## Operation

No operation ships for this yet: the fixes are settings of the app, listed below. When a change seems missing, the engine's check of the project folder is:

```bash
sovrium validate app.yaml
```

## Config

A change that did not appear: check, in this order.

1. **Did the save load?** Sovrium refuses a configuration it cannot read and keeps serving the previous version. The app says so; **Check the configuration** in settings checks on demand.
2. **Does the change need a restart?** Changes to the database schema, background jobs, credentials or connected services restart the engine, which takes a moment longer. **CLI Overview** lists those keys.
3. **Is it the change you think?** Undo goes back one accepted version. See **Undo and Reset**.

## Constraints

- The window is blank: on Linux, some driver and desktop combinations leave the window blank while the app runs fine. Turn on **Open in your browser instead of this window** in settings. The app opens in the default browser and shows the port it is on. The project and its data are unaffected.
- The app opens but the project never starts: open **What Sovrium said** in settings. It holds everything the engine has written, including why it refused a configuration. The app retries the engine three times before giving up.
- On macOS the engine listens on `[::1]`, not `127.0.0.1`. A browser or script pointed at the IPv4 address gets a refused connection. Use the address the app shows.
- The window and the engine disagree about the version: an update reached one half only. Settings shows both numbers when they differ. Reinstall the app to bring them back in step; the project folder is not touched. The same mismatch makes **Connect your AI** report that the engine does not answer the command.

## Prove it live

After the fix, the window shows the project, and the change you made is on the page. Going back a version: **Undo and Reset**; what the app is and where the project lives: **The Sovrium App**.
