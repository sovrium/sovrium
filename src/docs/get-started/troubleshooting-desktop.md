# Troubleshooting: the Sovrium App

> The warnings an operating system shows on a fresh download, a window that opens on nothing, and the two places to look when a change does not appear.

Problems with the app's window. For the engine's own errors, see **Troubleshooting: Startup & Config**.

## Your operating system warns about the download

The installers are not yet signed by Apple's or Microsoft's publisher programmes, so both systems warn. Check the file's signature before you get past the warning.

### Check the signature first

Download the installer's `.sig` from the [release page](https://github.com/sovrium/sovrium/releases) into the same folder, then run, with your file's name:

```bash
printf '%s\n' '-----BEGIN PUBLIC KEY-----' 'MCowBQYDK2VwAyEAuzZiNLZgfcvphKt/migBwIh4zENL2YNZE0FWTeJaLFY=' '-----END PUBLIC KEY-----' > sovrium-release.pem
openssl base64 -d -A -in Sovrium-mac-arm64.dmg.sig -out Sovrium-mac-arm64.dmg.sig.bin
openssl pkeyutl -verify -pubin -inkey sovrium-release.pem -rawin -in Sovrium-mac-arm64.dmg -sigfile Sovrium-mac-arm64.dmg.sig.bin
```

A genuine file prints `Signature Verified Successfully`. With the GitHub CLI, `gh attestation verify <file> -R sovrium/sovrium` is a second check that the project's release workflow built it.

**If the signature does not verify, or your file has no `.sig`, do not open it.** Delete it, download it again, and report it to security@sovrium.com.

:::details `openssl` cannot verify the signature

The check needs OpenSSL 3. The `openssl` built into macOS is LibreSSL, which cannot verify Ed25519: run `brew install openssl@3` and use `/opt/homebrew/opt/openssl@3/bin/openssl`. On Windows, OpenSSL 3 comes with Git for Windows.

:::

### macOS: "cannot be opened because the developer cannot be verified"

Once the signature has verified, open the app once from the context menu:

1. Open the `.dmg` and drag Sovrium to your Applications folder.
2. In Applications, **right-click** Sovrium and choose **Open**.
3. Confirm at the prompt.

After that Sovrium opens normally. If you were already refused, **Open Anyway** in System Settings → Privacy & Security does the same.

### Windows: "Windows protected your PC"

Once the signature has verified, click **More info**, then **Run anyway**. The installer is per-user, so it asks for no administrator password.

### Linux: the AppImage does not start

Linux shows no warning, so verify the `.sig` before you run the file. A downloaded AppImage is usually not executable yet:

```bash
chmod +x Sovrium-linux-x64.AppImage
./Sovrium-linux-x64.AppImage
```

If it still does not start, FUSE 2 is missing. Install `libfuse2` (`libfuse2t64` on recent Debian and Ubuntu), or run it without mounting:

```bash
./Sovrium-linux-x64.AppImage --appimage-extract
./squashfs-root/AppRun
```

On Debian or Ubuntu, the `.deb` avoids both problems.

## The window is blank

On Linux, some driver and desktop combinations leave the window blank while the app runs fine. Turn on **Open in your browser instead of this window** in settings. The app opens in your default browser and shows the port it is on. Your project and data are unaffected.

## The app opens but your project never starts

Open **What Sovrium said** in settings. It holds everything the engine has written, including why it refused a configuration. The app retries the engine three times before giving up.

:::details The engine runs but a script cannot reach it

On macOS the engine listens on `[::1]`, not `127.0.0.1`. A browser or script pointed at the IPv4 address gets a refused connection. Use the address the app shows you.

:::

## A change you made did not appear

Check, in this order:

1. **Did the save load?** Sovrium refuses a configuration it cannot read and keeps serving the previous version. The app says so; **Check the configuration** in settings checks on demand.
2. **Does the change need a restart?** Changes to the database schema, background jobs, credentials or connected services restart the engine, which takes a moment longer. **CLI Overview** lists those keys.
3. **Is it the change you think?** Undo goes back one accepted version. See **Undo and Reset**.

## The window and the engine disagree about the version

An update reached one half only. Settings shows both numbers when they differ. Reinstall the app to bring them back in step; your project folder is not touched. The same mismatch makes **Connect your AI** report that the engine does not answer the command.

## Next steps

- **The Sovrium App**: what the app is, and where your project lives.
- **Troubleshooting: Startup & Config**: the engine's own refusals.
- **Undo and Reset**: going back a version.
