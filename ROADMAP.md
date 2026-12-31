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
- An app is a module that exports `{id, title, brief, icon, className, size, mount(root, ctx)}` and is listed in `static/shell/apps.js`.
- `server.py` serves any `.html`, `.js`, `.css`, `.woff2` or `.jpg` under `static/` through `asset()`, which rejects any path that could leave the folder.

### Phase 2: modular cards (done, on `main`)

- The page is a grid of 12 columns and rows of one unit (`static/shell/tiles.js`, and the `.grid` rules in `static/style.css`).
- A card can be resized by its right or bottom edge, moved by its title bar, added from the + button and removed from its title menu.
- The layout is the `tiles` setting, a list of `{app, w, h}`.

### Phase 3: server platform (done, on `main`)

- **Services.** `services/` holds one class per file: `monitor`, `chat`, `settings` and `events`. Each has a `routes` dict, and `App` in `server.py` lists them. `services/__init__.py` describes what a service may have.
- **Keep-alive.** The handler speaks HTTP/1.1. A request refused before its body is read must close the connection, or the body would be taken for the next request. Use `refuse()` for that, not `reply()`.
- **One event stream.** `/api/events/<topics>` sends the newest value of each topic (`status`, `chat`, `processes`, `settings`), starting with the current ones. The page has one stream (`shell/stream.js`), and none while it is hidden. Processes are ranked only while a page is watching.
- **Settings on the server.** The layout and display settings are in `config/settings.json` in the state folder. `shell/settings.js` is the page's copy. This includes the open chat and chart ranges, because each launch has its own port and so its own browser storage.
- **One server for preview.** `preview.py` runs the real services with a sample source of readings and a chat that refuses to start.

### Phase 4: sign-in and switches (done, on `main`)

- **Sign-in.** `mac/SignalLab.command` picks a random port and runs `launch.py` on the server, which starts a launch (`services/auth.py`) and prints a token that works once. `/signin.html#token` trades it at `/api/session` for a session. The page keeps that in `localStorage` and sends it as an `Authorization` header.
- **Closed by default.** Every path under `/api/` needs the session, and `App` refuses a route anywhere else. Files in `static/` are open, because browsers can't send a header for a script, so nothing private may go there. `test_sign_in_required` tries every service's routes, unless the path has a group.
- **Switches.** `config/switches.json` in the state folder holds `file-writes`, `terminal`, `process-control` and `fan-control`, all off. Wrap a route in `switches.guard(name, function)` and it answers 403 while its switch is off. An app with `needs: name` is not offered then. The Files and Terminal services use one each.
- **Deploying it.** Deploy the server and use the new launcher together. The old launcher can't sign in.

A first version used a cookie, a fixed port and a 30-day session. A review took it over in three ways, so keep these as they are:

- **No cookies.** Browsers send them to every port of 127.0.0.1, where any program can listen.
- **One launch at a time, on a new port.** When the tunnel drops, another program can take the port and is sent the session by the open page. The next launch ends that session, and the new port leaves behind anything planted at the old address.
- **No navigation because a server said so.** A 403 shows a message and never reloads the page, for the same reason.
- **No secrets in a command's arguments.** Any account on the Mac can read those. The launcher pipes the address to `osascript`.

### Phase 8: sign-in at home (built; being set up on the server)

- **Two ways in.** The launcher's launch is as it was. `services/login.py` adds a password and a code from an authenticator app, for devices on the home network. `login.py` sets it up on the server, and without that nothing listens on the network. `Auth.held` finds the session of either.
- **One way per door.** `ways` on each server class says how a browser may sign in there. The tunnel takes only the launcher's token, because its address on the Mac can be taken over by a program that shows the same form. The network takes only the password.
- **Encrypted.** `Network` in `server.py` uses a certificate that `login.py` makes. Devices trust its root, whose key is thrown away as soon as it has signed, so that nobody who gets into the server can use that trust for other sites. If the network server can't start, the reason is logged and the tunnel still works.
- **Home only.** It listens for IPv4 alone, answers only private addresses, and checks the `Host` header, since a site on the internet could point its own name at the server.
- **Passkeys.** `services/passkeys.py` checks the few parts of WebAuthn that are needed and leaves the signature to `openssl`. Only ES256 keys, and only with the owner verified. A passkey takes the password and a code to add, and then does the work of both.
- **Challenges.** They are not stored, but carry a mark that only the server can make, over what they are for and which browser asked. So one for signing in can't turn on a switch, and one for the fans can't turn on the terminal. Each works once and for three minutes.
- **Switches from the page.** The Access card turns them on through `Login.passkey`, or `Login.check`, which takes the password and an unused code. Being signed in is not enough, and any new route that could make the server less safe must go through one of these too.
- **The key is locked with the password.** Codex chat can read the account's files. With the key in the open, a signed-in page could ask chat for it, work out a code and turn on the terminal.
- **Still no cookies.** Browsers send those to every port of the server's name.
- **Not tried yet.** Everything that needs the server: the port on a real home network, the `.local` name, the certificate on an iPhone, a passkey in Safari at a `.local` name (Chrome accepts one), and `loginctl enable-linger`.
- **Left out.** A QR code for the authenticator's key, and changing the password from the page.

### Phase 5, first part: Files card, read only (done, on `main`)

- **Confined.** `services/files.py` resolves every path and then checks it against the root in `config/files.json`, the home folder by default. Hidden files are refused unless that file says otherwise. Only regular files are opened.
- **Links for downloads.** A browser can't send the session for an image or a download, so opening a file makes a random `/download/` address for it. It works for that file until the launch ends, and the path is checked again each time.
- **Streaming.** `Handler.download` sends 64 KB at a time and answers `Range`, so a download can be picked up again.
- **Never a page.** A download is always an attachment with a type that can't run and a `sandbox` policy. An HTML file from the server that opened as a page here could read the session. Keep it so, and keep SVG out of `IMAGES`.

### Phase 5, second part: file changes (done, on `main`)

- **Switched.** Upload, rename and move to trash go through `switches.guard('file-writes', ...)`, and an upload checks the switch again when its contents arrive. The card offers them only while the switch is on.
- **Kept to one folder.** Changes are allowed only in `changes` from `files.json`, `~/Files` by default. A review of a first version, which allowed them in all of the home folder, replaced `launch.py` and so ran code at the next launch with only `file-writes` on. `Files.check` also refuses `own_folders` in `server.py` (the code, state, trash and deploy repository, and any folder above them) and every hidden file. Any new kind of change must go through it.
- **Nothing is lost.** `Files.place` refuses a name that is taken, an upload is linked into place so that it can't replace a file that appeared meanwhile, and removal is a move to the FreeDesktop trash. What is on another disk than the trash is refused.
- **Links stand for themselves.** `Files.entry` resolves only the folder. `find` resolves the whole path, which would rename or trash a link's target.
- **Two steps to upload.** `/api/files/upload` checks the name, room and switch while the page can still be told, and returns an address for the contents, which `Handler.upload` writes 64 KB at a time.
- **Left out.** New folders, moving between folders, uploading folders, and restoring from the trash. If the server is killed during an upload, a hidden `.upload-*.part` file stays in the folder.

### Phase 6: Terminal card (done, on `main`)

- **Server.** `services/terminal.py` owns the pseudo-terminals. A thread per shell reads all it prints and keeps the last 2 MB, whether or not a page is there. Shells start through a small Python program that gives them a controlling terminal and undoes ignored signals, which `pty.fork` can't do safely in a threaded server.
- **Transport.** Each shell has its own ordered event stream, `/api/terminal/<shell>/<position>`, which starts at any position still kept. The card holds one such stream, for the shell it shows, and none while the page is hidden. Keys go by POST, one request at a time so that they stay in order.
- **Proof.** After the tunnel drops, another program can take the port, and the open page would send it what is typed. Signing in therefore gives the page a second secret that it never sends. Each stream carries a new question, and the card draws and sends nothing until `Auth.prove` has answered it. `proof` in `shell/api.js` is the page's half. Chat messages and uploads ask a question of their own just before they are sent, with `verify()`, because they have no stream to rely on. That leaves the moment between the answer and the sending, in which the tunnel would have to drop and the port be taken.
- **Pasting.** xterm.js doesn't filter pasted text, and an escape code in it can end the paste early, so that a shell runs the rest. The card removes control characters first.
- **Questions.** Programs ask the terminal things, and xterm.js answers as if typing. The server marks output that a page was sent before as `old`, and the card answers nothing in it. Otherwise each reload would type old answers into the shell.
- **Page.** xterm.js is the project's first outside library, unchanged in `static/vendor/` and fetched only when the card opens. It adds style elements, so the page's policy allows inline styles while the switch is on. Scripts are as restricted as before.
- **Left out.** Clickable links, search, and showing two shells at once, which needs several cards per app.

### Phase 7, first part: Services card (done, on `main`)

- **Server.** `services/units.py` asks `systemctl` and `journalctl` for JSON, and only reads. It has no route that could change a service. `Units.check` lets through nothing but a plain service name, so no pattern or option reaches either program.
- **List.** The `units` topic is refreshed every 5 seconds while a page shows the card, and sent only when something has changed.
- **Log.** A page asks for the newest 200 entries, then follows with a stream that starts after the last one it has. The stream is a `journalctl --follow` that ends with the connection. After a break it picks up at the same place, so nothing is missing or repeated.
- **Left out.** Starting, stopping and restarting, which would go behind `process-control`. Timers, sockets and searching in logs.

### Fans card (done, on `main`)

- **Server.** `services/fans.py` reads the kernel's `hwmon` files. `Hwmon` holds what each driver needs, and `Fans` the rules that keep the machine cool: floors, giving fans back on heat, on a missing temperature or on a stopped fan, and an undo that `ExecStopPost` runs. Whatever changes here, every failure must lead to more cooling.
- **Two drivers, two orders.** A Kraken applies the power it was last given on going manual, so its power is written first. An `nct6775` chip refuses a power until it is manual, so its fan goes through full power. Other chips are only read, since their modes may mean something else.
- **No root code.** `systemd/allow-fans.sh` gives the account's group write access to the fans' files with a udev rule, and the dashboard still runs as a normal user.
- **Not tried yet.** Setting a real fan. The owner runs `systemd/allow-fans.sh` first, since it needs `sudo`.
- **Left out.** Setting an NVIDIA fan, which needs root, and curves of power by temperature.

### Card grid follow-ups (done, on `main`)

- **Repeat cards.** Each card has its own ID, `{id, app, w, h, view}` in the `tiles` setting. An app's first card remembers what it shows as a setting, as before. Further cards keep theirs in `view`, through `ctx.keep` and `ctx.recall`.
- **Three live cards.** Browsers allow six connections to a server, and a terminal or an open log holds one each. `STREAMS` in `tiles.js` limits cards of apps with `streams: true` to three together, which leaves room for requests. Two Terminal cards never show the same shell, because a shell has only one size.
- **Gaps.** `shell/pack.js` works out where each card goes. A later card fills a gap if it fits, and otherwise the gap stays empty. Cards used to grow into gaps, so a card alone on a row showed at full width. The owner asked on 2026-12-30 for cards to keep the size they are given.
- **Making way.** A resize changes only that card when it shrinks (`reshape` in `pack.js`). When it grows, the cards to its right move along into empty space, then the widest of them gives up width. If they are all at their narrowest, the last ones drop to the next row. Cards stacked beside a taller card make way in height in the same manner, and otherwise a taller card moves the rows below it down. If its new size fits a gap further up, the outline shows it there during the drag, and the card goes there when it is let go.
- **Cards by size.** The narrowest card is 2 columns (`NARROWEST` in `tiles.js`), or 3 in windows up to 1250 pixels wide. What a card shows goes by its own pixels, in the `@container panel` rules in `style.css`: tiny to 235 wide, small to 340, medium to 559, wide to 859, and full, and short to 379 high, medium to 539, and tall. Tiles for readings are containers too (`tile`), so the same tile suits every card. Check a new app at 2 by 2, 3 by 2, 4 by 3 and a full row.
- **Two lines.** Tiles, rows and buttons stand 14 pixels from the card's edge (`--inset`), and all text and row icons 26 (`--key`). Don't add a third. 14 is the card's radius less a tile's, so the corners run parallel.
- **Lines and cells.** Readings that change by the second have a line, and shares of something fixed (memory, storage) have 40 cells. The owner found thin progress bars a waste of the space.
- **What style.css decides for scripts.** `--well` on a `.split` says whether the chosen file or log fits beside the list, and `--named` on a tile whether it names the top processes. Scripts read them once a card has settled at a size, so that the server isn't asked for what doesn't show.
- **Motion.** `shell/glide.js` animates every change of layout, with real widths and heights so that content reflows and doesn't stretch. What glides is a plain slot around each card, and its slide and its change of size are separate animations: gliding the glass cards themselves dropped about half the frames. While an edge is dragged the card follows the pointer, and an outline shows the slot it will take. Nothing animates under `prefers-reduced-motion`.
- **Sizes and keys.** The title menu has widths, heights and moves. With the title focused, Shift and an arrow key resize the card by one step, and Alt and an arrow key move it. On a phone the menu can move cards, which dragging can't.

### How an app is written

Follow these so that an app keeps working as the shell changes:

- Build markup with `build(root, markup)` from `shell/ui.js`, and find elements through the lookup it returns (`data-ref` attributes). Do not use element IDs.
- Add title bar controls to `ctx.heading`.
- Listen for shell signals with `ctx.on`, which ends them when the card closes. The signals are in `shell/hub.js`: `status` (a reading arrived or the server didn't answer), `redraw` (colors, units or sizes changed), `settings` (some settings changed, here or in another browser) and `layout` (cards moved or resized).
- Return a function from `mount` that stops timers and requests. The shell calls it when the card is removed or swapped out.
- Read the server's latest readings from `live` in `shell/live.js`, and call the server with `api()` from `shell/api.js`. Call `verify()` right before sending anything private.
- Follow anything that changes with `watch(topic, fn)` from `shell/stream.js`, and call the function it returns when the app stops. Do not poll.

## For later

All of this is optional, and each item stands on its own. Anything that can change the server must go through a switch.

### Larger

- **Process control.** Stop a process from the Top processes card, behind `process-control`. The switch exists, and nothing uses it yet.
- **Service control.** Start, stop and restart a service from the Services card, behind the same switch.
- **Text editor.** Edit a text file from the Files card, within `~/Files` and behind `file-writes`.
- **Notifications.** Not designed yet. The owner decides first what is worth an alert, such as a failed service or a full disk.

### Smaller

- **Files:** make folders, move files between folders, upload whole folders, and restore from the trash.
- **Files:** clear away the hidden `.upload-*.part` file that stays behind if the server is killed during an upload.
- **Terminal:** search, and links that can be selected.
- **Services:** search in logs, and show timers and sockets.

## Decisions that belong to the owner

| Question | Recommended | Status |
| --- | --- | --- |
| Floating windows or cards? | Cards | Decided: cards |
| Server dependencies | Standard library only, no build step | Not confirmed. The page has one library, xterm.js, which the owner chose |
| Who can reach it | The home network with a password and a code, and the SSH tunnel | Decided on 2026-12-30: home network only, not the internet or Tailscale |
| Browsers signed in at once | One per launch, and up to 20 with the password, for 30 days each | Follows from the above |
| Terminal | Yes, behind sign-in and a switch | Decided: yes |

## Working on it

- **Conventions.** The server and preview use only the Python standard library. The page has no build step and no framework. Comments say why, not what. Match the surrounding style in each file.
- **Tests.** `python3 -m unittest`. One test needs Linux and is skipped on a Mac. There are no browser tests, so check interface changes in a browser.
- **Preview on another port.** `python3 preview.py` uses port 8766 and opens a browser. If the owner already has one running, leave it alone and start a second, and open the sign-in link it prints:

```bash
python3 preview.py --port 8767 --no-open
```

- **Python changes need a restart.** Preview reads static files on each request, but changes to `server.py`, `preview.py` or `services/` take effect only when it restarts.
- **Deploying.** See "Deploy changes to the live dashboard" in the README. Check that no chat is running before restarting the service, and ask the owner before each deployment.

## Things that have already gone wrong

- **Dropped scripts.** The page asks for many files at once. Python's default queue of 5 waiting connections dropped about one in twelve, leaving a blank page. `request_queue_size` is now 128 in `Connections`, which both servers share, and `test_burst` covers it.
- **Stale dialog close.** The dialog's `close` event arrives late. If the dialog is reopened at once, the late event used to end the new view. `shell/modal.js` now ignores a close event while the dialog is open.
- **Moving a card during a drag.** Reinserting an element releases its pointer capture and ends the drag. `tiles.js` reorders with the CSS `order` property while dragging and fixes the real order on release.
- **Settings beside chats.** `Chat` loads every `.json` file in the state folder as a chat. Keep other files in a subfolder, such as `config/`.
- **Separate histories.** The server's repository once held commits that the Mac did not, which blocked pushes. They were merged on 2026-12-27, so pushes to the server now fast-forward.

## Set aside

The floating-windows build (window manager, dock, and a Settings app that merged Display settings with the Glass sliders) was deleted on 2026-12-28, at the owner's request. Its idea of one place for all settings came back as the Appearance card, written afresh.
