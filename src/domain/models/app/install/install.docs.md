# Make the app installable

> Let members install your app on a phone's home screen, with a web app manifest generated from the app and, if you want one, an offline shell.

Use when the person asks: "make my app installable on a phone", "add it to the home screen", "open without the address bar", "show a page when there is no network".

## Operation

No operation ships for this yet: edit the config below. A phone's browser then offers to install the app on its home screen, and it opens without the address bar.

## Config

```yaml
displayName: Riverside Studio
install:
  shortName: Studio
  display: standalone
  offline: true # adds an offline page
```

<!-- sovrium:options InstallSchema -->

## Constraints on the manifest

- Sovrium serves `/manifest.webmanifest`, built from your app, and links it from every page.
- The name is your `displayName`, else `name`; the description is your `description`.
- The icons are the 192 and 512 pixel entries of the home page's favicon set (SVG accepted). With no favicon on any page, the manifest lists the engine's default `/favicon.ico`. A favicon set with no 192 or 512 pixel entry gives an empty icon list: add those sizes.
- A page whose own favicon set links a hand-written manifest keeps that one.
- The start address and scope are `/`; the theme colour is your design's `primary`.
- `sovrium build` writes the same manifest into a static build, and the offline files too.

## Constraints on the offline shell

- `offline: true` registers a service worker at `/service-worker.js`. It caches the app's scripts, styles and one offline page, so the installed app opens that page instead of the browser's error when the network is gone.
- It never caches `/api/` answers, page HTML, `/_admin` or the sign-in routes, so nothing a member saw stays on a shared device.
- The cache is named after the Sovrium release and your app's `version` (`sovrium-shell-0.41.0+1.4.0`); a change to either replaces it on the next visit.
- To retire it, turn `offline` off and keep `install` for at least one release: the next visit unregisters the worker and deletes its cache. Removing `install` outright leaves an already registered worker on readers' devices.

## Prove it live

`curl http://localhost:3000/manifest.webmanifest` answers the manifest with `"short_name": "Studio"` and `"display": "standalone"`; with `offline: true`, `/service-worker.js` answers too.
