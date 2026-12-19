import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const GAME_DATA_PATH = fileURLToPath(new URL('../data/game.json', import.meta.url));
export const game = JSON.parse(readFileSync(GAME_DATA_PATH, 'utf8'));

export function getGuildId(env = process.env) {
  return env.DISCORD_GUILD_ID?.trim() || game.discord.serverId;
}

const PLACEHOLDER_TOKEN = /^(fake|your[_-]?(?:bot[_-]?)?token|paste[_-]?|changeme|replace[_-]?me)/i;

/**
 * Reads DISCORD_TOKEN from the environment. Stops with a clear message when the
 * token is missing or is an obvious placeholder, before any Discord connection.
 */
export function getTokenOrExit(env = process.env) {
  const token = env.DISCORD_TOKEN?.trim();
  if (!token) {
    console.error(
      'DISCORD_TOKEN is not set. Set it in PowerShell before you run the bot or setup. See README.md.',
    );
    process.exit(1);
  }
  if (PLACEHOLDER_TOKEN.test(token) || token.includes('<') || token.includes('YOUR_')) {
    console.error(
      'DISCORD_TOKEN looks like a placeholder. Use the real bot token from the Discord Developer Portal.',
    );
    process.exit(1);
  }
  return token;
}
