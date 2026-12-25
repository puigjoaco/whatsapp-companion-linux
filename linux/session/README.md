# Optional Linux session launcher

Use the same running Companion for interactive use and short local automation jobs. The launcher runs the unpacked Linux binary from a versioned directory. Choosing **Quit** in the tray can leave Chromium children alive briefly after Electron exits. Their files stay available until they finish, including during upgrades.

## Install

On a Linux desktop with systemd, Node 22 or newer at `/usr/bin/node` and the project dependencies installed, run from the repository root.

```sh
npm run package:session
linux/session/install.sh
```

This opts the local account into the launcher. The AppImage helper in Linux Desktop Mods uses the same command path. Do not run its install or rollback scripts while this launcher manages the commands. It updates the menu entry and an existing login entry, installs both commands in `~/.local/bin`, and keeps the old menu and login entries under the printed build directory. It preserves an existing Companion AppImage helper as `whatsapp-companion-ctl.appimage`. The old AppImage and account data are untouched. Close any previous instance before using the new commands. To roll back, quit the new instance, restore the saved entries and helper, then reload the user manager. Keep any build directory that is still in use.

## Background jobs

Use `whatsapp-companion-ctl status`, `start`, `stop` or `restart` for app lifecycle. Choose one access mode per job. Both grant browser control to trusted local clients, including access to account data. Only use them for actions the user authorized. Neither grants permission to send messages.

### Leave the running window in place

With the updated launcher and app running, use Node and local Playwright from the repo root. This connects to the existing profile through the launcher's private Unix socket. It never starts the app, opens a debugging port or moves the window.

```js
const { chromium } = await import('playwright');
const { connectBackground } = await import('./linux/session/background.mjs');
const browser = await connectBackground(chromium);
try {
  const pages = browser.contexts().flatMap(context => context.pages())
    .filter(page => new URL(page.url()).origin === 'https://web.whatsapp.com');
  if (pages.length !== 1) throw Error('Expected one WhatsApp page');
  // Check the intended chat and draft on this page before any authorized action.
} finally {
  await browser.close();
}
```

Companion must be in the tray, minimized or inactive after losing focus, including while maximized. A focused window, an observed draft, an open Companion panel or another job blocks access. A refusal adds its category, for example `Companion is active or busy (draft)`. Focus, restoration, window state changes, native input or a 30-minute limit end access. The connection owns this job. Close only that connection. Never run `cdp-stop`, move the window or fall back to a different mode after a refusal or interruption.

The parent-window dialog check was verified on KWin with XWayland. On native Wayland, Electron may still report an enabled window while a dialog has focus. Avoid using this mode with a visible window there.

The chat view is shared. Anything visible on the desktop can show changes. Keep the current chat and unrelated drafts intact. If an action would disturb them, defer it. The launcher blocks common focus and resize commands as a precaution. It cannot sandbox arbitrary client scripts. Avoid native dialogs, desktop input, screenshots, emulation and delayed page actions.

Electron treats a simulated mouse press as user intervention. This mode rejects Playwright pointer clicks and wheel input before dispatch. Avoid `locator.click()`, which can keep trying until its timeout. For an authorized action on a verified, unique, enabled control use `locator.dispatchEvent('click')` only when safe. This skips normal pointer actionability checks. For text use `locator.fill()` on a verified empty editor. Recheck the chat header before typing and again before sending. Disconnecting cannot undo a command already issued. Verify outgoing items and drafts after an interruption and never repeat an uncertain send.

### Hidden window with a loopback port

Run `whatsapp-companion-ctl cdp-start` and use the printed port on `127.0.0.1`. The command starts Companion hidden if needed. Wait for the WhatsApp page in `/json/list` and check the chat before interacting. Keep the browser WebSocket URL from `/json/version` in memory. On exit, including failure, recheck it and call `whatsapp-companion-ctl cdp-stop` only if it still matches. Never disconnect another job.

While this port is open, other local processes running as the same user can also connect. The launcher rejects web origins, other users, overlapping jobs and attempts to start this mode while the window is visible. It revokes the session on show or after 30 minutes. Check the chat for any pending send before resuming an interrupted job. No TCP listener is needed between jobs.

### Drawing in the tray

Once the window goes to the tray, WhatsApp stops drawing and its page reports itself hidden. The launcher tells the app when a background job of either mode starts and ends, and the page draws at normal speed in between. It still reports itself hidden, as after a launch that starts hidden. Diagnose rendering only while connected through one of these modes.

### When the interface stalls in the tray

On native Wayland, Electron can stop advancing animation frames after the window returns to the tray, even while a job is connected and timers run. If you have a working local XWayland display, you can opt in to using it for the whole Companion session. Other X11 apps on a [shared XWayland server](https://wayland.freedesktop.org/docs/book/Xwayland.html) have less isolation from Companion. Only enable this if you trust those apps.

To opt in, create an empty file named `use-xwayland` inside `$XDG_CONFIG_HOME/WhatsApp Companion` (normally `~/.config/WhatsApp Companion`). Remove the file to revert. The setting takes effect on the next normal launch, including launches from the menu or at login.

The launcher keeps Electron's default backend unless it sees both `WAYLAND_DISPLAY` and a local `DISPLAY` such as `:0`. When the control command starts Companion through systemd, these variables come from the systemd user manager's environment.

A window that starts hidden and was never opened advances at about one frame per second while a job is connected, so a click that waits for a stable element takes about two seconds. Check the actual outgoing items before considering a job complete. Closing an editor does not confirm delivery.

### Check an existing hidden session

A trusted client can run this optional diagnostic with its existing page-level CDP session for the remote view. It needs no installation or restart. The example assumes a Node REPL started at the repository root. In a script, use a path relative to the script file.

```js
const { sampleRendering } = await import('./linux/session/rendering.mjs');
const sample = await sampleRendering(cdp);
```

The sample runs in an isolated world for five seconds. It reads the viewport and animation timing without taking screenshots, changing emulation or editing the page. It leaves the connection with the caller. A disconnect, evaluation error or eight-second client timeout makes the result inconclusive.

- `width` and `height` are the page's inner dimensions at the end of the sample. An override can mask a 1 × 1 viewport.
- `frames` counts `requestAnimationFrame` callbacks. `lastFrameAgeMs` measures time since the last callback, or is null if none ran.
- `compared` counts animations running on the document timeline at the start that still had a numeric time at the end. `changed` counts how many of those same objects changed time. If `compared` is zero, animation progress is unknown.
- Compare the document timeline's `timelineMs` with the timer's `elapsedMs`. Zero callbacks with a frozen timeline and unchanged animation times indicate a stall during the sample. Animation time can also advance with zero callbacks. Neither signal proves that an update was painted or that a document went out. Never retry a send based on this sample.

In a hidden Wayland fixture, a pending 1 × 1 screenshot clip of the remote view left the page at that size when the metrics override was cleared. The frame stall preceded the clip. Without that capture, clearing the same override restored the original dimensions while callbacks stayed stalled. Reconnecting and changing dimensions did not reliably restore animation. Avoid screenshots, emulation changes, resizing, reloading or forcing animations during diagnosis.
