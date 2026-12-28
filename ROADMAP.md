# Roadmap

This file is for whoever picks the project up next, person or agent. It says where LocalDashboard is going, what is already built, and what each remaining phase needs. `README.md` covers how to run, test and deploy.

## Where this is going

LocalDashboard started as a read-only status page for one Linux server. The goal is to grow it into a place to work on that server from a browser: browse files, run a terminal, manage services.

The owner set one firm direction on 2026-12-27: **it stays a dashboard of cards.** A build with floating windows and a dock was tried and rejected. New capability arrives as a card on the grid, not as a window, a separate page or a desktop metaphor.

Before building a large change to how the interface looks or behaves, describe it and get a yes. The floating windows were built on an unconfirmed recommendation and thrown away.

## What is built

### Phase 1: a shell that runs apps (done, on `main`)

- `static/shell/` is the shell: startup, the card grid, the scene, settings, the dialog and shared helpers.
- `static/apps/` holds one folder per app. Today: `monitor` (System status, Activity, Network, Top processes) and `chat`.
- An app is a module that exports `{id, title, icon, className, size, mount(root, ctx)}` and is listed in `static/shell/apps.js`.
- `server.py` serves any `.html`, `.js`, `.css`, `.woff2` or `.jpg` under `static/` through `asset()`, which rejects any path that could leave the folder.

### Phase 2: modular cards (done, on `main`)

- The page is a grid of 12 columns and rows of one unit (`static/shell/tiles.js`, and the `.grid` rules in `static/style.css`).
- A card can be resized by its right or bottom edge, moved by its title bar, added from the + button and removed from its title menu.
- The layout is saved in the browser as `localStorage.tiles`, a list of `{app, w, h}`.

### How an app is written

Follow these so that an app keeps working as the shell changes:

- Build markup with `build(root, markup)` from `shell/ui.js`, and find elements through the lookup it returns (`data-ref` attributes). Do not use element IDs.
- Add title bar controls to `ctx.heading`.
- Listen for shell signals with `ctx.on`, which ends them when the card closes. The signals are in `shell/hub.js`: `status` (a reading arrived or the server didn't answer), `redraw` (colors, units or sizes changed) and `layout` (cards moved or resized).
- Return a function from `mount` that stops timers and requests. The shell calls it when the card is removed or swapped out.
- Read the server's latest readings from `live` in `shell/live.js`, and call the server with `api()` from `shell/api.js`.

## What is left

The order matters. Phase 3 gives later phases a way to push data. Phase 4 must land before anything that can change the server.

### Card grid follow-ups (small, any time)

- **Gaps.** When neighbouring cards differ in height, the space under the shorter one stays empty. `grid-auto-flow: dense` would fill it, at the cost of the visual order no longer matching the saved order.
- **One card per app.** `tiles.js` keys its `open` map and the layout by app ID, so each app can be on the page once. Files and Terminal will want several cards each. Give each card its own ID, and keep the app ID as a field.
- **Keyboard.** Cards can only be resized and moved with a pointer. Add keys, or size choices in the title menu.
- **Size presets.** One-click sizes such as half and full were offered and not yet asked for.

### Phase 3: server platform

Goal: the server can hold many services without the handler growing, and the page hears about changes instead of asking.

- **Routes.** `Handler.do_GET` and `do_POST` in `server.py` are chains of `if self.path ==`. Replace them with a table of routes, and move `Monitor` and `Chat` into their own modules so that a new service is a new file.
- **Keep-alive.** The handler speaks HTTP/1.0, so each of the roughly 25 files in a page load opens a new channel through the SSH tunnel. Set `protocol_version = 'HTTP/1.1'`. `reply()` already sends `Content-Length`. `Server.get_request` gives each connection a 10 second timeout, which also closes idle kept-alive connections.
- **One event stream.** Add `/api/events` as server-sent events and move the polling onto it: readings every 3 seconds (`shell/live.js`), chat progress (0.85 or 6 seconds, `apps/chat/index.js`) and top processes (5 seconds, in `apps/monitor/processes.js` and `detail.js`). Use a single stream for every topic, because browsers allow only six connections to one origin over HTTP/1.1. The stream's connection needs its timeout lifted and a regular heartbeat. The page's content security policy (`default-src 'self'`) already allows it.
- **Layout on the server.** Move `localStorage.tiles` and the display settings to the server's state folder, so that every browser shows the same dashboard.
- **One server for preview.** `preview.py` re-implements every endpoint with sample data, so each new endpoint needs a second copy. Make preview the real server on a TCP port with a sample-data provider for readings.

Done when: no polling timers remain in `static/`, a second browser shows the same layout, and adding an endpoint needs no change to `preview.py`.

### Phase 4: sign-in and switches

Goal: only the owner's browser can use the dashboard, and each risky capability is off until turned on.

Today there is no sign-in. The server listens on a private Unix socket, and `Handler.valid()` checks the `Host`, `Origin` and `Sec-Fetch-Site` headers. That stops other websites, but any program on the Mac can reach the forwarded port. For reading CPU load that is acceptable. For a terminal it is a shell for any local program.

- **Session.** One workable design: the launcher (`mac/SignalLab.command`) reads a token from the server over SSH and opens the page with it after the `#`, where it is never sent in a request. The page trades it for an `HttpOnly`, `SameSite=Strict` cookie, and every route requires the cookie.
- **Switches.** A config file on the server lists which capabilities are on (file writes, terminal, process control). Default all to off. The page asks which are on and hides the rest.

Done when: a request without the cookie gets 403 on every route, and each capability refuses to act while its switch is off.

Ask the owner first: whether access stays SSH-tunnel only. Opening it to the local network or a VPN means HTTPS and a real login, which is a much larger phase.

### Phase 5: Files card

Goal: browse, preview and download files, then change them.

- **Read first.** List a folder and preview text and images. Confine every path to a configured root: resolve it, then check that it is still inside the root, so that `..` and symlinks cannot escape.
- **Large files.** `reply()` reads a whole file into memory and has no `Range` support. Add streaming and ranges before offering downloads or media.
- **Writes last.** Upload, rename and move to trash, behind the phase 4 switch. Prefer trash to permanent deletion.

Done when: a multi-gigabyte file downloads without the server's memory growing, and no request can read outside the root.

### Phase 6: Terminal card

Goal: a real shell in a card, which survives closing the browser.

- **Server.** A service that owns pseudo-terminals (the standard library's `pty`), keeps a scrollback buffer for each, and keeps them alive when the browser disconnects.
- **Transport.** Output goes out on the phase 3 event stream. Keystrokes come in by POST. This avoids WebSockets, which the standard library does not have.
- **Page.** Vendor xterm.js as a static file. This would be the project's first outside library. Check it against the content security policy before relying on it: the policy blocks inline styles, which some xterm.js renderers may need. This has not been tested.

Done when: closing and reopening the page resumes the same shell with its scrollback, and the card refuses to open while its switch is off.

Ask the owner first: a terminal is a full shell as the server user. Confirm they want it before starting.

### Phase 7: more cards

Each of these is independent and ships on its own: a service and log viewer (`systemctl --user`, `journalctl`), a process manager that can stop a process, a text editor on top of the Files service, and notifications.

## Decisions that belong to the owner

| Question | Recommended | Status |
| --- | --- | --- |
| Floating windows or cards? | Cards | Decided: cards |
| Server dependencies | Standard library only, no build step | Not confirmed |
| Who can reach it | SSH tunnel only | Not confirmed |
| Terminal | Yes, behind sign-in and a switch | Not confirmed |

## Working on it

- **Conventions.** The server and preview use only the Python standard library. The page has no build step and no framework. Comments say why, not what. Match the surrounding style in each file.
- **Tests.** `python3 -m unittest`. One test needs Linux and is skipped on a Mac. There are no browser tests, so check interface changes in a browser.
- **Preview on another port.** `python3 preview.py` uses port 8766 and opens a browser. If the owner already has one running, leave it alone and start a second:

```bash
python3 -c "import preview; preview.HOSTS = {'127.0.0.1:8767', 'localhost:8767'}; preview.Server(('127.0.0.1', 8767), preview.Preview).serve_forever()"
```

- **Python changes need a restart.** Preview reads static files on each request, but changes to `server.py` or `preview.py` take effect only when it restarts.
- **Deploying.** See "Deploy changes to the live dashboard" in the README. Check that no chat is running before restarting the service, and ask the owner before each deployment.

## Things that have already gone wrong

- **Dropped scripts.** The page asks for many files at once. Python's default queue of 5 waiting connections dropped about one in twelve, leaving a blank page. `request_queue_size` is now 128 on both servers, and `test_burst` covers it. Keep this in mind if the server class changes in phase 3.
- **Stale dialog close.** The dialog's `close` event arrives late. If the dialog is reopened at once, the late event used to end the new view. `shell/modal.js` now ignores a close event while the dialog is open.
- **Moving a card during a drag.** Reinserting an element releases its pointer capture and ends the drag. `tiles.js` reorders with the CSS `order` property while dragging and fixes the real order on release.
- **Separate histories.** The server's repository once held commits that the Mac did not, which blocked pushes. They were merged on 2026-12-27, so pushes to the server now fast-forward.

## Set aside

The floating-windows build (window manager, dock, and a Settings app that merged Display settings with the Glass sliders) exists only as a git stash in the owner's Mac checkout. It is not on GitHub. The Settings app could be reused as a card if the owner wants one place for settings.
