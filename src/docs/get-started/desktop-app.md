# The Sovrium App

> A window around the engine: pick a starting point, get a project folder with one configuration file in it, and let the AI assistant you already use edit that file while the app reloads underneath.

The Sovrium app is the engine this manual describes, in a window. It runs the server for you, so editing the configuration is all that is left to do. Every project it opens is a folder you own:

```text
my-crm/
  app.yaml       # your configuration: the whole application
  .sovrium/      # the data directory: database, encryption key, lock, status
  public/        # static assets
```

The file is an ordinary Sovrium config. It runs unchanged under `sovrium start`, in Docker, on a server and in CI.

## Install it

Download the installer for your platform from the [download page](https://sovrium.com/download) and open it.

| Platform | What you get                                                     |
| -------- | ---------------------------------------------------------------- |
| macOS    | A `.dmg`: one for Apple silicon and one for Intel                |
| Windows  | An installer that installs for the current user, not the machine |
| Linux    | An AppImage you can run directly, or a `.deb`                    |

The engine is inside the app, so there is nothing else to install. A `sovrium` command already on your PATH is untouched: the app runs its own copy.

If your operating system warns you about the download, **Troubleshooting: the Sovrium App** explains each warning.

## Start a project

The app opens on a list of starting points. Each one makes a project folder and runs it:

- **A template**: the same set `sovrium init --template` offers. Choose a name and a location.
- **A folder you already have**, holding an `app.yaml`, `app.yml`, `app.json` or `app.ts`. With more than one, the app runs the first in that order.
- **An address**: a configuration published at an `https` URL. Sovrium downloads and checks it, then asks where the project goes. This is `sovrium init --from-url`, described in **Forking a Published Config**.

The first start takes longer than the ones after it, because it creates the database.

:::details When an address is refused or saved differently

- The address must be `https` and carry no user name or password.
- A configuration written as TypeScript is refused.
- The project saves it as `app.json` for a `.json` address and `app.yaml` otherwise, and records the source beside it.
- **Create project** downloads the address again. If the document changed since the dialog showed it, nothing is written: open the address again.

:::

## Open a project from a link

The installer registers the app for `sovrium://` links on macOS, Windows and Linux. A link opens the app, which asks before it creates anything and lets you choose the folder:

```text
sovrium://new?template=airtable
sovrium://new?url=https://example.com/app.yaml
sovrium://new?bundle=https://example.com/crm.tar.gz
```

A `bundle` link opens a starter app made by `sovrium bundle`, with its files and usually some demo data. Sovrium downloads and checks the archive first, the way **Opening a Bundle** describes. The dialog then shows its source, name, size, demo data and publisher.

**Verified** means the archive is signed with Sovrium's publisher key: you know who published it and that it has not changed. It says nothing about what the app does. **Unverified** comes with a stronger warning, because anyone could have made it.

When you go ahead, the demo data loads and an admin account, `admin@localhost.sovrium`, gets a random password. The window shows it **once**. If you lose it, run `sovrium admin reset-password admin@localhost.sovrium`.

:::details Link and bundle limits

- A link is refused, with the reason, when it asks for anything other than a new project, names an unknown template, or points at an address that is not `https` or carries a user name or password.
- A bundle is one download of at most 25 MiB from the link's host, which therefore learns the link was opened. Nothing from it runs until you confirm.
- A bundle that fails a check cannot be opened. If you cancel, the download is deleted.
- If the demo data does not load, the project is still created and the reason shows beside the password.

:::

## Projects that contain code

An automation's `code` step runs TypeScript each time it fires, with the project's access. When a configuration declares one, the creation dialog says **this project contains code** and lists each step. Read them before you start the project. Nothing runs while the project is created.

## Where things live

The data directory, `.sovrium/`, sits inside the project. Two projects never share a database, and moving the folder moves the app. The `.gitignore` the scaffold writes keeps it out of version control. **Reveal project folder** opens the folder.

## Edit the configuration

The app never edits your configuration. Its settings hold this machine's choices only: the open project, the port, window or browser, update checks, AI editing, undo and reset, and the log.

Edit `app.yaml` with any editor or with your AI assistant. Sovrium notices the save and reloads. **Connect your AI to a project** walks through the setup.

- **Let my AI edit** lets the assistant change the configuration through its connection. Sovrium checks each edit before it is saved. The switch is off until you turn it on.
- **Connect Claude Desktop** adds the project to Claude Desktop's own settings file. It shows the entry first, keeps a backup, leaves other servers alone and asks again before changing the entry. Restart Claude Desktop afterwards.

When a save cannot be loaded, the previous version keeps serving. The app shows what the engine could not read, with a button that copies it for your assistant. To go back a version, see **Undo and Reset**.

## Updates

The app updates itself, engine included. `sovrium update` declines inside the app, so the window and the engine stay on one version.

Each update is signed with Sovrium's update key, and the app installs it only when the signature matches. The check asks `sovrium.com/desktop/latest.json` for the latest version, then downloads from the matching GitHub release. It sends nothing about you or your project. Switch it off in settings and the app contacts nothing; the engine never checks.

## Next steps

- **Connect your AI to a project**: pointing an assistant at the folder.
- **Undo and Reset**: the history, and going back a version.
- **Troubleshooting: the Sovrium App**: the install warnings, and a window that opens on nothing.
- **Quick Start**: the same first app, from the command line.
