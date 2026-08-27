import { GRID_SIZE, MOTHERLODE_ODDS, SOLO_TILE_COUNT } from "./constants.ts";
import type { VrfOutcome } from "./types.ts";

/** xorshift64* — deterministic, no crypto import, isomorphic. */
export function xorshift64(state: bigint): bigint {
  let x = state & 0xffffffffffffffffn;
  if (x === 0n) x = 0x9e3779b97f4a7c15n;
  x ^= x >> 12n;
  x ^= x << 25n;
  x ^= x >> 27n;
  return (x * 0x2545f4914f6cdd1dn) & 0xffffffffffffffffn;
}

export function mix(seed: number, roundId: number, salt = 0): bigint {
  let s =
    (BigInt(seed >>> 0) << 32n) ^
    BigInt(roundId >>> 0) ^
    (BigInt(salt >>> 0) * 0x9e3779b97f4a7c15n);
  s = xorshift64(s);
  s = xorshift64(s);
  return s;
}

export function entropyHex(seed: number, roundId: number): string {
  const a = mix(seed, roundId, 1);
  const b = mix(seed, roundId, 2);
  return (a.toString(16).padStart(16, "0") + b.toString(16).padStart(16, "0")).slice(0, 32);
}

export function pickUnique(start: bigint, count: number, mod: number): number[] {
  const out: number[] = [];
  let s = start;
  let guard = 0;
  while (out.length < count && guard < 256) {
    s = xorshift64(s);
    const n = Number(s % BigInt(mod));
    if (!out.includes(n)) out.push(n);
    guard += 1;
  }
  return out;
}

/**
 * Demo / test VRF. On-chain this is replaced by Supra dVRF `vector<u256>`
 * (winning tile = rng[0] % 25, motherlode = rng[1] % 625 == 0).
 */
export function deriveVrf(seed: number, roundId: number): VrfOutcome {
  const a = mix(seed, roundId, 11);
  const b = mix(seed, roundId, 13);
  const c = mix(seed, roundId, 17);
  const winningTile = Number(a % BigInt(GRID_SIZE));
  const motherlodeHit = b % MOTHERLODE_ODDS === 0n;
  const soloTiles = pickUnique(c, SOLO_TILE_COUNT, GRID_SIZE).sort((x, y) => x - y);
  return { winningTile, motherlodeHit, soloTiles };
}

/** Solo flags for the *next* round are pre-revealed from this round's entropy. */
export function soloTilesForRound(seed: number, roundId: number): number[] {
  return deriveVrf(seed, roundId).soloTiles;
}
