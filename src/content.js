import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';
import { game } from './gameData.js';

export const BRAND_COLOR = 0xf5a623;
export const SETUP_FOOTER_PREFIX = 'Kick Rocks! setup:';
export const ROLE_BUTTON_PREFIX = 'role_ping:';
export const REPORT_BUTTON_ID = 'report:open';
export const REPORT_MODAL_ID = 'report:modal';

const FAQ_PAGE_CHARS = 4000;

function formatRobux(amount) {
  return `${amount} Robux`;
}

function formatNumber(amount) {
  return amount.toLocaleString('en-US');
}

function formatList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

function bullets(items) {
  return items.map((item) => `• ${item}`).join('\n');
}

function numbered(items) {
  return items.map((item, index) => `${index + 1}. ${item}`).join('\n');
}

/**
 * Replace plain channel tokens such as "#rules" with real channel mentions
 * when setup has the channel IDs. Without IDs, the plain text stays as is.
 */
export function withMentions(text, mentions = {}) {
  let output = text;
  for (const channel of game.discord.channels) {
    const target = mentions[channel.key];
    if (target?.id) {
      output = output.split(`#${channel.name}`).join(`<#${target.id}>`);
    }
  }
  return output;
}

export function availabilityText() {
  const { shortName, platform, status } = game.game;
  if (status.published) return `${shortName} is published on ${platform}.`;
  return `${shortName} is not published yet. It is coming soon on ${platform}.`;
}

export function getFaqTopic(key) {
  return game.faqTopics.find((topic) => topic.key === key) ?? null;
}

export function isKnownFaqTopic(key) {
  return Boolean(getFaqTopic(key));
}

/**
 * Every answer is built from data/game.json. Update the data file, not this text.
 */
export function faqAnswer(key, mentions = {}) {
  const g = game;
  let text;

  switch (key) {
    case 'how-to-play': {
      text = [
        `**${g.game.oneLiner}**`,
        numbered(g.loop),
        `-# ${availabilityText()}`,
      ].join('\n\n');
      break;
    }

    case 'gems': {
      const kicking = g.systems.kicking;
      const gems = g.systems.gemstones;
      const plot = g.systems.plot;
      text = [
        kicking.summary,
        `${gems.summary} ${gems.index} ${gems.tracking}`,
        `**Your plot:** ${plot.summary} ${plot.vipSign} ${plot.look}`,
        'The full list of gemstones, tiers, and income values is not confirmed yet.',
      ].join('\n\n');
      break;
    }

    case 'speed': {
      const s = g.systems.speed;
      text = [
        s.summary,
        `Run speed caps at **${s.cap}**.`,
        s.notConfirmed,
      ].join('\n\n');
      break;
    }

    case 'prices': {
      const passes = g.store.gamePasses
        .map((pass) => `• ${pass.name} — ${formatRobux(pass.priceRobux)}`)
        .join('\n');
      const gemPacks = g.store.gemPacks
        .map((pack) => `• ${pack.name} — ${formatRobux(pack.priceRobux)}`)
        .join('\n');
      const other = g.store.otherProducts
        .map((product) => {
          const price = product.priceRobux === null ? '' : ` (${formatRobux(product.priceRobux)})`;
          return `• ${product.name}${price}: ${product.note}`;
        })
        .join('\n');

      text = [
        'All prices are in **Robux**, through Roblox. Refunds are handled by Roblox support.',
        `**Game passes**\n${passes}`,
        `**Gem packs**\n${gemPacks}`,
        `**Cash packs:** prices are ${g.store.cashPackPricesRobux.map(formatRobux).join(', ')}.\n**Server Luck:** ${g.store.serverLuckPricesRobux.map(formatRobux).join(', ')}.`,
        other,
        g.store.boostNote,
      ].join('\n\n');
      break;
    }

    case 'rebirth': {
      const r = g.systems.rebirth;
      const table = r.kickPowerNeeded
        .map((amount, index) => `• Rebirth ${index + 1} — ${formatNumber(amount)}`)
        .join('\n');
      text = [
        `${r.summary} It resets ${formatList(r.resets)}.`,
        r.warning,
        `**Kick Power needed**\n${table}\n• Every rebirth after 10 — ${formatNumber(r.kickPowerAfterTen)}`,
        r.skip,
      ].join('\n\n');
      break;
    }

    case 'daily-spin': {
      const s = g.systems.dailySpin;
      const prizes = s.prizes.map((entry) => `• ${entry.prize} — ${entry.odds}`).join('\n');
      text = [
        s.summary,
        s.timerNote,
        `**Prizes and odds**\n${prizes}`,
        `${s.prizesNote} ${s.fallback}`,
        s.oddsNote,
        s.billboard,
      ].join('\n\n');
      break;
    }

    case 'vip': {
      const v = g.vip;
      text = [
        `**${v.name} — ${formatRobux(v.priceRobux)}.**`,
        `VIP buyers get a gold **${v.tag}** tag in:\n${bullets(v.showsOn)}`,
        v.rank,
      ].join('\n\n');
      break;
    }

    case 'prefixes': {
      const p = g.prefixes;
      const prefixes = p.items
        .map((item) => `• **${item.prefix}** — ${item.color}, for ${item.role}`)
        .join('\n');
      text = [
        `Group role prefixes come from the ${p.groupName} Roblox group. Its roles are ${formatList(p.groupRoles)}.\n${prefixes}`,
        p.rule,
        `Prefixes show in ${formatList(p.shownOn)}.`,
        `${p.roleCheck} Role checks repeat every ${p.roleCheckMinutes} minutes. VIP checks repeat every ${p.vipCheckHours} hours.`,
        'These are Roblox group roles. In Discord, Tester, Developer, and VIP roles are given by staff to verified holders.',
      ].join('\n\n');
      break;
    }

    case 'kick-power': {
      const k = g.systems.kickPower;
      const w = g.systems.weights;
      text = [
        k.summary,
        k.capNote,
        ...(k.weightsResetOnRebirth ? ['Weights reset on rebirth.'] : []),
        w.summary,
        `The weights shop sells **${w.shopCount} weights**, from the ${w.range} Names seen in game: ${formatList(w.namesSeen)}.`,
        w.notConfirmed,
      ].join('\n\n');
      break;
    }

    case 'mutations': {
      const m = g.systems.mutations;
      text = [
        m.summary,
        `Known tiers: **${m.knownTiers}** ${m.confirmedExample}`,
        m.index,
        m.notConfirmed,
      ].join('\n\n');
      break;
    }

    case 'offline-cash': {
      const o = g.systems.offlineCash;
      const shares = [
        `${o.shareBasePercent}% share at 0 rebirths`,
        `+${o.sharePerRebirthPercent}% share per rebirth`,
        `Max ${o.shareMaxPercent}% at ${o.shareMaxAtRebirths} or more rebirths`,
        `Offline time stops counting after ${o.maxHours} hours.`,
        `Trips under ${o.minSeconds} seconds pay nothing.`,
      ];
      text = [
        o.summary,
        bullets(shares),
        `${o.window} ${o.boost}`,
      ].join('\n\n');
      break;
    }

    case 'free-gift': {
      const f = g.systems.freeGift;
      const t = g.systems.tutorial;
      text = [
        `${f.summary} ${f.contents}`,
        `Finish the tutorial to earn a **$${formatNumber(t.bonusCash)} bonus**. ${t.bonusNote}`,
        `The tutorial teaches: ${formatList(t.teaches)}.`,
        t.notConfirmed,
      ].join('\n\n');
      break;
    }

    case 'leaderboards': {
      const l = g.systems.leaderboards;
      text = [
        `${l.summary}\n${bullets(l.boards)}`,
        l.vipNote,
      ].join('\n\n');
      break;
    }

    case 'release-status': {
      const s = g.game.status;
      const state = s.published
        ? `**${g.game.shortName} is published on ${g.game.platform}.**`
        : `**${g.game.shortName} is not published yet. It is ${s.label} on ${g.game.platform}.**`;
      text = [
        state,
        `Latest saved build: **${s.latestSavedBuild}**.`,
        'That build number is not a release date. Watch the announcements channel for launch news.',
      ].join('\n\n');
      break;
    }

    case 'world': {
      text = [
        g.world.mapLook,
        `${g.world.portal} Whether the portal goes anywhere is not confirmed yet.`,
      ].join('\n\n');
      break;
    }

    case 'not-confirmed': {
      text = [
        'These facts are not confirmed yet. We will not quote numbers or details until they are checked:',
        bullets(g.notConfirmed),
      ].join('\n\n');
      break;
    }

    default:
      throw new Error(`Unknown FAQ topic: ${key}`);
  }

  return withMentions(text, mentions);
}

function topicEmbed(key, mentions = {}) {
  const topic = getFaqTopic(key);
  if (!topic) throw new Error(`Unknown FAQ topic: ${key}`);
  return new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(topic.label)
    .setDescription(faqAnswer(key, mentions));
}

export function buildTopicPayload(key) {
  return { embeds: [topicEmbed(key)] };
}

export function buildStatusPayload() {
  return { embeds: [topicEmbed('release-status')] };
}

export function buildFaqTopicPayload(key) {
  return { embeds: [topicEmbed(key)] };
}

export function buildFaqListPayload() {
  const topics = game.faqTopics
    .map((topic) => `• **${topic.label}** — ${topic.description}`)
    .join('\n');
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('Kick Rocks! FAQ')
    .setDescription(
      `Pick a topic with \`/faq topic:<name>\`. Leave the topic empty to see this list again.\n\n${topics}\n\n-# If a fact is not confirmed yet, the bot says so.`,
    );
  return { embeds: [embed] };
}

export function buildLinksPayload() {
  const links = game.links;
  const fields = [];
  if (links.gamePage) {
    fields.push({ name: 'Game page', value: links.gamePage });
  }
  fields.push({ name: `${links.groupName} Roblox group`, value: links.group });
  fields.push({ name: 'Discord invite', value: links.discordInvite });
  if (!links.gamePage) {
    fields.push({
      name: 'Game page',
      value: `${game.game.shortName} is not published yet, so there is no public game page link yet.`,
    });
  }

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('Kick Rocks! links')
    .setDescription(`Join the ${links.groupName} Roblox group and the Kick Rocks! Discord server.`)
    .addFields(fields);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('Roblox group').setStyle(ButtonStyle.Link).setURL(links.group),
    new ButtonBuilder().setLabel('Discord invite').setStyle(ButtonStyle.Link).setURL(links.discordInvite),
  );
  if (links.gamePage) {
    row.addComponents(
      new ButtonBuilder().setLabel('Game page').setStyle(ButtonStyle.Link).setURL(links.gamePage),
    );
  }

  return { embeds: [embed], components: [row] };
}

function addFooter(payload, footer) {
  if (!footer) return payload;
  return {
    ...payload,
    embeds: payload.embeds.map((embed) => embed.setFooter({ text: footer })),
  };
}

export function buildRulesPayload({ mentions = {}, footer } = {}) {
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('Kick Rocks! server rules')
    .setDescription(
      'Keep the server fun and friendly for everyone. These rules apply across the whole server.',
    );
  for (const rule of game.serverRules) {
    embed.addFields({
      name: rule.title,
      value: withMentions(rule.text, mentions),
      inline: false,
    });
  }
  return addFooter({ embeds: [embed], allowedMentions: { parse: [] } }, footer);
}

export function buildHowToPlayPayload({ mentions = {}, footer } = {}) {
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('How to play Kick Rocks!')
    .setDescription(faqAnswer('how-to-play', mentions));
  return addFooter({ embeds: [embed], allowedMentions: { parse: [] } }, footer);
}

/**
 * The full FAQ is split into separate messages so each message stays under
 * Discord's 6,000 character limit for all embeds in one message.
 */
export function buildFaqSetupPayloads({ mentions = {}, keyPrefix = 'faq' } = {}) {
  const pages = [];
  let current = '';

  for (const topic of game.faqTopics) {
    const section = `**${topic.label}**\n${faqAnswer(topic.key, mentions)}`;
    if (section.length > FAQ_PAGE_CHARS) {
      throw new Error(`FAQ topic "${topic.key}" is too long for one setup page.`);
    }
    const candidate = current ? `${current}\n\n${section}` : section;
    if (current && candidate.length > FAQ_PAGE_CHARS) {
      pages.push(current);
      current = section;
    } else {
      current = candidate;
    }
  }
  if (current) pages.push(current);

  return pages.map((description, index) => {
    const embed = new EmbedBuilder()
      .setColor(BRAND_COLOR)
      .setTitle(pages.length > 1 ? `Kick Rocks! FAQ (${index + 1}/${pages.length})` : 'Kick Rocks! FAQ')
      .setDescription(description)
      .setFooter({ text: `${SETUP_FOOTER_PREFIX}${keyPrefix}_${index + 1}` });
    return { embeds: [embed], allowedMentions: { parse: [] } };
  });
}

export function buildRolesPayload({ mentions = {}, footer } = {}) {
  const pingRoles = game.discord.roles.filter((role) => role.selfAssignable);
  const holderRoles = game.discord.roles.filter(
    (role) => ['tester', 'developer', 'vip'].includes(role.key),
  );
  const pingLines = pingRoles
    .map((role) => `• **${role.pingLabel}** — ${role.description}`)
    .join('\n');
  const holderNames = holderRoles.map((role) => `**${role.name}**`);
  const holderList = formatList(holderNames);

  const description = withMentions(
    [
      'Use the buttons below to choose your ping roles. Click a button again to remove that role.',
      pingLines,
      `${holderList} are holder roles. Staff give them to verified group role holders and VIP pass buyers. You cannot self-assign them here.`,
    ].join('\n\n'),
    mentions,
  );

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('Get your ping roles')
    .setDescription(description);

  const row = new ActionRowBuilder();
  for (const role of pingRoles) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`${ROLE_BUTTON_PREFIX}${role.key}`)
        .setLabel(role.pingLabel)
        .setStyle(role.key === 'announcements_ping' ? ButtonStyle.Primary : ButtonStyle.Success),
    );
  }

  return addFooter(
    { embeds: [embed], components: [row], allowedMentions: { parse: [] } },
    footer,
  );
}

export function buildWelcomePayload({ mentions = {}, footer } = {}) {
  const links = game.links;
  const status = game.game.status;
  const intro = [
    `This is the community server for **${game.game.name}** on ${game.game.platform}.`,
    game.game.oneLiner,
    `**${availabilityText()}** Latest saved build: **${status.latestSavedBuild}**.`,
    'Start with #rules, then check #how-to-play and #faq. Grab ping roles in #roles. Need help? Use the **Report a problem** button below.',
    `**Links**\n• ${links.groupName} Roblox group: ${links.group}\n• Discord invite: ${links.discordInvite}`,
  ].join('\n\n');

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('Welcome to Kick Rocks! 🎁')
    .setDescription(withMentions(intro, mentions));

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('Roblox group').setStyle(ButtonStyle.Link).setURL(links.group),
    new ButtonBuilder().setLabel('Discord invite').setStyle(ButtonStyle.Link).setURL(links.discordInvite),
    new ButtonBuilder()
      .setCustomId(REPORT_BUTTON_ID)
      .setLabel('Report a problem')
      .setStyle(ButtonStyle.Primary),
  );

  return addFooter(
    { embeds: [embed], components: [row], allowedMentions: { parse: [] } },
    footer,
  );
}

/**
 * Returns the setup payloads for the channels that hold pinned bot messages.
 * Each key is a stable marker stored in the embed footer, so a second setup
 * run can find the message and skip it.
 */
export function buildSetupMessagePlan({ mentions = {} } = {}) {
  const faqPayloads = buildFaqSetupPayloads({ mentions });
  return [
    {
      key: 'rules',
      channelKey: 'rules',
      payload: buildRulesPayload({
        mentions,
        footer: `${SETUP_FOOTER_PREFIX}rules`,
      }),
    },
    {
      key: 'how_to_play',
      channelKey: 'how_to_play',
      payload: buildHowToPlayPayload({
        mentions,
        footer: `${SETUP_FOOTER_PREFIX}how_to_play`,
      }),
    },
    ...faqPayloads.map((payload, index) => ({
      key: `faq_${index + 1}`,
      channelKey: 'faq',
      payload,
    })),
    {
      key: 'roles',
      channelKey: 'roles',
      payload: buildRolesPayload({
        mentions,
        footer: `${SETUP_FOOTER_PREFIX}roles`,
      }),
    },
    {
      key: 'welcome',
      channelKey: 'welcome',
      payload: buildWelcomePayload({
        mentions,
        footer: `${SETUP_FOOTER_PREFIX}welcome`,
      }),
    },
  ];
}
