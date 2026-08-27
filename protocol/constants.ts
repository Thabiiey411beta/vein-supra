/** Vein protocol constants. Shared by the Move spec, the TS engine, and the UI. */

export const PROTOCOL = "Vein";
export const TOKEN = "VEIN";
export const LST = "stVEIN";
export const NATIVE = "SUPRA";

/** 8 decimals — Move fungible-asset / coin standard on Supra. */
export const DECIMALS = 8;
export const UNIT = 100_000_000n;

export const GRID_SIZE = 25;
export const GRID_DIM = 5;

/** Production / mainnet cadence. Demo UI uses DEMO_ROUND_MS so a round is playable. */
export const MAINNET_ROUND_MS = 60_000;
export const DEMO_ROUND_MS = 20_000;

/** 3,000,000 VEIN. ~4.75 years at 1.2 VEIN/round × 60s. */
export const MAX_SUPPLY = 3_000_000n * UNIT;

export const BASE_EMISSION = 1n * UNIT;
export const MOTHERLODE_CONTRIB = UNIT / 5n; // 0.2 VEIN
export const MIN_EMISSION = UNIT / 4n; // 0.25 VEIN hard floor
export const MAX_EMISSION = (12n * UNIT) / 10n; // 1.2 VEIN hard cap (base+ml)

/** 1-in-625 ≈ 0.16%. Tuned to 25² so a "full grid strike" is the rare event. */
export const MOTHERLODE_ODDS = 625n;
export const SOLO_TILE_COUNT = 5;

export const BPS = 10_000n;
export const REFUND_BPS = 9_300n; // 93% loser recovery
export const TAKE_BPS = 700n; // 7% protocol take
export const MIN_REFUND_BPS = 9_200n;
export const MAX_TAKE_BPS = 800n;

/** Split of protocol take (of native). */
export const BUYBACK_SHARE_BPS = 7_000n; // 70% → market buyback
export const STAKER_SHARE_BPS = 2_000n; // 20% → staker native yield
export const TREASURY_SHARE_BPS = 1_000n; // 10% → security/ops

export const BURY_BPS = 9_000n; // 90% of bought VEIN permanently burned
export const STAKER_BUYBACK_BPS = 1_000n; // 10% of bought VEIN to stVEIN backing
export const MAX_BURY_BPS = 9_500n;

export const REFINE_FEE_BPS = 1_000n; // 10% on unrefined claims
export const AMM_FEE_BPS = 30n; // 0.30% swap fee, stays in pool

/** Liquid-stake mining boost: 1.00× → 1.50× at 10,000 staked VEIN. */
export const BOOST_MAX_EXTRA_BPS = 5_000n;
export const BOOST_REF_STAKE = 10_000n * UNIT;

export const RAY = 1_000_000_000_000_000_000n; // 1e18 accumulator
export const TRAIL_WINDOW = 100;
export const MIN_DEPLOY = UNIT / 10n; // 0.1 native
export const DEMO_FAUCET = 1_000n * UNIT;
export const DEMO_PLAYER = "demo-miner";

export const MODULE_ADDR_PLACEHOLDER = "0xVEIN";
export const TESTNET_RPC = "https://rpc-testnet.supra.com";
export const MAINNET_RPC = "https://rpc-mainnet.supra.com";
export const TESTNET_CHAIN_ID = 6;
export const MAINNET_CHAIN_ID = 8;

export const STARKEY_URL = "https://starkey.app";
export const SUPRA_SDK = "supra-ts-sdk";
export const GITHUB_REPO = "https://github.com/Thabiiey411beta/vein-supra";
