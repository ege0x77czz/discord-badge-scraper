<div align="center">

# discord badge scraper

<p><em>fast selfbot that scans discord servers for users with rare profile badges</em></p>

<p>
  <img alt="node" src="https://img.shields.io/badge/node-18+-A879FF?style=for-the-badge&labelColor=2A2438" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-D4C2FF?style=for-the-badge&labelColor=2A2438" />
  <img alt="status" src="https://img.shields.io/badge/status-active-7FD889?style=for-the-badge&labelColor=2A2438" />
</p>

<p>
  bypasses the 10k gateway member cap on large guilds, streams profile fetches in parallel,<br/>
  and posts findings in real-time batches to a webhook.
</p>

</div>

<br/>

## ▸ features

- **streaming scan** — profile fetches and member listing run in parallel; webhook flushes every 50 matches
- **10k bypass** — supplements `guild.members.fetch` with live member-list scrolling for guilds above the cap
- **modern profile data** — uses the `sidebar` endpoint with full client headers so event badges (april fools, etc.) are included
- **rate-limit aware** — 429 backoff with `retry_after`, 5xx retry, exponential fallback, concurrency tuned for the user profile bucket
- **unified webhook** — single identity; messages merge under one header in discord
- **auto + manual** — scans on `guildCreate`, or trigger manually with `.check <server_id>`

<br/>

## ▸ rare badge flags

detected from `public_flags` before profile fetch.

<table>
  <thead>
    <tr>
      <th align="center">icon</th>
      <th align="left">badge</th>
      <th align="left">bit</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><img src="https://discord.com/assets/48d5bdcffe9e7848067c2e187f1ef951.svg" width="32" height="32" alt="staff"/></td>
      <td>discord employee</td>
      <td><code>1 &lt;&lt; 0</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/34306011e46e87f8ef25f3415d3b99ca.svg" width="32" height="32" alt="partner"/></td>
      <td>partnered server owner</td>
      <td><code>1 &lt;&lt; 1</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/e666a84a7a5ea2abbbfa73adf22e627b.svg" width="32" height="32" alt="hypesquad events"/></td>
      <td>hypesquad events</td>
      <td><code>1 &lt;&lt; 2</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/8353d89b529e13365c415aef08d1d1f4.svg" width="32" height="32" alt="bug hunter 1"/></td>
      <td>bug hunter level 1</td>
      <td><code>1 &lt;&lt; 3</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/f599063762165e0d23e8b11b684765a8.svg" width="32" height="32" alt="bug hunter 2"/></td>
      <td>bug hunter level 2</td>
      <td><code>1 &lt;&lt; 14</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/b802e9af134ff492276d94220e36ec5c.svg" width="32" height="32" alt="early supporter"/></td>
      <td>early supporter</td>
      <td><code>1 &lt;&lt; 9</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/4441e07fe0f46b3cb41b79366236fca6.svg" width="32" height="32" alt="verified developer"/></td>
      <td>verified developer</td>
      <td><code>1 &lt;&lt; 17</code></td>
    </tr>
    <tr>
      <td align="center"><img src="https://discord.com/assets/c981e58b5ea4b7fedd3a643cf0c60564.svg" width="32" height="32" alt="moderator alumni"/></td>
      <td>moderator programs alumni</td>
      <td><code>1 &lt;&lt; 18</code></td>
    </tr>
  </tbody>
</table>

non-rare cosmetics (nitro tenure, boost level, quest, orbs, event badges) are resolved from the profile `badges` array and rendered next to the user.

<br/>

## ▸ setup

```bash
git clone https://github.com/ege0x77czz/discord-badge-scraper.git
cd discord-badge-scraper
npm install
```

> [!NOTE]
> requires **node 18+** — uses native `fetch`

fill in `config.toml`:

```toml
token = "your_token_here"
target_server = "server_id_where_results_go"
target_category = "category_id_for_channels"
command_channel = "channel_id_for_commands"
prefix = "."
owners = ["user_id_1", "user_id_2"]
```

upload the custom badge emojis to your **target_server** — see `badges.js` for the names the scraper expects.

run:

```bash
node index.js
```

<br/>

## ▸ commands

| command | description |
|---|---|
| <kbd>.check &lt;server_id&gt;</kbd> | manually scan a guild the account is in |

commands only work in `command_channel` and only for ids listed in `owners`.

<br/>

## ▸ how it works

1. on join or `.check`, a new text channel is created under `target_category` and a webhook is attached
2. members are pulled via gateway `guild.members.fetch` (up to ~10k)
3. guilds above 10k also get scrolled via the live member-list protocol, deduped against step 2
4. users with rare `public_flags` are queued for profile lookup
5. a pool of workers hits `/users/{id}/profile?type=sidebar` in parallel
6. every 50 completed profiles the results flush to the webhook in ≤2000-char chunks

<br/>

## ▸ config reference

| key | description |
|---|---|
| `token` | your user account token |
| `target_server` | server id where result channels are created |
| `target_category` | category id under which result channels live |
| `command_channel` | channel id where `.check` commands are accepted |
| `prefix` | command prefix |
| `owners` | user ids allowed to issue commands |

tunables in `index.js`:

| constant | default | meaning |
|---|---|---|
| `PROFILE_CONCURRENCY` | 10 | parallel profile fetches |
| `PROFILE_RETRIES` | 6 | retry attempts per profile |
| `FLUSH_EVERY` | 50 | matches per webhook flush |
| `WEBHOOK_COUNT` | 1 | webhooks per result channel |
| `SCROLL_DELAY` | 400 | ms between member-list scroll batches |

<br/>

## ▸ output example

```text
→ scanning test server · 8238 members
· fetching members
· 8238 members fetched
· scan done · 8238 total · 412 rare
· 50 profiles
· sent 50 · 5 msg
· 100 profiles
· sent 50 · 5 msg
✓ complete · 8238 scanned · 412 rare
```

<br/>

---

> [!WARNING]
> this is a **selfbot** using a user token. automating user accounts violates discord's terms of service and can result in a permanent ban. use a throwaway account you don't mind losing.
