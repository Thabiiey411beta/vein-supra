import {
  AMM_FEE_BPS,
  BASE_EMISSION,
  BOOST_MAX_EXTRA_BPS,
  BOOST_REF_STAKE,
  BPS,
  BURY_BPS,
  BUYBACK_SHARE_BPS,
  DEMO_FAUCET,
  DEMO_PLAYER,
  DEMO_ROUND_MS,
  GRID_SIZE,
  MAX_BURY_BPS,
  MAX_SUPPLY,
  MIN_DEPLOY,
  MIN_EMISSION,
  MOTHERLODE_CONTRIB,
  RAY,
  REFINE_FEE_BPS,
  REFUND_BPS,
  SOLO_TILE_COUNT,
  STAKER_BUYBACK_BPS,
  STAKER_SHARE_BPS,
  TAKE_BPS,
  TRAIL_WINDOW,
  TREASURY_SHARE_BPS,
  UNIT,
} from "./constants.ts";
import { deriveVrf, entropyHex, soloTilesForRound } from "./vrf.ts";
import type {
  AccountState,
  ProtocolState,
  RoundState,
  SettleReceipt,
  TileState,
  VeinEvent,
  VrfOutcome,
} from "./types.ts";

function emptyAccount(): AccountState {
  return {
    native: 0n,
    vein: 0n,
    unrefined: 0n,
    unrefinedDebt: 0n,
    stVein: 0n,
    nativeYieldDebt: 0n,
    nativeYield: 0n,
  };
}

function emptyTile(isSolo: boolean): TileState {
  return { deployed: 0n, miners: {}, isSolo };
}

function pushEvent(state: ProtocolState, e: VeinEvent) {
  state.events.push(e);
  if (state.events.length > 120) state.events.splice(0, state.events.length - 120);
}

export function boostBps(stakedVein: bigint): bigint {
  if (stakedVein <= 0n) return BPS;
  const extra =
    (stakedVein * BOOST_MAX_EXTRA_BPS) / BOOST_REF_STAKE > BOOST_MAX_EXTRA_BPS
      ? BOOST_MAX_EXTRA_BPS
      : (stakedVein * BOOST_MAX_EXTRA_BPS) / BOOST_REF_STAKE;
  return BPS + extra;
}

export function stakedVeinOf(state: ProtocolState, account: string): bigint {
  const a = state.accounts[account];
  if (!a || a.stVein === 0n || state.stVeinSupply === 0n) return 0n;
  return (a.stVein * state.stVeinBacking) / state.stVeinSupply;
}

function minerWeight(state: ProtocolState, account: string, amount: bigint): bigint {
  return (amount * boostBps(stakedVeinOf(state, account))) / BPS;
}

export function ensureAccount(state: ProtocolState, id: string): AccountState {
  if (!state.accounts[id]) state.accounts[id] = emptyAccount();
  return state.accounts[id]!;
}

function openRound(state: ProtocolState, now: number, roundId: number): RoundState {
  const solo = new Set(soloTilesForRound(state.seed, roundId));
  const tiles = Array.from({ length: GRID_SIZE }, (_, i) => emptyTile(solo.has(i)));
  return {
    id: roundId,
    startMs: now,
    endMs: now + state.roundLengthMs,
    status: "open",
    tiles,
    entropy: entropyHex(state.seed, roundId),
    winningTile: null,
    motherlodeHit: false,
    totalDeployed: 0n,
  };
}

export function createInitialState(opts?: {
  now?: number;
  seed?: number;
  roundMs?: number;
  fundDemo?: boolean;
}): ProtocolState {
  const now = opts?.now ?? Date.now();
  const seed = opts?.seed ?? (now ^ 0x51ed_a11e) >>> 0;
  const state: ProtocolState = {
    accounts: {},
    round: openRound(
      {
        accounts: {},
        seed,
        roundLengthMs: opts?.roundMs ?? DEMO_ROUND_MS,
      } as ProtocolState,
      now,
      1,
    ),
    history: [],
    motherlode: 0n,
    totalSupply: 0n,
    buried: 0n,
    unrefinedTotal: 0n,
    refineIndex: 0n,
    stVeinSupply: 0n,
    stVeinBacking: 0n,
    nativeYieldIndex: 0n,
    treasuryNative: 0n,
    buybackPending: 0n,
    amm: { vein: 0n, native: 0n },
    baseEmission: BASE_EMISSION,
    buryBps: BURY_BPS,
    trailingEmitted: [],
    trailingBuried: [],
    events: [],
    roundLengthMs: opts?.roundMs ?? DEMO_ROUND_MS,
    genesisMs: now,
    seed,
    minted: 0n,
  };
  state.round = openRound(state, now, 1);
  if (opts?.fundDemo !== false) {
    ensureAccount(state, DEMO_PLAYER).native = DEMO_FAUCET;
  }
  pushEvent(state, {
    t: now,
    type: "round_open",
    roundId: 1,
    solo: state.round.tiles.flatMap((tile, i) => (tile.isSolo ? [i] : [])),
  });
  return state;
}

export function harvestUnrefined(state: ProtocolState, account: string) {
  const a = ensureAccount(state, account);
  if (a.unrefined === 0n) {
    a.unrefinedDebt = 0n;
    return;
  }
  const accumulated = (a.unrefined * state.refineIndex) / RAY;
  const pending = accumulated > a.unrefinedDebt ? accumulated - a.unrefinedDebt : 0n;
  if (pending > 0n) {
    a.unrefined += pending;
    state.unrefinedTotal += pending;
  }
  a.unrefinedDebt = (a.unrefined * state.refineIndex) / RAY;
}

export function harvestNativeYield(state: ProtocolState, account: string) {
  const a = ensureAccount(state, account);
  if (a.stVein === 0n) {
    a.nativeYieldDebt = 0n;
    return;
  }
  const accumulated = (a.stVein * state.nativeYieldIndex) / RAY;
  const pending = accumulated > a.nativeYieldDebt ? accumulated - a.nativeYieldDebt : 0n;
  if (pending > 0n) a.nativeYield += pending;
  a.nativeYieldDebt = (a.stVein * state.nativeYieldIndex) / RAY;
}

function creditUnrefined(state: ProtocolState, account: string, amount: bigint) {
  if (amount <= 0n) return;
  harvestUnrefined(state, account);
  const a = state.accounts[account]!;
  a.unrefined += amount;
  state.unrefinedTotal += amount;
  a.unrefinedDebt = (a.unrefined * state.refineIndex) / RAY;
}

function distributeNativeYield(state: ProtocolState, amount: bigint) {
  if (amount <= 0n) return;
  if (state.stVeinSupply === 0n) {
    state.treasuryNative += amount;
    return;
  }
  state.nativeYieldIndex += (amount * RAY) / state.stVeinSupply;
}

function mint(state: ProtocolState, amount: bigint): bigint {
  if (amount <= 0n) return 0n;
  const room = MAX_SUPPLY - state.minted;
  const actual = amount > room ? room : amount;
  state.minted += actual;
  state.totalSupply += actual;
  return actual;
}

function burn(state: ProtocolState, amount: bigint) {
  if (amount <= 0n) return;
  const a = amount > state.totalSupply ? state.totalSupply : amount;
  state.totalSupply -= a;
  state.buried += a;
}

function swapNativeForVein(amm: { vein: bigint; native: bigint }, nativeIn: bigint): bigint {
  if (nativeIn <= 0n || amm.vein <= 1n || amm.native <= 0n) return 0n;
  const effective = (nativeIn * (BPS - AMM_FEE_BPS)) / BPS;
  const k = amm.vein * amm.native;
  const newNative = amm.native + effective;
  if (newNative <= 0n) return 0n;
  const newVein = k / newNative;
  const out = amm.vein > newVein ? amm.vein - newVein : 0n;
  const capped = out >= amm.vein ? amm.vein - 1n : out;
  amm.native += nativeIn;
  amm.vein -= capped;
  return capped;
}

function swapVeinForNative(amm: { vein: bigint; native: bigint }, veinIn: bigint): bigint {
  if (veinIn <= 0n || amm.native <= 1n || amm.vein <= 0n) return 0n;
  const effective = (veinIn * (BPS - AMM_FEE_BPS)) / BPS;
  const k = amm.vein * amm.native;
  const newVein = amm.vein + effective;
  if (newVein <= 0n) return 0n;
  const newNative = k / newVein;
  const out = amm.native > newNative ? amm.native - newNative : 0n;
  const capped = out >= amm.native ? amm.native - 1n : out;
  amm.vein += veinIn;
  amm.native -= capped;
  return capped;
}

function executeBuyback(state: ProtocolState, now: number): bigint {
  const spend = state.buybackPending;
  if (spend <= 0n || state.amm.vein <= 1n || state.amm.native <= 0n) return 0n;
  const bought = swapNativeForVein(state.amm, spend);
  state.buybackPending = 0n;
  if (bought <= 0n) return 0n;
  const bury = (bought * state.buryBps) / BPS;
  const toStakers = bought - bury;
  burn(state, bury);
  if (toStakers > 0n) {
    if (state.stVeinSupply > 0n) state.stVeinBacking += toStakers;
    else {
      burn(state, toStakers);
    }
  }
  pushEvent(state, { t: now, type: "buyback", nativeIn: spend, veinBought: bought, buried: bury });
  return bury;
}

function adjustEmissions(state: ProtocolState, now: number, emitted: bigint, buried: bigint) {
  state.trailingEmitted.push(emitted.toString());
  state.trailingBuried.push(buried.toString());
  if (state.trailingEmitted.length > TRAIL_WINDOW) {
    state.trailingEmitted.shift();
    state.trailingBuried.shift();
  }
  if (state.trailingEmitted.length < 12) return;
  let e = 0n;
  let b = 0n;
  for (const x of state.trailingEmitted) e += BigInt(x);
  for (const x of state.trailingBuried) b += BigInt(x);
  let changed = false;
  if (e > 0n && b * 100n > e * 115n) {
    const next = (state.baseEmission * 95n) / 100n;
    state.baseEmission = next < MIN_EMISSION ? MIN_EMISSION : next;
    if (state.buryBps + 25n > MAX_BURY_BPS) state.buryBps = MAX_BURY_BPS;
    else state.buryBps += 25n;
    changed = true;
  } else if (e > 0n && b * 100n < e * 50n) {
    const next = (state.baseEmission * 105n) / 100n;
    state.baseEmission = next > BASE_EMISSION ? BASE_EMISSION : next;
    changed = true;
  }
  if (changed) {
    pushEvent(state, {
      t: now,
      type: "emission_adjust",
      emission: state.baseEmission,
      buryBps: state.buryBps,
    });
  }
}

function splitWinners(
  state: ProtocolState,
  tile: TileState,
): { account: string; amount: bigint; weight: bigint }[] {
  const entries = Object.entries(tile.miners).map(([account, amount]) => ({
    account,
    amount,
    weight: minerWeight(state, account, amount),
  }));
  if (!tile.isSolo) return entries;
  let max = 0n;
  for (const e of entries) if (e.weight > max) max = e.weight;
  const top = entries.filter((e) => e.weight === max);
  if (top.length === 1) return top;
  return top;
}

export function deploy(
  state: ProtocolState,
  account: string,
  tile: number,
  amount: bigint,
  now = Date.now(),
): void {
  if (state.round.status !== "open") throw new Error("Round is not open");
  if (now >= state.round.endMs) throw new Error("Round has ended");
  if (tile < 0 || tile >= GRID_SIZE) throw new Error("Tile out of range");
  if (amount < MIN_DEPLOY) throw new Error("Below minimum deployment");
  const a = ensureAccount(state, account);
  if (a.native < amount) throw new Error("Insufficient native balance");
  a.native -= amount;
  const t = state.round.tiles[tile]!;
  t.deployed += amount;
  t.miners[account] = (t.miners[account] ?? 0n) + amount;
  state.round.totalDeployed += amount;
  pushEvent(state, { t: now, type: "deploy", account, tile, amount });
}

export function settle(
  state: ProtocolState,
  now: number,
  override?: VrfOutcome,
): SettleReceipt {
  if (state.round.status !== "open" && state.round.status !== "settling") {
    throw new Error("Nothing to settle");
  }
  state.round.status = "settling";
  const vrf = override ?? deriveVrf(state.seed, state.round.id);
  const winningTile = vrf.winningTile;
  const tile = state.round.tiles[winningTile]!;
  const emptyWin = tile.deployed === 0n;
  const motherlodeHit = vrf.motherlodeHit && !emptyWin;

  const refunds: Record<string, bigint> = {};
  const rewards: Record<string, bigint> = {};
  let protocolNative = 0n;

  for (let i = 0; i < GRID_SIZE; i++) {
    const t = state.round.tiles[i]!;
    const isWin = i === winningTile;
    for (const [account, amount] of Object.entries(t.miners)) {
      if (isWin && !emptyWin) {
        protocolNative += amount;
      } else {
        const back = (amount * REFUND_BPS) / BPS;
        const take = amount - back;
        ensureAccount(state, account).native += back;
        refunds[account] = (refunds[account] ?? 0n) + back;
        protocolNative += take;
        pushEvent(state, { t: now, type: "refund", account, amount: back });
      }
    }
  }

  const buybackCut = (protocolNative * BUYBACK_SHARE_BPS) / BPS;
  const stakerCut = (protocolNative * STAKER_SHARE_BPS) / BPS;
  const treasuryCut = protocolNative - buybackCut - stakerCut;
  state.buybackPending += buybackCut;
  state.treasuryNative += treasuryCut;
  distributeNativeYield(state, stakerCut);

  let emission = 0n;
  let motherlodePayout = 0n;
  const room = MAX_SUPPLY - state.minted;

  if (!emptyWin && state.round.totalDeployed > 0n && room > 0n) {
    const contrib = MOTHERLODE_CONTRIB > room ? room : MOTHERLODE_CONTRIB;
    const mintedContrib = mint(state, contrib);
    state.motherlode += mintedContrib;

    const baseWant = state.baseEmission;
    const base = mint(state, baseWant);
    emission = base;

    if (motherlodeHit && state.motherlode > 0n) {
      motherlodePayout = state.motherlode;
      state.motherlode = 0n;
      pushEvent(state, { t: now, type: "motherlode", amount: motherlodePayout });
    }

    const prize = emission + motherlodePayout;
    const winners = splitWinners(state, tile);
    const totalW = winners.reduce((s, w) => s + w.weight, 0n);
    if (prize > 0n && totalW > 0n) {
      let allocated = 0n;
      winners.forEach((w, idx) => {
        const share = idx === winners.length - 1 ? prize - allocated : (prize * w.weight) / totalW;
        allocated += share;
        creditUnrefined(state, w.account, share);
        rewards[w.account] = (rewards[w.account] ?? 0n) + share;
        pushEvent(state, { t: now, type: "reward", account: w.account, amount: share });
      });
    }
  } else if (state.round.totalDeployed > 0n && room > 0n) {
    const contrib = mint(state, MOTHERLODE_CONTRIB > room ? room : MOTHERLODE_CONTRIB);
    state.motherlode += contrib;
  }

  const buriedBefore = state.buried;
  executeBuyback(state, now);
  const buriedDelta = state.buried - buriedBefore;
  adjustEmissions(state, now, emission + motherlodePayout, buriedDelta);

  state.round.status = "settled";
  state.round.winningTile = winningTile;
  state.round.motherlodeHit = motherlodeHit;

  const receipt: SettleReceipt = {
    winningTile,
    motherlodeHit,
    emission,
    motherlodePayout,
    refunds,
    rewards,
    protocolNative,
    buriedVein: buriedDelta,
    emptyWin,
  };

  state.history.unshift({
    id: state.round.id,
    winningTile,
    motherlodeHit,
    emission,
    motherlodePayout,
    protocolNative,
    buriedVein: buriedDelta,
    totalDeployed: state.round.totalDeployed,
    winnerDeployed: tile.deployed,
    settledAt: now,
    emptyWin,
  });
  if (state.history.length > 48) state.history.length = 48;

  pushEvent(state, {
    t: now,
    type: "settle",
    roundId: state.round.id,
    winningTile,
    motherlodeHit,
    emission,
  });

  const nextId = state.round.id + 1;
  state.round = openRound(state, now, nextId);
  pushEvent(state, {
    t: now,
    type: "round_open",
    roundId: nextId,
    solo: state.round.tiles.flatMap((t, i) => (t.isSolo ? [i] : [])),
  });
  return receipt;
}

export function tick(state: ProtocolState, now: number): SettleReceipt | null {
  if (state.round.status === "open" && now >= state.round.endMs) {
    return settle(state, now);
  }
  return null;
}

export function claim(
  state: ProtocolState,
  account: string,
  amount: bigint,
  now = Date.now(),
): { net: bigint; fee: bigint } {
  harvestUnrefined(state, account);
  const a = state.accounts[account]!;
  if (amount <= 0n || amount > a.unrefined) throw new Error("Invalid claim amount");
  const fee = (amount * REFINE_FEE_BPS) / BPS;
  const net = amount - fee;
  a.unrefined -= amount;
  state.unrefinedTotal -= amount;
  if (fee > 0n) {
    if (state.unrefinedTotal > 0n) {
      state.refineIndex += (fee * RAY) / state.unrefinedTotal;
    } else {
      burn(state, fee);
    }
  }
  a.vein += net;
  a.unrefinedDebt = (a.unrefined * state.refineIndex) / RAY;
  pushEvent(state, { t: now, type: "claim", account, net, fee });
  return { net, fee };
}

export function claimAll(state: ProtocolState, account: string, now = Date.now()) {
  harvestUnrefined(state, account);
  const a = state.accounts[account]!;
  if (a.unrefined === 0n) return { net: 0n, fee: 0n };
  return claim(state, account, a.unrefined, now);
}

export function stake(state: ProtocolState, account: string, amount: bigint, now = Date.now()): bigint {
  harvestNativeYield(state, account);
  const a = ensureAccount(state, account);
  if (amount <= 0n || amount > a.vein) throw new Error("Invalid stake amount");
  a.vein -= amount;
  let minted: bigint;
  if (state.stVeinSupply === 0n || state.stVeinBacking === 0n) {
    minted = amount;
    state.stVeinBacking = amount;
    state.stVeinSupply = amount;
  } else {
    minted = (amount * state.stVeinSupply) / state.stVeinBacking;
    if (minted === 0n) throw new Error("Stake too small");
    state.stVeinBacking += amount;
    state.stVeinSupply += minted;
  }
  a.stVein += minted;
  a.nativeYieldDebt = (a.stVein * state.nativeYieldIndex) / RAY;
  pushEvent(state, { t: now, type: "stake", account, vein: amount, st: minted });
  return minted;
}

export function unstake(state: ProtocolState, account: string, stAmount: bigint, now = Date.now()): bigint {
  harvestNativeYield(state, account);
  const a = ensureAccount(state, account);
  if (stAmount <= 0n || stAmount > a.stVein) throw new Error("Invalid unstake amount");
  if (state.stVeinSupply === 0n) throw new Error("Nothing staked");
  const veinOut = (stAmount * state.stVeinBacking) / state.stVeinSupply;
  a.stVein -= stAmount;
  state.stVeinSupply -= stAmount;
  state.stVeinBacking -= veinOut;
  a.vein += veinOut;
  a.nativeYieldDebt = a.stVein === 0n ? 0n : (a.stVein * state.nativeYieldIndex) / RAY;
  pushEvent(state, { t: now, type: "unstake", account, st: stAmount, vein: veinOut });
  return veinOut;
}

export function claimNativeYield(state: ProtocolState, account: string): bigint {
  harvestNativeYield(state, account);
  const a = state.accounts[account]!;
  const y = a.nativeYield;
  a.nativeYield = 0n;
  a.native += y;
  return y;
}

export function claimAndRestake(
  state: ProtocolState,
  account: string,
  amount: bigint,
  now = Date.now(),
): { net: bigint; fee: bigint; st: bigint } {
  const { net, fee } = claim(state, account, amount, now);
  const st = net > 0n ? stake(state, account, net, now) : 0n;
  return { net, fee, st };
}

export function seedAmm(
  state: ProtocolState,
  account: string,
  vein: bigint,
  native: bigint,
  now = Date.now(),
) {
  const a = ensureAccount(state, account);
  if (vein <= 0n || native <= 0n) throw new Error("Both sides required");
  if (a.vein < vein || a.native < native) throw new Error("Insufficient balances");
  a.vein -= vein;
  a.native -= native;
  state.amm.vein += vein;
  state.amm.native += native;
  pushEvent(state, { t: now, type: "amm_seed", account, vein, native });
}

export function sellVein(state: ProtocolState, account: string, vein: bigint, now = Date.now()): bigint {
  const a = ensureAccount(state, account);
  if (vein <= 0n || a.vein < vein) throw new Error("Invalid sell");
  if (state.amm.native <= 1n) throw new Error("No liquidity");
  const out = swapVeinForNative(state.amm, vein);
  if (out <= 0n) throw new Error("Slippage too high");
  a.vein -= vein;
  a.native += out;
  pushEvent(state, { t: now, type: "swap", account, side: "sell", vein, native: out });
  return out;
}

export function buyVein(state: ProtocolState, account: string, native: bigint, now = Date.now()): bigint {
  const a = ensureAccount(state, account);
  if (native <= 0n || a.native < native) throw new Error("Invalid buy");
  if (state.amm.vein <= 1n) throw new Error("No liquidity");
  const out = swapNativeForVein(state.amm, native);
  if (out <= 0n) throw new Error("Slippage too high");
  a.native -= native;
  a.vein += out;
  pushEvent(state, { t: now, type: "swap", account, side: "buy", vein: out, native });
  return out;
}

export function faucet(state: ProtocolState, account: string, amount: bigint) {
  ensureAccount(state, account).native += amount;
}

export function expectedCostPerVein(state: ProtocolState): {
  nativePerVein: number;
  sampleRounds: number;
  lastProtocolNative: bigint;
  lastEmission: bigint;
} {
  const sample = state.history.filter((h) => h.emission + h.motherlodePayout > 0n).slice(0, 20);
  if (sample.length === 0) {
    // Closed-form: uniform 25-tile, equal fill D. Loss = 0.07*(24/25)D + 1*(1/25)D = 0.1072 D
    // Emission ≈ 1.2 VEIN. Independent of D — cost scales with D, so report model at 1 native/tile.
    const modelLoss = Number(TAKE_BPS) / Number(BPS) * (24 / 25) + 1 / 25;
    const modelEm = Number(state.baseEmission + MOTHERLODE_CONTRIB) / Number(UNIT);
    return {
      nativePerVein: modelEm > 0 ? (modelLoss * 25) / modelEm : 0,
      sampleRounds: 0,
      lastProtocolNative: 0n,
      lastEmission: 0n,
    };
  }
  let native = 0n;
  let vein = 0n;
  for (const h of sample) {
    native += h.protocolNative;
    vein += h.emission + h.motherlodePayout;
  }
  const last = sample[0]!;
  return {
    nativePerVein: vein > 0n ? Number(native) / Number(vein) : 0,
    sampleRounds: sample.length,
    lastProtocolNative: last.protocolNative,
    lastEmission: last.emission + last.motherlodePayout,
  };
}

export function previewUnrefined(state: ProtocolState, account: string): bigint {
  const a = state.accounts[account];
  if (!a || a.unrefined === 0n) return 0n;
  const accumulated = (a.unrefined * state.refineIndex) / RAY;
  const pending = accumulated > a.unrefinedDebt ? accumulated - a.unrefinedDebt : 0n;
  return a.unrefined + pending;
}

export function previewNativeYield(state: ProtocolState, account: string): bigint {
  const a = state.accounts[account];
  if (!a) return 0n;
  if (a.stVein === 0n) return a.nativeYield;
  const accumulated = (a.stVein * state.nativeYieldIndex) / RAY;
  const pending = accumulated > a.nativeYieldDebt ? accumulated - a.nativeYieldDebt : 0n;
  return a.nativeYield + pending;
}

export function tileTotals(round: RoundState): bigint[] {
  return round.tiles.map((t) => t.deployed);
}

export function soloCount(round: RoundState): number {
  return round.tiles.reduce((n, t) => n + (t.isSolo ? 1 : 0), 0);
}

export function cloneState(state: ProtocolState): ProtocolState {
  return jsonToState(stateToJson(state));
}

type Json = string;

function revive(_k: string, v: unknown): unknown {
  if (typeof v === "string" && /^-?\d+n$/.test(v)) return BigInt(v.slice(0, -1));
  return v;
}

function replace(_k: string, v: unknown): unknown {
  return typeof v === "bigint" ? `${v}n` : v;
}

export function stateToJson(state: ProtocolState): Json {
  return JSON.stringify(state, replace);
}

export function jsonToState(raw: Json): ProtocolState {
  return JSON.parse(raw, revive) as ProtocolState;
}

export { SOLO_TILE_COUNT };
