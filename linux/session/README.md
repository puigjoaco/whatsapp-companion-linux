# Optional Linux session launcher

Use the same running Companion for interactive use and short local automation jobs. The launcher runs the unpacked Linux binary from a versioned directory. Choosing **Quit** in the tray can leave Chromium children alive briefly after Electron exits. Their files stay available until they finish, including during upgrades.

## Install

On a Linux desktop with systemd, Node 22 or newer at `/usr/bin/node` and the project dependencies installed, run from the repository root.

```sh
npm run package:session
linux/session/install.sh
```

This opts the local account into the launcher. It updates the menu entry and an existing login entry, installs both commands in `~/.local/bin`, and keeps the old menu and login entries under the printed build directory. It preserves an existing Companion AppImage helper as `whatsapp-companion-ctl.appimage`. The old AppImage and account data are untouched. Close any previous instance before using the new commands. To roll back, quit the new instance, restore the saved entries and helper, then reload the user manager. Keep any build directory that is still in use.

## Background jobs

Use `whatsapp-companion-ctl status`, `start`, `stop` or `restart` for app lifecycle. For a job, run `whatsapp-companion-ctl cdp-start` and use the printed port on `127.0.0.1`. The command starts Companion hidden if needed. Wait for the WhatsApp page in `/json/list` and check the chat before interacting. Always call `whatsapp-companion-ctl cdp-stop` after a successful start, including on failure. Never disconnect another job.

Only use trusted local clients. A debugging session grants control of the browser, including access to account data. While a job is active, other local processes running as the same user can also connect. The launcher rejects web origins, other users, overlapping jobs and attempts to start while the window is visible. It revokes the session on show or after 30 minutes. Check the chat for any pending send before resuming an interrupted job. No TCP listener is needed between jobs.

### When the interface stalls in the tray

On native Wayland, Electron can stop advancing animation frames after the window returns to the tray, even while timers run and the page reports itself visible. If you have a working local XWayland display, you can opt in to using it for the whole Companion session. Other X11 apps on a [shared XWayland server](https://wayland.freedesktop.org/docs/book/Xwayland.html) have less isolation from Companion. Only enable this if you trust those apps.

To opt in, create an empty file named `use-xwayland` inside `$XDG_CONFIG_HOME/WhatsApp Companion` (normally `~/.config/WhatsApp Companion`). Remove the file to revert. The setting takes effect on the next normal launch, including launches from the menu or at login.

The launcher keeps Electron's default backend unless it sees both `WAYLAND_DISPLAY` and a local `DISPLAY` such as `:0`. When the control command starts Companion through systemd, these variables come from the systemd user manager's environment.

A window that starts hidden may still advance as slowly as one frame per second. Check the actual outgoing items before considering a job complete. Closing an editor does not confirm delivery.
