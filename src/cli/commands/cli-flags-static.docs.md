# Static Assets

> Which folder of static files `sovrium start` and `sovrium build` serve, how `--publicDir` and `SOVRIUM_PUBLIC_DIR` change it, and the public files of shared folders.

Use when the person asks: "where do I put my logo and images?", "serve my videos from another folder", "turn off the public folder", "my image returns a 404".

## Operation

No operation ships for this: the person's AI puts the files in `public/` next to the config, or runs:

```console
$ sovrium start app.yaml --publicDir ./assets
$ sovrium start app.yaml --no-publicDir
$ SOVRIUM_PUBLIC_DIR=none sovrium build app.yaml
```

`start` and `build` pick the static directory in this order:

1. `--no-publicDir`: no static files. Overrides both the env var and the default.
2. `--publicDir <path>`: the directory to serve, or to copy into the build output.
3. `SOVRIUM_PUBLIC_DIR`. The value `none` means `--no-publicDir`.
4. Otherwise `public/` next to the config file, or, for an unpacked bundle's `project/app.json`, the bundle's own `public/`. An inline `APP_SCHEMA` has no default.

## Constraints

- Files are served with the type their extension names, so `.vtt` captions load in a `<track>`.
- `Range` requests answer `206`, so video players can seek.
- A directory named by `--publicDir` or `SOVRIUM_PUBLIC_DIR` that does not exist prints `⚠ Public directory not found: <path>` at startup, and the server starts without static files. A missing default `public/` prints nothing.

## Constraints on shared folders

An app that lists folders under `sharedFolders` also serves each listed folder's `public/`, after its own static directory.

- `--publicDir` and `SOVRIUM_PUBLIC_DIR` replace only the app's own directory. `--no-publicDir` and `SOVRIUM_PUBLIC_DIR=none` serve no static file at all, the shared ones included.
- The app's own file wins a path it shares with a listed folder.
- Two listed folders with a file at the same path refuse `start` and `build`, naming both files. Keep the file in one folder, or give the app its own copy.
- A link that leaves a listed folder's `public/` is not served.
- `sovrium build` copies those files into its output, and `sovrium bundle` carries them under `public/`, by the same rules.

## Prove it live

With `public/logo.avif` beside the config, `/logo.avif` answers `200` on the running app.
