# Vein

Independent fair-launch grid mining on **Supra L1**.

**Not affiliated with any existing mining protocols, token brands, or the Supra team.**

Every VEIN in existence is minted by the grid. 0% team, 0% investors, 0% premine, 0% airdrop.

This repository contains:

| Path | What |
| --- | --- |
| `move/vein/` | MoveVM package (token, grid, motherlode, staking, buyback) |
| `src/lib/vein/` | TypeScript engine — same math, unit-tested, drives the live UI |
| `src/` | React UI (StarKey + `supra-ts-sdk`) |
| `evm/Vein.sol` | Secondary Solidity sketch for a future SupraEVM port |
| `move/vein/scripts/deploy.md` | Testnet / mainnet publish + automation + dVRF |

Live UI talks to Supra testnet through [`supra-ts-sdk`](https://github.com/Entropy-Foundation/supra-ts-sdk) `v1.0.0` and `window.starkey.supra`. Until the Move package is published the grid runs the TS engine so mining is playable immediately.

## Architecture

```
┌─────────────┐     deploy native      ┌─────────────┐
│  Miner UI   │ ─────────────────────► │  grid.move  │
│ StarKey +   │                        │  5×5 tiles  │
│ supra-ts-sdk│ ◄── events / views ─── │  60s rounds │
└─────────────┘                        └──────┬──────┘
                                              │ crank (Automation)
                                              ▼
                                       ┌─────────────┐
                                       │  Supra dVRF │  rng[0] % 25
                                       └──────┬──────┘  rng[1] % 625
                                              ▼
                    losers 93% refund · winners VEIN · 7% take
                                              │
                    ┌─────────────┬───────────┴───────────┐
                    ▼             ▼                       ▼
               buyback 70%   stakers 20%            treasury 10%
                    │             │
                    ▼             ▼
              AMM buy VEIN   native yield
              90% bury / 10% stVEIN backing
```

### Modules

- `vein::params` — immutable caps and bounded knobs
- `vein::vein_coin` — VEIN. Mint cap held here; friends-only mint; no admin
- `vein::grid` — deployments, dVRF settlement, motherlode, refining
- `vein::staking` — stVEIN liquid stake + native yield
- `vein::buyback` — constant-product AMM, bury executor

## Parameters

| Knob | Value | Mutable? |
| --- | --- | --- |
| Max supply | 3,000,000 VEIN | No |
| Decimals | 8 | No |
| Round length | 60s mainnet / 20s demo | Demo only |
| Base emission | 1 VEIN / round | Down-only, floor 0.25 |
| Motherlode contrib | 0.2 VEIN / round | No |
| Motherlode odds | 1 / 625 | No |
| Loser refund | 93% | No (hard min 92%) |
| Protocol take | 7% | No (hard max 8%) |
| Take split | 70 / 20 / 10 buyback / stakers / treasury | No |
| Bury ratio | 90% of bought VEIN | Up-only, cap 95% |
| Refine fee | 10% of unrefined claims | No |
| Solo tiles | 5 of 25, pre-revealed | Entropy |
| Mining boost | 1.00×–1.50× from stVEIN | No |

3,000,000 VEIN at 1.2 VEIN/round × 60s is ~4.75 years of emissions. Dynamic controller cuts base emission when trailing buybacks exceed emissions, so net issuance can trend to zero under healthy volume.

## Mechanics

**Grid.** Deploy native on tiles. Five Solo tiles pay the largest miner; Split tiles share by boosted weight. Winning tile from dVRF. Empty winning tile: everyone is a loser (93% refund), no miner emission, motherlode still accrues.

**Motherlode.** 0.2 VEIN per active round. 1-in-625 the pool pays winning-tile miners and resets.

**Refining.** Mined VEIN sits unrefined. Claiming takes 10%; the fee accrues to whoever still hasn't claimed. Partial claims and one-click claim+restake are supported.

**stVEIN.** Liquid staking. 10% of bought VEIN raises the exchange rate. 20% of protocol native take is yield. Staked VEIN boosts mining weight.

**Buyback.** Pending native is sold on a permissionless VEIN/SUPRA pool (0.30% fee). 90% of purchased VEIN is burned (buried). No pool → native waits.

**Cost visibility.** Stats surface trailing native consumed per VEIN minted, plus a closed-form uniform-grid model.

## Security assumptions

- dVRF callback is the only settlement path; `verify_callback` must succeed.
- Mint capability never leaves `vein_coin`. Max supply is a hard cap.
- `crank` is permissionless. Double-settle is blocked by `pending`.
- No upgrade keys for caps, take, or refund. Emission may only fall.
- Treasury is an ops/security sink, not a mint.
- TS engine tests cover refunds, solo/split, motherlode, refining index, stake exchange rate, buyback bury, supply cap, native conservation, boost.

Run tests:

```bash
node --experimental-strip-types --test src/lib/vein/engine.test.ts
```

## Gas / Supra notes

- Prefer MoveVM over EVM here: native dVRF + Automation, no keeper network.
- Request 2 random words per settle (`rng_count = 2`) to avoid a second callback.
- `num_confirmations = 1` is enough on Moonshot for demo; raise on mainnet if you want deeper finality.
- Keep tile miner lists bounded (one deployment per miner per tile aggregates in the TS engine; Move currently appends — collapse before mainnet if you expect heavy grids).
- Automation `crank` should be cheap: it either no-ops, opens an empty next round, or emits a VRF request.
- Callback gas is paid from the dVRF deposit module, not from miners.

## Disclaimer

Vein is an independent prototype. It is **not** affiliated with, endorsed by, or derived from any existing mining protocol, and it is **not** a Supra team project. Nothing here is an offer of securities or financial advice. Smart-contract risk is real; treat testnet as testnet.

## License

MIT
