# SignalLab dashboard

A private Linux server dashboard with live telemetry, a server clock, and read-only Codex chat. The UI is plain HTML, CSS and JavaScript. The backend and local preview use the Python standard library.

## Edit on a Mac

Replace `user@host` with your SSH destination. If you already have a checkout, open that directory instead of cloning again.

```bash
git clone -o server user@host:signallab-dashboard.git
cd signallab-dashboard
open .
python3 preview.py
```

The preview opens [localhost on port 8766](http://127.0.0.1:8766) with sample readings and chat disabled. Edit files in your preferred editor and refresh the page to see the changes. Press Control-C in Terminal to stop the preview. Use Python 3.9 or newer.

| File | Purpose |
| --- | --- |
| `static/index.html` | Page structure and labels |
| `static/style.css` | Colors, typography, layout and responsive styles |
| `static/art.js` | Mountain illustration |
| `static/app.js` | Clock, charts, settings and chat interactions |
| `server.py` | Linux telemetry, request handling and Codex integration |
| `preview.py` | Local development server with simulated data |
| `mac/SignalLab.command` | Portable macOS launcher for the live dashboard |
| `systemd/dashboard.service` | Linux user service definition |

Run the tests with `python3 -m unittest -v`. They use a simulated Codex process. The Linux monitoring test requires procfs.

## Keep a private copy on GitHub

The clone command above names the SSH remote `server`, so `origin` is available for GitHub. If the repository does not exist and you have the GitHub CLI signed into the intended account, run this once from the checkout.

```bash
gh repo create signallab-dashboard --private --source=. --remote=origin --push
```

If you already created an empty private GitHub repository, use its clone URL instead.

```bash
git remote add origin https://github.com/YOUR-USERNAME/signallab-dashboard.git
git push -u origin main
```

Use `git push origin main` to update GitHub. If you start on another computer with a GitHub clone, add the SSH remote once with `git remote add server user@host:signallab-dashboard.git`.

## Deploy changes to the live dashboard

Save and review the edits in your local checkout. Commit the files you intend to deploy. For example, after a styling change, run

```bash
git add static/style.css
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

Double-click `mac/SignalLab.command` on your Mac and enter your SSH destination. Alternatively, run `SIGNALLAB_HOST=user@host ./mac/SignalLab.command`. For a remote user ID other than 1000, set `SIGNALLAB_UID` to the output of `id -u` on the server. Keep the launcher open while using [the live dashboard](http://127.0.0.1:8765).

## Privacy

- The live dashboard listens on the user's Unix socket. Only forward it to loopback on a trusted Mac. Local programs on that Mac can access the forwarded port.
- Chat uses the server account's Codex allowance and read-only sandbox. It can read files. Prompts go to Codex. The dashboard's chat history lives outside this repository in `~/.local/state/signallab-dashboard/`, in addition to Codex's own session history.
- Keep credentials, local addresses, chat data and machine-specific launchers out of commits. The Inter font is bundled under the license in `Inter-LICENSE.txt`.
