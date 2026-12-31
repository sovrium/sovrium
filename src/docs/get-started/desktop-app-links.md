# The Sovrium App: Open From a Link

> Open an app Sovrium ships, a published configuration or a starter app in the desktop app from one `sovrium://` link, after the person agrees.

Use when the person asks: "open this app in Sovrium", "start from this link", "someone sent me a Sovrium link", "install this starter app on my computer".

The installer registers `sovrium://` links on macOS, Windows and Linux. A link names one thing to start from:

- `sovrium://new?template=hiring` opens one of the apps Sovrium ships, by its name.
- `sovrium://new?url=https://example.com/app.yaml` opens a published configuration.
- `sovrium://new?bundle=https://example.com/crm.tar.gz` opens a starter app made by `sovrium bundle`.

The app checks the link, shows where it comes from and, for a bundle, whether it is **Verified** (signed with Sovrium's publisher key) and its name. It makes nothing before the person agrees. After the yes, the app is made as by a Welcome door, under `Documents/Sovrium`, in a Welcome window of its own when another app is open. **Forking a Published Config** and **Opening a Bundle** describe the checks.

From the command line, the same folders are made by `sovrium init <folder> --from-url <address>` or `--from-bundle <address>`; **Open an app I already have…** then opens the folder.

## Constraints

- A link can only make a new app: any verb but `new` is refused.
- A link names exactly one of `template`, `url` or `bundle`; none, or more than one, is refused.
- Refused: a template name Welcome does not offer.
- Refused: an address that is not `https`, or that carries a user name or a password.
- **Verified** says who published the bundle and that it has not changed since; it does not say the app is safe. An unverified bundle says that nobody can be named.
- Refused: a bundle with a file that does not match its list, an executable file, or a file that would land outside the app's folder. Nothing from a bundle runs before the yes.
- An app whose automations run code says so in the dialog, before the yes.
- The app opens with no records, even when its bundle carries sample data: the link leaves those files in the app's folder and loads none of them. When the app has sign-in, the person first makes the owner's account.

## Prove it live

On macOS, this shows the dialog naming the app:

```bash
open "sovrium://new?template=hiring"
```

After the yes, `Documents/Sovrium` holds a new folder, and `sovrium validate` run on it passes.

## Next steps

- **The Sovrium App**: the first run, asking for a change, and several apps.
- **Forking a Published Config**: the checks of a published configuration.
- **Opening a Bundle**: the checks of a starter app.
