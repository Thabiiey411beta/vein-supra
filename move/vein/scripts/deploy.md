# Deploying Vein on Supra

Independent project — not affiliated with the Supra team.

## Prerequisites

- [Supra CLI](https://docs.supra.com/network/move/getting-started/supra-cli-with-docker)
- A funded account on testnet (`https://rpc-testnet.supra.com`, chain id 6)
- StarKey for signing, or a CLI profile
- dVRF whitelist + deposit (see [dVRF v2 guide](https://docs.supra.com/dvrf/build-supra-l1/v2-guide))
  - Whitelist the published `vein` address
  - `deposit::deposit_fund` ≥ 10 SUPRA on testnet for callbacks

## Build

```bash
cd move/vein
supra move tool compile --named-addresses vein=default
```

## Publish (testnet)

```bash
supra move tool publish \
  --named-addresses vein=default \
  --assume-yes
```

Record the published address and set it as `VEIN_MODULE` in `src/lib/wallet/supra-client.ts`.

## Automation

Register `vein::grid::crank` so rounds settle without a keeper:

```bash
supra move automation register \
  --task-max-gas-amount 200000 \
  --task-gas-price-cap 200 \
  --task-expiry-time-secs <now+31536000> \
  --task-automation-fee-cap 10000 \
  --function-id "<VEIN>::grid::crank"
```

Re-register before expiry. `crank` is permissionless and a no-op while a round is still open.

## dVRF

`crank` calls `supra_vrf::rng_request` with callback `vein::grid::vrf_fulfill`
(the v2 six-argument form). `num_confirmations = 1`, `rng_count = 2`
(winning tile + motherlode roll).

## Mainnet

Same flow against chain id 8 / `https://rpc-mainnet.supra.com`.
Swap the `Move.toml` dVRF dependency to the `supra/mainnet` subdir of
[vrf-interface](https://github.com/Entropy-Foundation/vrf-interface).
Mint caps, max supply, and max emission are immutable after `init_module`.

## Frontend

```bash
# StarKey connects via window.starkey.supra
# RPC reads via supra-ts-sdk (Network.TESTNET)
```

Until the module address is configured the UI runs the audited TypeScript
engine (same math as these modules) so the grid is playable.
