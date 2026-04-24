const { Client } = require("discord.js-selfbot-v13");
const chalk = require("chalk");
const fs = require("fs");
const toml = require("toml");
const { parse, has_rare } = require("./badges");

const config = toml.parse(fs.readFileSync("./config.toml", "utf-8"));

const hex_rgb = (h) => {
  const s = h.replace("#", "");
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};

const gradient = (text, from = "#a879ff", to = "#ffffff") => {
  const [fr, fg, fb] = hex_rgb(from);
  const [tr, tg, tb] = hex_rgb(to);
  const chars = [...text];
  return chars.map((ch, i) => {
    const t = chars.length <= 1 ? 0 : i / (chars.length - 1);
    const r = Math.round(fr + (tr - fr) * t);
    const g = Math.round(fg + (tg - fg) * t);
    const b = Math.round(fb + (tb - fb) * t);
    return chalk.rgb(r, g, b)(ch);
  }).join("");
};

const c = {
  dim: chalk.hex("#5f5f6a"),
  soft: chalk.hex("#e8e8ea"),
  accent: chalk.hex("#a879ff"),
  ok: chalk.hex("#7fd889"),
  warn: chalk.hex("#f4b560"),
  err: chalk.hex("#ef6a6a"),
  count: chalk.hex("#d4c2ff"),
};

const log = {
  info: (msg) => console.log(c.dim("·") + " " + c.soft(msg)),
  ok: (msg) => console.log(c.ok("✓") + " " + c.soft(msg)),
  warn: (msg) => console.log(c.warn("!") + " " + c.soft(msg)),
  err: (msg) => console.log(c.err("×") + " " + c.soft(msg)),
  event: (msg) => console.log(c.accent("→") + " " + c.soft(msg)),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const client = new Client();

const PROFILE_CONCURRENCY = 10;
const PROFILE_RETRIES = 6;
const WEBHOOK_COUNT = 1;
const SCROLL_DELAY = 400;
const FLUSH_EVERY = 50;

const PROFILE_URL = (id) =>
  `https://ptb.discord.com/api/v9/users/${id}/profile?type=sidebar&with_mutual_guilds=true&with_mutual_friends=false&with_mutual_friends_count=true`;

const PROFILE_HEADERS = {
  "Authorization": config.token,
  "Accept": "*/*",
  "Accept-Language": "tr,en-US;q=0.9",
  "X-Discord-Locale": "en-US",
  "X-Discord-Timezone": "Europe/Istanbul",
  "X-Debug-Options": "bugReporterEnabled",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.1190 Chrome/138.0.7204.251 Electron/37.6.0 Safari/537.36",
  "sec-ch-ua": "\"Not)A;Brand\";v=\"8\", \"Chromium\";v=\"138\"",
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": "\"Windows\"",
  "Referer": "https://ptb.discord.com/channels/@me",
};

let diag_logged = 0;
const log_diag = async (res) => {
  if (diag_logged >= 3) return;
  diag_logged++;
  const body = await res.text().catch(() => "");
  log.err(`profile ${res.status} ${res.headers.get("content-type") || ""} ${body.slice(0, 200).replace(/\s+/g, " ")}`);
};

const fetch_profile = async (user_id) => {
  for (let attempt = 0; attempt < PROFILE_RETRIES; attempt++) {
    try {
      const res = await fetch(PROFILE_URL(user_id), { headers: PROFILE_HEADERS });

      if (res.status === 429) {
        const clone = res.clone();
        const data = await res.json().catch(() => ({}));
        await log_diag(clone);
        const wait = Math.min((data.retry_after ?? 1) * 1000 + 200, 10000);
        await sleep(wait);
        continue;
      }

      if (res.status >= 500) {
        await log_diag(res);
        await sleep(500 * (attempt + 1));
        continue;
      }

      if (!res.ok) {
        await log_diag(res);
        return null;
      }

      return await res.json();
    } catch (err) {
      if (diag_logged < 3) { diag_logged++; log.err(`profile fetch exception: ${err.message}`); }
      await sleep(500 * (attempt + 1));
    }
  }
  return null;
};

const normalize_member = (raw) => {
  const u = raw.user;
  const tag = u.discriminator && u.discriminator !== "0"
    ? `${u.username}#${u.discriminator}`
    : u.username;
  return {
    user: {
      id: u.id,
      username: u.username,
      discriminator: u.discriminator,
      bot: u.bot || false,
      tag,
      flags: { bitfield: u.public_flags || 0 },
    },
  };
};

const pick_scan_channel = (guild) => {
  const text = guild.channels.cache.find(
    (ch) => (ch.type === "GUILD_TEXT" || ch.type === 0) && ch.viewable
  );
  if (text) return text;
  return guild.channels.cache.find((ch) => ch.viewable) || guild.channels.cache.first();
};

const send_list_request = (guild_id, channel_id, ranges) => {
  const payload = {
    op: 14,
    d: {
      guild_id,
      typing: true,
      threads: false,
      activities: true,
      channels: { [channel_id]: ranges },
    },
  };
  const shard = client.ws.shards && client.ws.shards.first && client.ws.shards.first();
  if (shard && typeof shard.send === "function") shard.send(payload);
  else if (typeof client.ws.broadcast === "function") client.ws.broadcast(payload);
  else client.ws.connection.send(JSON.stringify(payload));
};

const scan_and_process = async (guild, webhooks) => {
  const channel = pick_scan_channel(guild);
  const member_count = guild.memberCount || 0;
  const need_supplement = member_count > 10000;
  log.event(`scanning ${c.accent(guild.name)} ${c.dim("·")} ${c.count(member_count)} members`);

  try {
    await webhooks[0].send({ content: `**scanning ${guild.name}** (${member_count} members)` });
  } catch {}

  const rare_queue = [];
  const rare_lines = [];
  const seen = new Set();
  let total = 0;
  let processed = 0;
  let group_total = 0;
  let scan_finished = false;

  const ingest = (raw) => {
    if (!raw || !raw.user || seen.has(raw.user.id)) return;
    seen.add(raw.user.id);
    if (raw.user.bot) return;
    total++;
    if (has_rare(raw.user.public_flags || 0)) rare_queue.push(normalize_member(raw));
  };

  const raw_handler = (packet) => {
    if (packet.t !== "GUILD_MEMBER_LIST_UPDATE") return;
    const d = packet.d;
    if (d.guild_id !== guild.id) return;

    if (Array.isArray(d.groups) && d.groups.length > 0) {
      group_total = d.groups.reduce((s, g) => s + (g.count || 0), 0);
    }

    for (const op of d.ops || []) {
      if (op.op === "SYNC") {
        for (const item of op.items || []) ingest(item.member);
      } else if ((op.op === "UPDATE" || op.op === "INSERT") && op.item) {
        ingest(op.item.member);
      }
    }
  };

  client.on("raw", raw_handler);

  const fetch_bulk = async () => {
    log.info("fetching members");
    try {
      const all = await guild.members.fetch();
      for (const m of all.values()) {
        ingest({
          user: {
            id: m.user.id,
            username: m.user.username,
            discriminator: m.user.discriminator || "0",
            bot: m.user.bot || false,
            public_flags: m.user.flags?.bitfield || 0,
          },
        });
      }
      log.info(`${c.count(all.size)} members fetched`);
    } catch (err) {
      log.err(`bulk fetch failed: ${err.message}`);
    }
  };

  const scroll_member_list = async () => {
    if (!channel) { log.warn("no channel available, skipping scroll"); return; }
    log.info(`scrolling member list ${c.dim("via")} #${channel.name}`);
    send_list_request(guild.id, channel.id, [[0, 99]]);
    await sleep(1500);

    if (group_total === 0) {
      log.warn("member list empty");
      return;
    }
    log.info(`${c.count(group_total)} in list`);

    let cursor = 100;
    let stuck = 0;
    let last_size = seen.size;
    const hard_cap = Math.max(group_total + 500, 2000);

    while (cursor < hard_cap && stuck < 5) {
      const ranges = [
        [cursor, cursor + 99],
        [cursor + 100, cursor + 199],
        [cursor + 200, cursor + 299],
      ];
      send_list_request(guild.id, channel.id, ranges);
      cursor += 300;
      await sleep(SCROLL_DELAY);

      if (seen.size === last_size) stuck++;
      else { stuck = 0; last_size = seen.size; }

      if (cursor % 1500 < 300) {
        log.info(`scroll ${c.count(seen.size)}/${c.count(group_total)} ${c.dim("·")} ${c.count(rare_queue.length + processed)} rare`);
      }
    }
  };

  const producer = async () => {
    await fetch_bulk();
    if (need_supplement || seen.size < Math.floor(member_count * 0.6)) {
      await scroll_member_list();
    }
    scan_finished = true;
    log.info(`scan done ${c.dim("·")} ${c.count(total)} total ${c.dim("·")} ${c.count(rare_queue.length + processed)} rare`);
  };

  let rare_total = 0;
  let wh_idx = 0;

  const flush_chunk = async (lines) => {
    if (lines.length === 0) return;
    const chunks = [];
    let cur = "";
    for (const line of lines) {
      if ((cur + line + "\n").length > 1999) { chunks.push(cur); cur = line + "\n"; }
      else cur += line + "\n";
    }
    if (cur) chunks.push(cur);

    await Promise.all(chunks.map((chunk, i) => {
      const wh = webhooks[(wh_idx + i) % webhooks.length];
      return wh.send({ content: chunk }).catch((err) => log.err(`send failed: ${err.message}`));
    }));
    wh_idx = (wh_idx + chunks.length) % webhooks.length;
    log.info(`sent ${c.count(lines.length)} ${c.dim("·")} ${chunks.length} msg`);
  };

  let missed = 0;
  const consumer = async () => {
    while (!scan_finished || rare_queue.length > 0) {
      const member = rare_queue.shift();
      if (!member) { await sleep(30); continue; }
      const profile = await fetch_profile(member.user.id);

      if (!profile) { missed++; continue; }

      const badge_data = parse(member, profile);
      rare_lines.push(`\`${member.user.tag}\` (${member.user.id}) ${badge_data.emojis}`);
      processed++;
      rare_total++;
      if (processed % 50 === 0) log.info(`${c.count(processed)} profiles`);
    }
  };

  let flusher_done = false;
  const flusher = async () => {
    while (!flusher_done) {
      if (rare_lines.length >= FLUSH_EVERY) {
        const chunk = rare_lines.splice(0, FLUSH_EVERY);
        await flush_chunk(chunk);
      } else {
        await sleep(250);
      }
    }
    if (rare_lines.length > 0) await flush_chunk(rare_lines.splice(0));
  };

  const flusher_promise = flusher();

  try {
    await Promise.all([
      producer(),
      ...Array.from({ length: PROFILE_CONCURRENCY }, () => consumer()),
    ]);
  } finally {
    flusher_done = true;
    await flusher_promise;
    client.off("raw", raw_handler);
  }

  try {
    await webhooks[0].send({
      content: `**scan complete: ${guild.name}**\ntotal: ${total}\nrare badges: ${rare_total}`,
    });
  } catch {}

  if (missed > 0) log.warn(`${c.count(missed)} profiles unreachable (skipped)`);
  log.ok(`${gradient("complete")} ${c.dim("·")} ${c.count(total)} scanned ${c.dim("·")} ${c.count(rare_total)} rare`);
};

client.on("ready", async () => {
  console.log();
  console.log("  " + gradient("ege0x77czz/discord-badge-scraper", "#a879ff", "#ffffff"));
  console.log("  " + c.dim(client.user.tag) + c.dim(" · ") + c.count(client.guilds.cache.size) + c.dim(" servers · ") + c.count(client.relationships.friendCache.size) + c.dim(" friends"));
  console.log();
});

const start_check = async (guild) => {
  const target = client.guilds.cache.get(config.target_server);
  if (!target) { log.err("target server not in cache"); return; }
  const category = target.channels.cache.get(config.target_category);
  if (!category) { log.err("target category not found"); return; }

  let channel;
  try {
    channel = await target.channels.create(guild.name, {
      type: "GUILD_TEXT",
      parent: category.id,
    });
  } catch (err) {
    log.err(`channel create failed: ${err.message}`);
    return;
  }

  let webhooks;
  try {
    const avatar = client.user.displayAvatarURL({ format: "png" });
    webhooks = await Promise.all(
      Array.from({ length: WEBHOOK_COUNT }, () =>
        channel.createWebhook("scraper", { avatar })
      )
    );
  } catch (err) {
    log.err(`webhook create failed: ${err.message}`);
    return;
  }

  log.ok(`channel ${c.accent("#" + channel.name)} ready`);
  await scan_and_process(guild, webhooks);
};

client.on("guildCreate", async (guild) => {
  try {
    log.event(`joined ${c.accent(guild.name)}`);
    await start_check(guild);
  } catch (err) {
    log.err(`failed: ${err.message}`);
  }
});

client.on("messageCreate", async (msg) => {
  const allowed = [client.user.id, ...config.owners];
  if (!allowed.includes(msg.author.id)) return;
  if (msg.channel.id !== config.command_channel) return;
  if (!msg.content.startsWith(config.prefix + "check ")) return;

  const server_id = msg.content.split(" ")[1]?.trim();
  if (!server_id) return;

  try {
    const guild = client.guilds.cache.get(server_id);
    if (!guild) {
      await msg.channel.send("server not found (not in cache)");
      return;
    }
    log.event(`manual ${c.accent(guild.name)}`);
    await msg.channel.send(`checking **${guild.name}**...`);
    await start_check(guild);
  } catch (err) {
    log.err(`check failed: ${err.message}`);
    try { await msg.channel.send(`error: ${err.message}`); } catch {}
  }
});

client.login(config.token);
