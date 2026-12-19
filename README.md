# Kick Rocks! Discord bot

A standalone Discord bot for the Roblox game **Kick Rocks! 🎁 FREE GEMS**.

It does two jobs:

1. **Sets up the Discord server in one run.** It creates the roles and channels, posts and pins the info messages, and adds ping-role buttons.
2. **Answers game questions from one data file.** Every game fact comes from [`data/game.json`](data/game.json), which is built from the game bible.

The bot is written for Node.js with discord.js v14. It reads the bot token from the `DISCORD_TOKEN` environment variable. No token is stored in this project.

To keep the bot online 24/7 on a Proxmox home server, see [DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md). The repo is <https://github.com/officialaru/kick-rocks-bot>. Push to `main` and the server updates itself within 5 minutes (see [Live updates from GitHub](DEPLOY-PROXMOX.md#live-updates-from-github)).

---

## What the bot does

### Server setup (`npm run setup`)

The setup run creates anything that is missing and skips anything that already exists. It is safe to run again.

**Channels**

Channels are created in this order. New channels are placed at their plan position, so `#welcome` lands at the top.

| Channel | Who can send messages |
| --- | --- |
| `#welcome` | Top of the list. Staff only (read-only for everyone else). Holds the welcome message. |
| `#announcements` | Staff only (read-only for everyone else) |
| `#rules` | Staff only |
| `#how-to-play` | Staff only |
| `#faq` | Staff only |
| `#sneak-peeks` | Everyone |
| `#bugs` | Everyone |
| `#suggestions` | Everyone |
| `#general` | Everyone. The existing `#general` is reused. |
| `#commands` | Staff and bot only (read-only for everyone else). Its topic points players to the bot slash commands. |
| `#off-topic` | Everyone |
| `#roles` | Staff only (the buttons still work for everyone) |
| `#mod-log` | Private staff channel. Hidden from `@everyone`. Visible to the `Moderator` role and the bot. |

**Roles**

| Role | Notes |
| --- | --- |
| `Moderator` | Red. Can manage messages, warn/timeout members, and kick members. |
| `Tester` | Light blue. Given by staff to verified testers. |
| `Developer` | Purple. Given by staff to verified developers. |
| `VIP` | Gold. Given by staff to verified V.I.P. pass buyers. |
| `Announcements ping` | Self-assign role. Pinged for launch news and big updates. |
| `Game updates ping` | Self-assign role. Pinged for new builds and game changes. |

Only the two ping roles can be self-assigned with buttons. Tester, Developer, and VIP are holder roles and are not self-assignable. The bot does not check Roblox group membership or game pass ownership for you.

**Pinned messages**

- `#rules`: server rules.
- `#how-to-play`: the core loop in six steps.
- `#faq`: the full FAQ, split into two pinned messages so each message stays inside Discord's embed limits.
- `#welcome`: the welcome message with the Roblox group link, the Discord invite link, and a **Report a problem** button.
- `#roles`: the role guide with **Announcements** and **Game updates** buttons.

Every setup message has a footer marker like `Kick Rocks! setup:rules`. A second setup run finds that marker in the pinned or recent messages and skips the message. Do not edit these footers.

If you ran setup before `#welcome` existed, run setup again. It creates `#welcome` and `#commands`, deletes the old welcome message in `#general`, and posts the welcome message in `#welcome`.

The setup run also registers the slash commands on the configured server. The bot registers them again each time it starts. Slash commands work in every channel. `#commands` is only a suggested place to use them.

### Slash commands

| Command | What it does |
| --- | --- |
| `/howtoplay` | The core loop in six steps. |
| `/prices` | Game pass, gem pack, and other prices in Robux. No product IDs. |
| `/rebirth` | What rebirth resets, the +1 multiplier, Kick Power needed for rebirths 1 to 10 and after, and Rebirth Skip. |
| `/spin` | Free spin timer, wheel location, prizes, and odds exactly as listed in the bible. |
| `/vip` | V.I.P. price, where the gold `[VIP]` tag shows, and VIP rank. |
| `/prefixes` | `[DEV]`, `[TESTER]`, and `[VIP]` colors, priority, and check times. |
| `/faq` | Lists FAQ topics. Add `topic:<name>` to get an answer. |
| `/status` | Says the game is not published yet, coming soon, and shows the latest saved build (386). |
| `/links` | Roblox group and Discord invite links. Says no public game page exists yet. |
| `/warn user reason` | Staff only. Adds a warning and logs it to `#mod-log`. |
| `/warnings user` | Staff only. Lists a member's warnings and their IDs. |
| `/delwarn user warning_id` | Staff only. Removes one warning by ID and logs the removal. |

`/faq` topics: How to play, Gemstones and the Index, Speed, Prices, Rebirth, Daily spin, VIP, Prefixes, Kick Power, Mutations, Offline cash, Free gift and tutorial, Leaderboards, Release status, World and portal, and Not confirmed yet.

### Moderation helpers

- **Auto-mod:** Deletes Discord invite links and common scam links from members. It records an auto warning, logs it to `#mod-log`, and posts a short channel notice that deletes itself after 8 seconds.
  - Staff with the `Moderator` role, `Manage Messages`, or `Administrator`, and all bots, are skipped.
  - The bot only moderates the configured server.
  - Link rules are in `data/game.json` under `moderation.blockedLinks`.
- **Warnings:** `/warn`, `/warnings`, and `/delwarn` are for staff. They need the `Moderate Members` permission, the `Moderator` role, or `Administrator`. Each add or removal is logged to `#mod-log`.
  - Warnings are stored in `data/runtime/warnings.json`. This file is created at runtime and is gitignored.
  - To clear all warnings, stop the bot and delete that file.
- **Report button:** The **Report a problem** button on the welcome message in `#welcome` opens a short form. When the form is sent, the bot posts the report in `#mod-log` and pings the `Moderator` role. The report does not create a private ticket channel. If `#mod-log` or the `Moderator` role is missing, the user is asked to tell a moderator directly.
- If `#mod-log` is missing, manual warning commands say so, and the warning is still saved. Auto-mod prints the failed log entry to the bot console.

### Safety rules the bot follows

- It never promises free Robux, free items outside the game, or giveaways.
- It never invents odds, prices, multipliers, or features. Facts that are not confirmed are shown as "not confirmed yet".
- It never says the game is published while `game.status.published` is `false`. It says "not published yet" and "coming soon".
- It does not store Roblox product IDs, place IDs, universe IDs, or team account details. Only player-facing facts are in `data/game.json`.
- Prices are Robux only, through Roblox. Refunds are handled by Roblox support.

---

## Step 1: Create the bot in the Discord Developer Portal

You need a Discord account that can manage the **Kick Rocks!** server (server ID `1583681830450897009`).

1. Open <https://discord.com/developers/applications> and sign in.
2. Select **New Application**. Name it (for example `Kick Rocks! Bot`) and create it.
3. Open the **Bot** tab.
   - To get a token, select **Reset Token**, then copy the token. Treat it like a password.
   - Do **not** paste the token into a chat, a code file, a screenshot, or a git commit. If it leaks, select **Reset Token** again.
4. Stay on the **Bot** tab and scroll to **Privileged Gateway Intents**.
   - Turn **Message Content Intent** ON. The bot needs it to read message text for invite and scam link checks.
   - Leave **Server Members Intent** OFF. The bot does not need it.
   - Leave **Presence Intent** OFF.
   - Select **Save Changes**.
5. Invite the bot to the server with **Administrator**:
   - Open **OAuth2** -> **URL Generator**.
   - Under **Scopes**, check `bot` and `applications.commands`.
   - Under **Bot Permissions**, check `Administrator`.
   - Open the generated URL, choose the **Kick Rocks!** server (`1583681830450897009`), and approve.

   Or use this link after replacing `YOUR_CLIENT_ID` with the **Application ID** from the **General Information** tab:

   ```text
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot%20applications.commands&permissions=8&guild_id=1583681830450897009&disable_guild_select=true
   ```

   `permissions=8` is Administrator. Setup checks for Administrator and stops with a clear message if the bot does not have it.
6. Slash commands do not need a separate deploy step. `npm run setup` registers them, and the bot registers them again on every start.

---

## Step 2: Run the bot on your Windows PC

### 1. Install Node.js

Install **Node.js 22 LTS** or newer from <https://nodejs.org>. Node.js 20 or newer works. Open a new PowerShell window and check:

```powershell
node --version
npm --version
```

### 2. Go to the project folder and install packages

```powershell
cd C:\path\to\kick-rocks-bot
npm install
```

### 3. Set the token in PowerShell

Use the token from the Developer Portal. Keep the quotes. Replace the placeholder with your real token.

```powershell
$env:DISCORD_TOKEN = "PASTE_YOUR_BOT_TOKEN_HERE"
```

This sets the token for the current PowerShell window only. Run `npm run setup` and `npm start` in the same window.

If you want the token to stay on your own PC for future windows, run this once, then open a new PowerShell window:

```powershell
setx DISCORD_TOKEN "PASTE_YOUR_BOT_TOKEN_HERE"
```

Do not save the token in a file inside this project. The project does not load a `.env` file.

Optional: the bot uses server ID `1583681830450897009` from `data/game.json`. To use a different test server, set:

```powershell
$env:DISCORD_GUILD_ID = "YOUR_SERVER_ID"
```

### 4. Run setup

```powershell
npm run setup
```

The command logs in, creates missing roles, channels, and messages, registers the slash commands, prints a summary, and exits.

What to expect:

- First run: roles and channels are created, `#general` is skipped because it already exists, and the setup messages are posted and pinned.
- Later runs: existing roles, channels, and messages are skipped. Nothing is duplicated.
- Older server made before `#welcome` and `#commands` existed: setup creates the two new channels, deletes the old welcome message in `#general`, and posts a fresh welcome message in `#welcome`.
- If the bot is not in the server or lacks Administrator, setup stops with an error and a hint.

### 5. Start the bot

```powershell
npm start
```

Keep this window open while the bot should run. Press `Ctrl+C` to stop it.

On start, the bot logs in, registers the 12 slash commands on the server, and starts handling commands, buttons, reports, and auto-mod. If slash commands do not appear in Discord right away, restart the Discord app (`Ctrl+R`).

### 6. Quick checks in Discord

1. Run `/status`. It should say **not published yet**, **coming soon**, and **latest saved build 386**.
2. Open `#roles` and click **Announcements**. Click it again to remove it.
3. Open `#welcome` and click **Report a problem**. Send a test report. The bot should ping the `Moderator` role in `#mod-log`.
4. As a moderator, run `/warn` on a non-staff test member with a reason. Check `#mod-log` and run `/warnings` on that member.
5. As a non-staff member, post `discord.gg/test` in a test channel. The bot should delete it, log an auto-mod warning in `#mod-log`, and remove its own notice after 8 seconds.

---

## Offline check (no token needed)

```powershell
npm run check
```

This runs without connecting to Discord. It checks:

- game data and required commands, channels, and roles;
- Discord embed and button limits for every setup message and FAQ answer;
- that private Roblox IDs are not in the data or in any rendered output;
- command answers against key facts from the bible;
- invite and scam link matching, plus normal links that must not be blocked;
- the warning store on disk, including repeat reads and concurrent writes;
- `/warn`, `/warnings`, and `/delwarn` handlers with fake Discord objects;
- role button and report modal handlers with fake Discord objects;
- setup and a second setup run on a fake guild, including that existing items are skipped and nothing is duplicated;
- that the bot client builds with the `Guilds`, `GuildMessages`, and `MessageContent` intents only.

The check uses fake Discord objects. It does **not** prove that live Discord accepts every request. Test in the real server after you invite the bot.

Without a token, `npm start` and `npm run setup` stop before connecting to Discord:

```text
DISCORD_TOKEN is not set. Set it in PowerShell before you run the bot or setup. See README.md.
```

---

## Updating game facts later

Edit [`data/game.json`](data/game.json). It is the single source for:

- game facts, links, prices, systems, and "not confirmed yet" notes;
- FAQ topics and labels;
- server channel and role definitions;
- server rules;
- moderation link patterns.

After a change:

- On the Proxmox server, push the change to `main` on GitHub. The update timer pulls it, runs setup, and restarts the bot within 5 minutes. See [Live updates from GitHub](DEPLOY-PROXMOX.md#live-updates-from-github).
- On a local PC, slash commands use the new data as soon as the bot restarts (`Ctrl+C`, then `npm start`).
- Setup messages are not edited on a re-run. They are skipped because they already exist. To refresh a pinned setup message, delete the old bot message in Discord, then run `npm run setup` again. For the FAQ, delete both pinned FAQ messages first if you want both pages rebuilt.
- If you add FAQ content and setup now needs more than two FAQ pages, new FAQ pages are posted on the next `npm run setup`. Delete any old FAQ page that is no longer needed.

When a fact is not in the file, do not guess. Add it only after it is checked in the game, or keep it in the `notConfirmed` list.

---

## Project structure

```text
data/game.json          All game facts, server plan, rules, FAQ topics, link rules
src/index.js            Bot entry point (npm start)
src/client.js           Discord client, intents, event wiring
src/commands.js         Slash command definitions and handlers
src/content.js          Builds embeds, buttons, FAQ answers, and setup messages
src/interactions.js     Ping role buttons and the report form
src/moderation.js       Auto-mod, staff checks, mod-log, report and warning log embeds
src/warnings.js         JSON warning store
src/setup.js            Reusable setup logic
src/setup-cli.js        Setup entry point (npm run setup)
src/deploy-commands.js  Registers slash commands on the server
src/gameData.js         Loads data/game.json and reads environment variables
scripts/check.js        Offline checks (npm run check)
scripts/auto-update.sh  Pulls main, installs packages, runs setup, restarts the bot
deploy/                 systemd units: kick-rocks-bot and the 5-minute update timer
```

---

## Notes and limits

- The bot uses three gateway intents: `Guilds`, `GuildMessages`, and `MessageContent`. Only `MessageContent` is a privileged intent and must be turned on in the Developer Portal.
- Commands are registered per server for instant availability. The default server is `1583681830450897009`. All slash commands work in every channel. Slash command use is not logged to `#mod-log`; only warnings, warning removals, and reports are logged there.
- The bot does not use the Roblox API. It does not verify V.I.P. passes or Roblox group roles. Staff give the Discord `Tester`, `Developer`, and `VIP` roles by hand.
- Administrator is required to run setup. Keep the bot token private and use a strong password on the Discord account that owns the bot.
- This is a long-running local bot. Keep the PowerShell window open, or run it on a PC or server that stays on. To run it 24/7 in a Proxmox LXC container with systemd (or Docker), see [DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md).
