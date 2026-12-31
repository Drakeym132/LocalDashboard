# LocalDashboard

LocalDashboard runs the SignalLab dashboard on a Linux server with live telemetry, a server clock, and read-only Codex chat. The UI is plain HTML, CSS and JavaScript modules, with no build step. The backend and local preview use the Python standard library.

`ROADMAP.md` says where the project is going, what is built, and what each remaining phase needs.

## Edit on a Mac

If you already have a checkout, open that directory and run `python3 preview.py`. Otherwise, clone from GitHub once the first commit is published.

```bash
git clone https://github.com/Drakeym132/LocalDashboard.git
cd LocalDashboard
open .
python3 preview.py
```

The preview opens on port 8766, signed in, with sample readings and chat disabled. To try signing in with a password, sign out in the Access card and use the password that the preview prints in Terminal. Press Return there for a code. Passkeys work there too, but only until the preview is started again, so delete them from your password manager afterwards. To use another browser, restart the preview and open the link it prints in Terminal. Each link works once, and restarting the preview signs out the browser from before. Edit files in your preferred editor and refresh the page to see the changes. Press Control-C in Terminal to stop the preview, and restart it after changing a Python file. Use `--port` for a second preview and `--no-open` to leave the browser alone. The preview's layout and settings are kept in `state/`, which git ignores. Use Python 3.9 or newer.

| File | Purpose |
| --- | --- |
| `static/index.html` | The shell's page: clock, toolbar and dialog |
| `static/style.css` | Colors, typography, layout and responsive styles |
| `static/bubble-glass.css` | Bubble Glass material, copied unchanged from the Vista design system |
| `static/glass.css` | Default frost and tint settings, written by the Appearance card |
| `static/signin.html` | The sign-in page |
| `launch.py` | Run on the server by the launcher, to sign a browser in for as long as it is connected |
| `login.py` | Run by hand on the server, to set up signing in with a password on the home network |
| `static/shell/` | The shell: startup, the card grid, settings, the dialog and helpers the apps share |
| `static/shell/art.js` | Lake and desert scenes behind the page and in the Appearance card, lit for the hour of the day |
| `static/apps/monitor/` | System status, Activity, Network and Top processes |
| `static/apps/chat/` | Codex chat |
| `static/apps/files/` | Files |
| `static/apps/terminal/` | Terminal |
| `static/apps/units/` | Services |
| `static/apps/fans/` | Fans |
| `static/apps/look/` | Appearance |
| `static/vendor/` | xterm.js 6.0.0 and its fit addon 0.11.0, which draw the terminal. Copied unchanged from npm, apart from file names |
| `server.py` | Request handling, and the list of services |
| `services/` | One file per service: readings, chat, settings, files, sign-in, switches, the terminal, systemd's services, fans and the event stream |
| `systemd/` | The dashboard's service, and the script that allows it to set fan speeds |
| `preview.py` | The same server on a local port, with sample readings and no Codex |
| `mac/SignalLab.command` | Portable macOS launcher for the live dashboard |
| `systemd/dashboard.service` | Linux user service definition |

The scene follows the server's clock, with fixed times for sunrise (about 6 am) and sunset (about 7 pm). Light and dark follow the scene. The Appearance card has a slider that shows any time of day, and its Live button returns to the current time. It also switches between the lake and the desert, sets light or dark apart from the scene, chooses the time format and temperature unit, and sets the frost and tint of the glass: pick the cards, tiles, buttons or toolbar by its sample, then move the two sliders. Beside each slider is its value, which takes it back to the default once it has moved. A small card shows these in two parts, General and Glass, and a wide or tall one shows both together. When you run `preview.py`, the card's title menu has an item that saves the current glass to `static/glass.css`, so you can commit and deploy it.

The page is a grid of cards, 12 columns wide. Drag a card's right or bottom edge, or its bottom right corner, to resize it. A card can be any width from a sixth of the row to all of it (a quarter in a window narrower than 1250 pixels), so up to six fit side by side. It keeps the size you give it, and space beside it stays empty until another card fits there. What a card shows depends on its size: a small one has the readings, and a larger one adds charts, details, and what is chosen in a list. In the narrowest cards, buttons such as Refresh and New chat are in the title's menu. When a card grows in a full row, the cards beside it get narrower to make room. Drag a card by its title bar onto another card, or into an empty space in a row, to move it there. Select a card's title to change what it shows (System status, Codex chat, Activity, Network, Top processes, Fans, Files, Terminal, Services, Access or Appearance), to pick a common size, or to move or remove it. With the title focused, Shift and an arrow key resize the card, and Option (Alt) and an arrow key move it. The + button above the cards, across from the date, adds a card. The same card can be on the page more than once, each showing its own folder, chat, shell or time range, but Terminal and Services cards are limited to three together. If there is a gap with more cards below, the first card that fits moves up into it. The arrangement and the display settings are saved on the server, so they carry over between launches and browsers. The usual three cards fill a tall window; with more or taller cards, scroll down. On a phone the cards stack in one column at fixed sizes.

Select a metric to see its details. CPU, GPU, memory and network show up to an hour of history, which is kept in memory and starts over when the service restarts. CPU and memory also list the top processes by name and PID. Command arguments are never read.

The desert scene fades through 16 photos named `1.jpg` to `16.jpg` in `static/desert/`, ordered from before sunrise to late night. The macOS Mojave wallpapers belong to Apple, so git ignores that folder. Without the photos, the Desert setting shows the lake. The Appearance card's small pictures use copies 640 pixels wide in `static/desert/small/`, and the full photos if those are missing. To use the photos on the live server, copy the folder there once, and again after adding the small copies.

To make the small copies on a Mac:

```bash
mkdir -p static/desert/small && for i in {1..16}; do sips -s format jpeg -s formatOptions 65 --resampleWidth 640 static/desert/$i.jpg --out static/desert/small/$i.jpg; done
```

To copy them:

```bash
scp -r static/desert user@host:dashboard/static/
```

To adjust the glass, set the knobs described in `bubble-glass.css` from `style.css` instead of editing the copy.

Each card runs an app. An app is a module that exports `{id, title, brief, icon, className, size, mount(root, ctx)}`. `brief` is a shorter title for narrow cards. `mount` fills `root`, and can return a function that stops the app when its card closes. `ctx.heading` is the card's title bar, and listeners added with `ctx.on` end with the app. `size` is a new card's width in columns and height in rows. An app can be open in several cards, so it uses `ctx.keep` and `ctx.recall` to remember what each one shows. A tiny card has no room for buttons beside its title, so the app also gives them to `ctx.menu`, and the title's menu has them there. To add one, put it in a folder under `static/apps/` and list it in `static/shell/apps.js`. The server serves any `.html`, `.js`, `.css`, `.woff2` or `.jpg` file under `static/`, so a new file needs no change to `server.py`.

An app hears from the server with `watch(topic, fn)` from `shell/stream.js`, which calls `fn` with the topic's current value and each new one, over one connection for the whole page. On the server, a service is a class in `services/` with a `routes` dict, listed in `App` in `server.py`. `services/__init__.py` describes what it can do. The preview runs the same services, so a new one appears there too.

Run the tests with `python3 -m unittest -v`. They use a simulated Codex process. The Linux monitoring test requires procfs.

## Connect GitHub and the Linux server

Use `origin` for GitHub and `server` for the private Git repository on the Linux host. Run `git remote -v` to see which remotes you already have. Replace `user@host` with your SSH destination.

If you cloned from GitHub, add the server remote once before deploying.

```bash
git remote add server user@host:signallab-dashboard.git
```

If GitHub is empty, start from the server instead. Skip the first two lines if you already cloned from the server with `-o server` and are in that directory.

```bash
git clone -o server user@host:signallab-dashboard.git LocalDashboard
cd LocalDashboard
git remote add origin https://github.com/Drakeym132/LocalDashboard.git
git push -u origin main
```

Use `git push origin main` to publish later commits to [LocalDashboard](https://github.com/Drakeym132/LocalDashboard). Check the repository visibility and review your commits before publishing. Deployments to the Linux host are separate.

## Deploy changes to the live dashboard

Save and review the edits in your local checkout. Commit the files you intend to deploy. For example, after a styling change, run

```bash
git add static
git diff --cached
git commit -m "Update dashboard styles"
git push server main
```

The private Git repository holds commits separately from the running dashboard. To apply the latest server branch, wait for active chats to finish, then run

```bash
ssh user@host 'cd ~/dashboard && git pull --ff-only && systemctl --user restart dashboard.service'
```

Refresh the live page. If the pull fails, inspect the server checkout with `git status` before reconciling changes. If you changed the service definition, reinstall it using the steps below.

## Live server setup

The Linux deployment expects a checkout in `~/dashboard` tracking the private repository's main branch. The service uses Python 3.10 or newer, systemd, and a signed-in Codex CLI at `~/.local/bin/codex`. NVIDIA metrics require `nvidia-smi`.

To install or refresh the unit from the server checkout, run

```bash
mkdir -p ~/.config/systemd/user
cp systemd/dashboard.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now dashboard.service
systemctl --user restart dashboard.service
```

Check the service with `systemctl --user status dashboard.service` and see logs with `journalctl --user -u dashboard.service -n 30`.

Double-click `mac/SignalLab.command` on your Mac and enter your SSH destination. Alternatively, run `SIGNALLAB_HOST=user@host ./mac/SignalLab.command`. For a remote user ID other than 1000, set `SIGNALLAB_UID` to the output of `id -u` on the server. Keep the launcher open while using the dashboard.

### Sign-in

There are two ways in. The launcher works from anywhere that SSH does. A password and a code work on your home network, without the launcher.

#### With a password, at home

You need an authenticator app, such as Passwords on a Mac or an iPhone. Set this up once on the server, from `~/dashboard`:

```bash
python3 login.py
```

It asks for a password, gives you a key for the authenticator app, checks a code from it, and prints eight recovery codes for when you lose the app. It also makes a certificate, which encrypts the connection, and prints the dashboard's address, such as `https://server-name.local:8443`. Then restart the dashboard:

```bash
systemctl --user restart dashboard.service
```

Without someone signed in to the server, Linux stops the dashboard. To keep it running, run this there once:

```bash
sudo loginctl enable-linger "$USER"
```

If the server has a firewall, open the port to your home network only. For `ufw`, with your own network's range:

```bash
sudo ufw allow from 192.168.0.0/16 to any port 8443 proto tcp
```

Each device has to trust the certificate once. On a Mac, copy it over SSH, which makes sure that it is really your server's, and then trust it. macOS asks for your Mac's password.

```bash
scp user@host:.local/state/signallab-dashboard/network/root.pem ~/Downloads/signallab.pem
```

```bash
security add-trusted-cert -p ssl -k ~/Library/Keychains/login.keychain-db ~/Downloads/signallab.pem
```

For an iPhone or iPad, send it that file with AirDrop and install it in Settings, under Profile Downloaded. Then turn it on in General, About, Certificate Trust Settings. If a browser warns about the certificate, don't sign in: either the device doesn't trust it yet, or something other than your server is answering.

If the `.local` name doesn't work, install `avahi-daemon` on the server, or use the address with numbers that `login.py` prints. Your router can give the server a fixed one.

Once you are signed in, you can add a passkey in the Access card, with Add a passkey. It asks for your password and a new code. From then on your fingerprint, your face or your device's passcode signs you in and turns on features. Apple Passwords carries a passkey to your other Apple devices. A passkey belongs to the server's name, so it doesn't work at the address with numbers or through the launcher. Keep the password and the recovery codes for when you have no passkey at hand.

A device stays signed in for 30 days. The Access card lists the browsers that are signed in, and can sign out any of them. After five wrong tries in a row, a device has to wait, longer each time.

- To change the password or get new recovery codes, run `python3 login.py` again. It signs out every browser and stops every passkey, so add those again and delete the old ones from your password manager.
- To renew the certificate, which lasts a little over two years, run `python3 login.py certificate` and trust the new one on each device.
- To go back to SSH only, run `python3 login.py off`.

Restart the dashboard after any of these. Keep the port closed on your router. The dashboard answers only addresses that home networks use, but that doesn't make it safe to put on the internet.

#### With the launcher, over SSH

The launcher opens the dashboard in your browser, signed in. Each launch picks a new port, so use the page it opens and not a bookmark. The sign-in ends when you close the launcher or open it again, so one browser at a time is signed in this way. Your layout, settings and open chat are kept on the server and carry over.

On the server, the launcher runs `~/dashboard/launch.py`, which prints a token that works once. The page trades it for a session, which it keeps in that address's own storage and sends as a header. `/run/user/1000/dashboard.launch` holds digests of both, and the secret with which the server proves itself to the page. To sign the browser out from the server, delete that file.

If the connection drops, close the page and open `SignalLab.command` again rather than reloading. Another program on the Mac could take over the old address. An open page checks that your server is the one answering before it sends a chat message, a file or anything typed in the terminal. But a page loaded from that address would be the other program's own.

### Files

The Files card shows your home folder on the server and all that is in it. Select a file to see its text or image, or to download it. A card with the room shows the file beside or below the list, starting with the newest one that is likely to have a preview, and a smaller card opens it in a dialog. Hidden files and folders, whose names start with a dot, are left out because they often hold keys and passwords. Neither they nor anything outside the folder can be reached through a link.

To show another folder, change `root` in `~/.local/state/signallab-dashboard/config/files.json` on the server. Set `hidden` to `true` to include hidden files. Changes take effect at once. In the preview, the card shows a few sample files.

With the `file-writes` switch on, you can also change what is in `~/Files`, which is made for you. The rest of your home folder stays read only. There you can upload files, with the Upload button or by dropping them on the card, and rename things or move them to the trash with the ••• button beside each. Nothing is overwritten: an upload or a new name is refused if the name is taken.

To allow changes in another folder, set `changes` in `files.json`, or set it to `null` for none. Choose one without programs, scripts or websites in it. Whoever can replace a program can run code as you, which is what the `terminal` switch is there to prevent. The dashboard's own folders and hidden files can't be changed, whatever you choose.

The trash is `~/.local/share/Trash` on the server, and it is never emptied for you. To put something back, move it from `files`. The note of the same name in `info` says where it was. For example

```bash
mv ~/.local/share/Trash/files/report.txt ~/report.txt && rm ~/.local/share/Trash/info/report.txt.trashinfo
```

### Services

The Services card lists the server's services, with the ones that failed first. Yours are those of your own account, such as the dashboard, and System has the rest. Select one to see how it is doing and follow its log, or only the warnings and errors in it. A card with the room shows the log beside or below the list, starting with a service that failed, or else the first one that is running. Show earlier goes further back.

The card only looks, so it needs no switch. It doesn't show the commands or environments of services, since those can hold passwords, but it can't tell when a program writes a password in its log. A command given to `systemd-run` ends up in the log too, since systemd writes it there. System logs need your account to be in the `adm` or `systemd-journal` group. In the preview, the services are samples.

### Fans

The Fans card shows how fast each fan turns, how much power it gets, and the temperatures of the CPU, the coolant and the graphics card. Connectors with no fan on them are left out. Select a fan for its details and to give it a name.

Reading needs no setup, but Ubuntu doesn't load the driver for the fans on most motherboards by itself, and only an administrator can set speeds. To do both, run this once on the server, from `~/dashboard`:

```bash
sudo sh systemd/allow-fans.sh
```

It lists the fans it found. It works for motherboards with a Nuvoton NCT6775 or later chip, as on many ASUS boards, and for NZXT Kraken coolers. After it, any program that runs as you can set fan speeds, not only the dashboard. `sudo sh systemd/allow-fans.sh --undo` takes it back.

Then turn on fan control in the Access card, and each fan gets a slider. The button beside it gives the fan back to its automatic speed. These rules keep the machine cool:

- A fan goes no lower than 30%, and a pump no lower than 60%.
- All fans go back when the CPU reaches 90 °C or the coolant 50 °C, when no temperature can be read, or when the switch is turned off. A fan that stops turning goes back too.
- A speed lasts only while the dashboard runs. The service gives the fans back when it stops, however it stops, so a restart or a deploy ends them. Linux also stops the service once you are signed in nowhere on the server, unless you have run `loginctl enable-linger`.

A Kraken pump can't be told to go back to its own setting, so giving it back means full speed. It takes up its own setting again once the server has been powered off. NVIDIA lets only an administrator set a graphics card's fan, so that one can only be looked at. In the preview, the fans are samples, and the switch in the preview's own `state/` folder shows their sliders.

### Terminal

The Terminal card is a real shell on the server, as your own user. It is offered while the `terminal` switch is on. A shell goes on when you close the page or the launcher, and the next page picks it up with its last 2 MB of output. Use the + button for more shells, up to eight, and the X button to close one and stop what runs in it.

Shells end when the dashboard service restarts, so each deploy ends them. Linux also stops the service, and the shells with it, once you are signed in nowhere on the server, neither at the machine nor over SSH. To prevent that, run `loginctl enable-linger` on the server once. For work that must outlast a restart, use `tmux` or `systemd-run --user` in the shell.

Control characters are removed from what you paste, so a command copied from a web page waits for you to press Return.

With the switch on, whoever holds your sign-in can do all that you can on the server, including turning on the other switches. In the preview, the switch in the preview's own `state/` folder opens shells on your Mac.

### Switches

Whatever could change the server is off until you turn it on in the Access card: changing files, the terminal and fan control. Turning one on asks for a passkey, or your password and a new code, even when you are signed in, so a page that you left open isn't enough. If you just used a code to sign in, wait for the next one. Turning one off takes effect at once and asks for nothing.

The Access card needs the password from [Sign-in](#sign-in). Without one, or if you prefer, set a switch to `true` in `~/.local/state/signallab-dashboard/config/switches.json` on the server and refresh the page. The switches are `file-writes`, `terminal`, `fan-control` and `process-control`, which isn't used yet. A shell opened in the dashboard can change that file too.

## Privacy

- The live dashboard listens on the user's Unix socket and, once `login.py` has set up a password, on port 8443 of the home network. Only forward it to loopback on a trusted Mac. Other programs on that Mac can reach the forwarded port, but get only the page's own files, which hold nothing private, so keep it that way in `static/`. This doesn't protect against a program that can already use your SSH key or read your browser's data.
- Chat uses the server account's Codex allowance and read-only sandbox. It can read files. Prompts go to Codex. The dashboard's chat history lives outside this repository in `~/.local/state/signallab-dashboard/`, in addition to Codex's own session history. The card layout and display settings are in `config/settings.json` in the same folder.
- The password isn't stored, only what is needed to check it. The authenticator's key is locked with the password, since Codex chat can read the account's files. Of a passkey, the server has only the public half, which lets nobody in. Someone with a copy of `config/login.json` could still try passwords against it, so choose a long one.
- Keep credentials, local addresses, chat data and machine-specific launchers out of commits. The Albert Sans and Inter fonts are bundled under the licenses in `AlbertSans-LICENSE.txt` and `Inter-LICENSE.txt`, and xterm.js under the one in `static/vendor/xterm-LICENSE.txt`.
