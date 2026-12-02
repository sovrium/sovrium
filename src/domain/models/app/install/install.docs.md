# Make the app installable

> Let members install your app on a phone's home screen, with a web app manifest generated from the app and, if you want one, an offline shell.

Declare `install` and a phone's browser offers to install your app on its home screen. It then opens without the address bar.

```yaml
displayName: Riverside Studio
install:
  shortName: Studio
  display: standalone
  offline: true # adds an offline page
```

Sovrium serves `/manifest.webmanifest`, built from your app, and links it from every page:

- the name is your `displayName`, else `name`, and the description your `description`;
- the icons are the 192 and 512 pixel entries of the home page's favicon set (SVG accepted);
- the start address and scope are `/`;
- the theme colour is your design's `primary`.

`sovrium build` writes the same manifest into a static build, and the offline files too.

<!-- sovrium:options InstallSchema -->

:::details When the manifest's icons are not yours

- With no favicon on any page, the manifest lists the engine's default `/favicon.ico`.
- A favicon set with no 192 or 512 pixel entry gives an empty icon list. Add those sizes.
- A page whose own favicon set links a hand-written manifest keeps that one.

:::

## The offline shell

`offline: true` registers a service worker at `/service-worker.js`. It caches the app's scripts, styles and one offline page, so the installed app opens that page instead of the browser's error when the network is gone.

It never caches `/api/` answers, page HTML, `/_admin` or the sign-in routes, so nothing a member saw stays on a shared device. The cache is named after the Sovrium release and your app's `version` (`sovrium-shell-0.41.0+1.4.0`), and a change to either replaces it on the next visit.

:::details Retiring the offline shell

Turn `offline` off and keep `install` for at least one release: the next visit unregisters the worker and deletes its cache. Removing `install` outright leaves an already registered worker on readers' devices.

:::
