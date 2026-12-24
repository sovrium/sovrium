# Console Customization

> What you can change about the built-in admin console (whether it is served at all, and how your own design paints it), plus the accessibility floor no configuration can remove.

Use when the person asks: "turn off the admin console", "hide /_admin on this deployment", "can I add a page to the console?", "change the console's menu or words".

## Operation

No operation ships for this yet: edit the config below.

## Config

You choose whether the operator console is served, and your `design` paints it (**Console Design Cascade**). Nothing else about it is configurable:

```yaml
admin: false # serve no console at /_admin; omit it, or write true, to serve it
```

`SOVRIUM_ADMIN=off` removes the console for one deployment and wins over `admin: true`, without failing the boot. To change the console's words or structure, switch it off and build your own pages.

## Constraints on serving it

- `admin` must be `true` or `false`. An object, a path or `null` is refused at boot.
- The console owns `/_admin` and every `/_admin/**` path. A page, form or redirect under it is refused at boot, naming both.
- The path `/_admin` is fixed; put a reverse proxy in front to serve it elsewhere.

## Constraints on what is never yours

- The console's pages: their structure ships in the binary, version-locked to the release. Upgrading Sovrium upgrades the console.
- Its navigation: the same. A page you cannot reach is a page that is not there.
- Its backend: the `/api/admin/*` routes are admin-gated reads. No config key reaches them, and none adds a write path.
- Its identity: its logo, its voice, its zone map. You restyle the console; you do not rebrand it.
- Configuration editing: there is none, here or anywhere in the self-hosted product. Config is code; you change an app by editing a file.
- Your config can only remove a page whose capability is off: the **API keys** page answers `404` while `auth.apiKeys` is off. It never adds one.
- The console lives in Sovrium's own repository, in `src/admin/`, so changing it is a contribution to Sovrium. There, `bun run app:admin` previews it with hot reload: it boots `src/admin/preview.ts`, which adds the `auth` block `app.ts` leaves out; sign in at `/login` with the `AUTH_ADMIN_*` credentials from `src/admin/.env.example`.

## Prove it live

With `admin: false`, `/_admin` answers `404` even to a signed-in admin; remove the line and the console opens for her again.
