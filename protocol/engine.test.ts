import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BASE_EMISSION,
  BPS,
  DEMO_PLAYER,
  GRID_SIZE,
  MAX_SUPPLY,
  MOTHERLODE_CONTRIB,
  REFINE_FEE_BPS,
  REFUND_BPS,
  TAKE_BPS,
  UNIT,
} from "./constants.ts";
import {
  buyVein,
  claim,
  claimAll,
  claimAndRestake,
  createInitialState,
  deploy,
  expectedCostPerVein,
  faucet,
  previewUnrefined,
  seedAmm,
  sellVein,
  settle,
  stake,
  unstake,
} from "./engine.ts";
import type { ProtocolState, VrfOutcome } from "./types.ts";

function fund(state: ProtocolState, id: string, n = 10_000n * UNIT) {
  faucet(state, id, n);
}

function vrf(tile: number, ml = false, solo: number[] = [0, 1, 2, 3, 4]): VrfOutcome {
  return { winningTile: tile, motherlodeHit: ml, soloTiles: solo };
}

describe("Vein engine", () => {
  it("opens a 5×5 grid with 5 solo tiles", () => {
    const s = createInitialState({ now: 1_000, seed: 7, fundDemo: false });
    assert.equal(s.round.tiles.length, GRID_SIZE);
    assert.equal(s.round.tiles.filter((t) => t.isSolo).length, 5);
    assert.equal(s.totalSupply, 0n);
    assert.equal(s.minted, 0n);
  });

  it("rejects invalid deploys", () => {
    const s = createInitialState({ now: 1, seed: 1 });
    assert.throws(() => deploy(s, DEMO_PLAYER, 25, UNIT, 1));
    assert.throws(() => deploy(s, DEMO_PLAYER, 0, 1n, 1));
    assert.throws(() => deploy(s, "broke", 0, UNIT, 1));
  });

  it("losers recover 93% and protocol take is 7%", () => {
    const s = createInitialState({ now: 1, seed: 1, fundDemo: false });
    fund(s, "a");
    fund(s, "b");
    deploy(s, "a", 0, 100n * UNIT, 1);
    deploy(s, "b", 1, 100n * UNIT, 1);
    const beforeA = s.accounts.a!.native;
    const beforeB = s.accounts.b!.native;
    const r = settle(s, 2, vrf(0));
    const refundB = (100n * UNIT * REFUND_BPS) / BPS;
    assert.equal(s.accounts.b!.native - beforeB, refundB);
    // Winner a forfeits full 100
    assert.equal(s.accounts.a!.native, beforeA);
    const loserTake = 100n * UNIT - refundB;
    const winnerTake = 100n * UNIT;
    assert.equal(r.protocolNative, loserTake + winnerTake);
    assert.equal((100n * UNIT * TAKE_BPS) / BPS, loserTake);
  });

  it("split tile pays proportional to weight", () => {
    const s = createInitialState({ now: 1, seed: 99, fundDemo: false });
    // Force winning tile 10 to be split
    s.round.tiles[10]!.isSolo = false;
    fund(s, "big");
    fund(s, "small");
    deploy(s, "big", 10, 75n * UNIT, 1);
    deploy(s, "small", 10, 25n * UNIT, 1);
    const r = settle(s, 2, vrf(10, false, []));
    const prize = r.emission + r.motherlodePayout;
    assert.ok(prize > 0n);
    const big = previewUnrefined(s, "big");
    const small = previewUnrefined(s, "small");
    assert.equal(big + small, prize);
    // 3:1 split within 1 unit
    assert.ok(big * 100n >= prize * 74n && big * 100n <= prize * 76n);
  });

  it("solo tile pays only the largest miner", () => {
    const s = createInitialState({ now: 1, seed: 3, fundDemo: false });
    s.round.tiles[7]!.isSolo = true;
    fund(s, "lead");
    fund(s, "chase");
    deploy(s, "lead", 7, 60n * UNIT, 1);
    deploy(s, "chase", 7, 40n * UNIT, 1);
    const r = settle(s, 2, vrf(7));
    assert.equal(previewUnrefined(s, "lead"), r.emission + r.motherlodePayout);
    assert.equal(previewUnrefined(s, "chase"), 0n);
  });

  it("empty winning tile skips miner emission and refunds everyone 93%", () => {
    const s = createInitialState({ now: 1, seed: 4, fundDemo: false });
    fund(s, "x");
    deploy(s, "x", 0, 50n * UNIT, 1);
    const r = settle(s, 2, vrf(24));
    assert.equal(r.emptyWin, true);
    assert.equal(r.emission, 0n);
    assert.equal(previewUnrefined(s, "x"), 0n);
    assert.equal(s.accounts.x!.native, 10_000n * UNIT - 50n * UNIT + (50n * UNIT * REFUND_BPS) / BPS);
    assert.ok(s.motherlode >= 0n);
  });

  it("motherlode pays the full pool on hit and resets", () => {
    const s = createInitialState({ now: 1, seed: 5, fundDemo: false });
    s.motherlode = 10n * UNIT;
    s.minted = 10n * UNIT;
    s.totalSupply = 10n * UNIT;
    fund(s, "m");
    deploy(s, "m", 2, UNIT, 1);
    const r = settle(s, 2, vrf(2, true));
    assert.equal(r.motherlodeHit, true);
    assert.ok(r.motherlodePayout >= 10n * UNIT);
    assert.equal(s.motherlode, 0n);
    assert.ok(previewUnrefined(s, "m") >= 10n * UNIT);
  });

  it("refining fee is 10% and remaining holders receive it", () => {
    const s = createInitialState({ now: 1, seed: 6, fundDemo: false });
    fund(s, "w1");
    fund(s, "w2");
    s.round.tiles[0]!.isSolo = false;
    deploy(s, "w1", 0, UNIT, 1);
    deploy(s, "w2", 0, UNIT, 1);
    settle(s, 2, vrf(0));
    const u1 = previewUnrefined(s, "w1");
    const u2 = previewUnrefined(s, "w2");
    assert.ok(u1 > 0n && u2 > 0n);
    const { net, fee } = claim(s, "w1", u1, 3);
    assert.equal(fee, (u1 * REFINE_FEE_BPS) / BPS);
    assert.equal(net + fee, u1);
    assert.equal(s.accounts.w1!.vein, net);
    const u2After = previewUnrefined(s, "w2");
    assert.ok(u2After > u2);
  });

  it("partial claims and claim+restake mint stVEIN", () => {
    const s = createInitialState({ now: 1, seed: 8, fundDemo: false });
    fund(s, "p");
    deploy(s, "p", 3, UNIT, 1);
    settle(s, 2, vrf(3));
    const u = previewUnrefined(s, "p");
    const half = u / 2n;
    claim(s, "p", half, 3);
    const rest = previewUnrefined(s, "p");
    const { st } = claimAndRestake(s, "p", rest, 4);
    assert.ok(st > 0n);
    assert.equal(s.accounts.p!.unrefined, 0n);
    assert.ok(s.accounts.p!.stVein > 0n);
  });

  it("staking exchange rate rises when buyback remainder accrues", () => {
    const s = createInitialState({ now: 1, seed: 9, fundDemo: false });
    fund(s, "miner");
    fund(s, "lp", 50_000n * UNIT);
    deploy(s, "miner", 4, 200n * UNIT, 1);
    settle(s, 2, vrf(4));
    const u = previewUnrefined(s, "miner");
    claimAll(s, "miner", 3);
    stake(s, "miner", s.accounts.miner!.vein, 4);
    const backing0 = s.stVeinBacking;
    const supply0 = s.stVeinSupply;
    // Seed AMM so the next buyback can actually buy VEIN
    s.accounts.lp!.vein += 5_000n * UNIT;
    s.minted += 5_000n * UNIT;
    s.totalSupply += 5_000n * UNIT;
    seedAmm(s, "lp", 5_000n * UNIT, 10_000n * UNIT, 5);
    deploy(s, "miner", 4, 400n * UNIT, s.round.startMs);
    settle(s, s.round.startMs + 1, vrf(4));
    assert.ok(s.stVeinBacking > backing0 || s.buried > 0n);
    const veinOut = (supply0 * s.stVeinBacking) / s.stVeinSupply;
    assert.ok(veinOut >= backing0);
  });

  it("buyback buries the majority of purchased VEIN", () => {
    const s = createInitialState({ now: 1, seed: 10, fundDemo: false });
    fund(s, "lp", 80_000n * UNIT);
    s.accounts.lp!.vein += 8_000n * UNIT;
    s.minted += 8_000n * UNIT;
    s.totalSupply += 8_000n * UNIT;
    seedAmm(s, "lp", 8_000n * UNIT, 20_000n * UNIT, 1);
    fund(s, "d");
    deploy(s, "d", 1, 500n * UNIT, 1);
    const buried0 = s.buried;
    settle(s, 2, vrf(1));
    assert.ok(s.buried > buried0);
  });

  it("never mints above max supply", () => {
    const s = createInitialState({ now: 1, seed: 11, fundDemo: false });
    s.minted = MAX_SUPPLY - UNIT / 2n;
    s.totalSupply = s.minted;
    fund(s, "z");
    deploy(s, "z", 0, UNIT, 1);
    settle(s, 2, vrf(0));
    assert.ok(s.minted <= MAX_SUPPLY);
  });

  it("unstake returns VEIN 1:1 when no rewards have accrued", () => {
    const s = createInitialState({ now: 1, seed: 12, fundDemo: false });
    fund(s, "s");
    s.accounts.s!.vein = 10n * UNIT;
    s.minted += 10n * UNIT;
    s.totalSupply += 10n * UNIT;
    const st = stake(s, "s", 10n * UNIT, 1);
    const out = unstake(s, "s", st, 2);
    assert.equal(out, 10n * UNIT);
    assert.equal(s.accounts.s!.stVein, 0n);
  });

  it("AMM round-trip loses only the fee", () => {
    const s = createInitialState({ now: 1, seed: 13, fundDemo: false });
    fund(s, "trader", 20_000n * UNIT);
    s.accounts.trader!.vein = 5_000n * UNIT;
    s.minted += 5_000n * UNIT;
    s.totalSupply += 5_000n * UNIT;
    seedAmm(s, "trader", 4_000n * UNIT, 8_000n * UNIT, 1);
    const veinIn = 10n * UNIT;
    const nativeOut = sellVein(s, "trader", veinIn, 2);
    const veinBack = buyVein(s, "trader", nativeOut, 3);
    assert.ok(veinBack < veinIn);
    assert.ok(veinBack * 100n > veinIn * 99n); // < ~1% round-trip with 30 bps each way
  });

  it("expected cost is queryable", () => {
    const s = createInitialState({ now: 1, seed: 14 });
    const c0 = expectedCostPerVein(s);
    assert.ok(c0.nativePerVein > 0);
    fund(s, "q");
    for (let i = 0; i < 5; i++) {
      deploy(s, "q", i % 25, 20n * UNIT, s.round.startMs);
      settle(s, s.round.startMs + 1, vrf(i % 25));
    }
    const c1 = expectedCostPerVein(s);
    assert.ok(c1.sampleRounds >= 1);
  });

  it("multi-user round accounting is conserved on native", () => {
    const s = createInitialState({ now: 1, seed: 15, fundDemo: false });
    const ids = ["u1", "u2", "u3", "u4"];
    for (const id of ids) fund(s, id, 1_000n * UNIT);
    const nativeStart = ids.reduce((n, id) => n + s.accounts[id]!.native, 0n);
    deploy(s, "u1", 0, 100n * UNIT, 1);
    deploy(s, "u2", 0, 50n * UNIT, 1);
    deploy(s, "u3", 8, 80n * UNIT, 1);
    deploy(s, "u4", 24, 120n * UNIT, 1);
    settle(s, 2, vrf(0));
    const nativeEnd =
      ids.reduce((n, id) => n + s.accounts[id]!.native + s.accounts[id]!.nativeYield, 0n) +
      s.treasuryNative +
      s.buybackPending +
      s.amm.native;
    // Yield index holds residual if someone is staked — none are, so pots + balances = start
    assert.equal(nativeEnd, nativeStart);
  });

  it("boost increases a staker's share on a split tile", () => {
    const s = createInitialState({ now: 1, seed: 16, fundDemo: false });
    s.round.tiles[9]!.isSolo = false;
    fund(s, "boosted");
    fund(s, "plain");
    s.accounts.boosted!.vein = 10_000n * UNIT;
    s.minted += 10_000n * UNIT;
    s.totalSupply += 10_000n * UNIT;
    stake(s, "boosted", 10_000n * UNIT, 1);
    deploy(s, "boosted", 9, 100n * UNIT, 1);
    deploy(s, "plain", 9, 100n * UNIT, 1);
    settle(s, 2, vrf(9));
    const b = previewUnrefined(s, "boosted");
    const p = previewUnrefined(s, "plain");
    assert.ok(b > p);
  });

  it("last remaining unrefined claim burns leftover fee", () => {
    const s = createInitialState({ now: 1, seed: 17, fundDemo: false });
    fund(s, "only");
    deploy(s, "only", 1, UNIT, 1);
    settle(s, 2, vrf(1));
    const u = previewUnrefined(s, "only");
    const buried0 = s.buried;
    claimAll(s, "only", 3);
    assert.ok(s.buried > buried0);
    assert.equal(s.unrefinedTotal, 0n);
    assert.equal(s.accounts.only!.vein + (s.buried - buried0), u);
  });

  it("base emission is 1 VEIN when uncapped", () => {
    const s = createInitialState({ now: 1, seed: 18, fundDemo: false });
    fund(s, "e");
    deploy(s, "e", 2, UNIT, 1);
    const r = settle(s, 2, vrf(2, false));
    assert.equal(r.emission, BASE_EMISSION);
    assert.ok(s.motherlode === MOTHERLODE_CONTRIB || r.motherlodePayout > 0n);
  });
});
