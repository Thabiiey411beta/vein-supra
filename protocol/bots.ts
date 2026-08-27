import { DEMO_PLAYER, UNIT } from "./constants.ts";
import { deploy, faucet, seedAmm, sellVein } from "./engine.ts";
import type { ProtocolState } from "./types.ts";

export const BOTS = [
  { id: "adit", bias: [0, 1, 5, 6] },
  { id: "stope", bias: [18, 19, 23, 24] },
  { id: "winze", bias: [12, 7, 8, 13] },
  { id: "drift", bias: [2, 3, 4, 9] },
  { id: "raise", bias: [15, 20, 21, 16] },
  { id: "collar", bias: [10, 11, 14, 17] },
] as const;

const FUNDED = new Set<string>();
const ACTED = new Set<string>();

export function resetBots() {
  FUNDED.clear();
  ACTED.clear();
}

function botRng(seed: number, round: number, bot: string, salt: number): number {
  let h = seed ^ (round * 374761393) ^ salt;
  for (let i = 0; i < bot.length; i++) h = Math.imul(h ^ bot.charCodeAt(i), 2654435761);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}

export function runBots(state: ProtocolState, now: number) {
  const key = `${state.round.id}`;
  if (ACTED.has(key)) return;
  const elapsed = now - state.round.startMs;
  if (elapsed < 400) return;
  ACTED.add(key);

  for (const bot of BOTS) {
    if (!FUNDED.has(bot.id)) {
      faucet(state, bot.id, (2_400n + BigInt(Math.floor(botRng(state.seed, 0, bot.id, 1) * 800))) * UNIT);
      FUNDED.add(bot.id);
    }
    const acct = state.accounts[bot.id];
    if (!acct) continue;

    if (acct.vein > 80n * UNIT && state.amm.vein === 0n && acct.native > 400n * UNIT) {
      try {
        seedAmm(state, bot.id, 40n * UNIT, 120n * UNIT, now);
      } catch {
        /* ignore */
      }
    } else if (acct.vein > 30n * UNIT && state.amm.native > 50n * UNIT && botRng(state.seed, state.round.id, bot.id, 9) > 0.72) {
      try {
        sellVein(state, bot.id, 8n * UNIT, now);
      } catch {
        /* ignore */
      }
    }

    const nTiles = 1 + Math.floor(botRng(state.seed, state.round.id, bot.id, 3) * 3);
    const budget = acct.native / 12n;
    if (budget < UNIT / 2n) continue;
    const per = budget / BigInt(nTiles);
    for (let i = 0; i < nTiles; i++) {
      const useBias = botRng(state.seed, state.round.id, bot.id, 20 + i) > 0.35;
      const tile = useBias
        ? bot.bias[Math.floor(botRng(state.seed, state.round.id, bot.id, 40 + i) * bot.bias.length)]!
        : Math.floor(botRng(state.seed, state.round.id, bot.id, 60 + i) * 25);
      try {
        deploy(state, bot.id, tile, per, now);
      } catch {
        /* skip */
      }
    }
  }
}

export function isBot(id: string): boolean {
  return id !== DEMO_PLAYER && BOTS.some((b) => b.id === id);
}
