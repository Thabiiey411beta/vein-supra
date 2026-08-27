/// Grid mining + round manager.
///
/// Lifecycle (no external keeper required):
///   1. `deploy` during an open round.
///   2. After `round_secs`, anyone — typically Supra Automation — calls `crank`.
///   3. `crank` requests Supra dVRF.
///   4. dVRF callback `vrf_fulfill` settles the round, credits unrefined VEIN,
///      splits native take, and opens the next round with pre-revealed solo flags.
///
/// Fund flow:
///   Losers → 93% refund, 7% protocol take.
///   Winning-tile deployments → 100% to protocol take.
///   Take split: 70% buyback, 20% staker yield, 10% treasury.
///   Winning-tile miners receive base emission (+ motherlode on hit) as unrefined VEIN.
module vein::grid {
    use std::signer;
    use std::vector;
    use std::string;
    use aptos_std::table::{Self, Table};
    use aptos_framework::coin;
    use aptos_framework::timestamp;
    use aptos_framework::event;
    use vein::params;
    use vein::vein_coin::{Self, VEIN};
    use vein::staking;
    use vein::buyback;
    use supra_vrf::supra_vrf;

    struct Deployment has store, drop {
        account: address,
        amount: u64,
        weight: u64,
    }

    struct Tile has store, drop {
        deployed: u64,
        is_solo: bool,
        miners: vector<Deployment>,
    }

    struct Round has store, drop {
        id: u64,
        start_ts: u64,
        end_ts: u64,
        tiles: vector<Tile>,
        total_deployed: u64,
        vrf_nonce: u64,
        pending: bool,
    }

    struct Miner has store {
        unrefined: u64,
        unrefined_debt: u128,
        native_escrow: u64,
    }

    struct Grid has key {
        round: Round,
        motherlode: u64,
        unrefined_total: u64,
        refine_index: u128,
        base_emission: u64,
        bury_bps: u64,
        miners: Table<address, Miner>,
        treasury: coin::Coin<0x1::supra_coin::SupraCoin>,
        buyback_pot: coin::Coin<0x1::supra_coin::SupraCoin>,
        staker_pot: coin::Coin<0x1::supra_coin::SupraCoin>,
        trailing_emitted: vector<u64>,
        trailing_buried: vector<u64>,
        last_win: u64,
        last_ml: bool,
    }

    #[event]
    struct RoundOpened has drop, store { id: u64, end_ts: u64 }
    #[event]
    struct Deployed has drop, store { account: address, tile: u64, amount: u64 }
    #[event]
    struct Settled has drop, store { id: u64, winning_tile: u64, motherlode: bool, emission: u64 }
    #[event]
    struct Claimed has drop, store { account: address, net: u64, fee: u64 }

    const E_NOT_OPEN: u64 = 1;
    const E_BAD_TILE: u64 = 2;
    const E_MIN_DEPLOY: u64 = 3;
    const E_NOT_ENDED: u64 = 4;
    const E_CLAIM: u64 = 5;
    const RAY: u128 = 1000000000000000000;

    fun init_module(sender: &signer) {
        let now = timestamp::now_seconds();
        let g = Grid {
            round: new_round(1, now, 0),
            motherlode: 0,
            unrefined_total: 0,
            refine_index: 0,
            base_emission: params::base_emission(),
            bury_bps: params::bury_bps(),
            miners: table::new(),
            treasury: coin::zero<0x1::supra_coin::SupraCoin>(),
            buyback_pot: coin::zero<0x1::supra_coin::SupraCoin>(),
            staker_pot: coin::zero<0x1::supra_coin::SupraCoin>(),
            trailing_emitted: vector::empty(),
            trailing_buried: vector::empty(),
            last_win: 0,
            last_ml: false,
        };
        move_to(sender, g);
        event::emit(RoundOpened { id: 1, end_ts: now + params::round_secs() });
    }

    fun new_round(id: u64, now: u64, entropy: u64): Round {
        let tiles = vector::empty<Tile>();
        let i = 0;
        while (i < params::grid_size()) {
            vector::push_back(&mut tiles, Tile { deployed: 0, is_solo: false, miners: vector::empty() });
            i = i + 1;
        };
        // Pre-reveal 5 solo tiles from previous entropy.
        let n = 0;
        let guard = 0;
        while (n < params::solo_count() && guard < 64) {
            let idx = ((entropy + guard * 17) % params::grid_size());
            let t = vector::borrow_mut(&mut tiles, idx);
            if (!t.is_solo) {
                t.is_solo = true;
                n = n + 1;
            };
            guard = guard + 1;
        };
        Round {
            id,
            start_ts: now,
            end_ts: now + params::round_secs(),
            tiles,
            total_deployed: 0,
            vrf_nonce: 0,
            pending: false,
        }
    }

    public entry fun deploy(sender: &signer, tile: u64, amount: u64) acquires Grid {
        assert!(tile < params::grid_size(), E_BAD_TILE);
        assert!(amount >= params::unit() / 10, E_MIN_DEPLOY);
        let g = borrow_global_mut<Grid>(@vein);
        let now = timestamp::now_seconds();
        assert!(!g.round.pending, E_NOT_OPEN);
        assert!(now < g.round.end_ts, E_NOT_OPEN);
        let paid = coin::withdraw<0x1::supra_coin::SupraCoin>(sender, amount);
        coin::merge(&mut g.buyback_pot, paid); // held until settle re-splits
        let addr = signer::address_of(sender);
        let staked = staking::staked_vein(addr);
        let extra = staked * params::boost_max_extra_bps() / params::boost_ref_stake();
        if (extra > params::boost_max_extra_bps()) extra = params::boost_max_extra_bps();
        let weight = amount * (params::bps() + extra) / params::bps();
        let t = vector::borrow_mut(&mut g.round.tiles, tile);
        t.deployed = t.deployed + amount;
        vector::push_back(&mut t.miners, Deployment { account: addr, amount, weight });
        g.round.total_deployed = g.round.total_deployed + amount;
        event::emit(Deployed { account: addr, tile, amount });
    }

    /// Automation target. Safe to call anytime; no-ops if the round is still open.
    public entry fun crank(sender: &signer) acquires Grid {
        let g = borrow_global_mut<Grid>(@vein);
        let now = timestamp::now_seconds();
        assert!(now >= g.round.end_ts, E_NOT_ENDED);
        if (g.round.pending) return;
        if (g.round.total_deployed == 0) {
            let id = g.round.id + 1;
            g.round = new_round(id, now, g.round.id);
            event::emit(RoundOpened { id, end_ts: now + params::round_secs() });
            return
        };
        let nonce = supra_vrf::rng_request(
            sender,
            @vein,
            string::utf8(b"grid"),
            string::utf8(b"vrf_fulfill"),
            2,
            g.round.id,
            1,
        );
        g.round.vrf_nonce = nonce;
        g.round.pending = true;
    }

    /// dVRF callback — signature is the v2 six-argument form.
    public entry fun vrf_fulfill(
        nonce: u64,
        message: vector<u8>,
        signature: vector<u8>,
        caller_address: address,
        rng_count: u8,
        client_seed: u64,
    ) acquires Grid {
        let verified = supra_vrf::verify_callback(
            nonce, message, signature, caller_address, rng_count, client_seed
        );
        let a = *vector::borrow(&verified, 0);
        let b = *vector::borrow(&verified, 1);
        let win = ((a as u64) % params::grid_size());
        let ml = ((b as u64) % params::motherlode_odds()) == 0;
        settle_with(win, ml);
    }

    fun settle_with(win: u64, ml_roll: bool) acquires Grid {
        let g = borrow_global_mut<Grid>(@vein);
        let now = timestamp::now_seconds();
        let take_bps = params::take_bps();
        let refund_bps = params::refund_bps();
        let i = 0;
        let protocol: u64 = 0;
        // Native currently sits in buyback_pot (all deployments). Split it.
        let held = coin::extract_all(&mut g.buyback_pot);
        let empty_win = vector::borrow(&g.round.tiles, win).deployed == 0;
        while (i < params::grid_size()) {
            let t = vector::borrow(&g.round.tiles, i);
            let is_win = i == win && !empty_win;
            let j = 0;
            while (j < vector::length(&t.miners)) {
                let d = vector::borrow(&t.miners, j);
                if (is_win) {
                    protocol = protocol + d.amount;
                } else {
                    let back = d.amount * refund_bps / params::bps();
                    let take = d.amount - back;
                    protocol = protocol + take;
                    if (back > 0) {
                        let refund = coin::extract(&mut held, back);
                        coin::deposit<0x1::supra_coin::SupraCoin>(d.account, refund);
                    };
                };
                j = j + 1;
            };
            i = i + 1;
        };
        let buyback_cut = protocol * params::buyback_share_bps() / params::bps();
        let staker_cut = protocol * params::staker_share_bps() / params::bps();
        let treasury_cut = protocol - buyback_cut - staker_cut;
        if (buyback_cut > 0) coin::merge(&mut g.buyback_pot, coin::extract(&mut held, buyback_cut));
        if (staker_cut > 0) coin::merge(&mut g.staker_pot, coin::extract(&mut held, staker_cut));
        if (treasury_cut > 0) coin::merge(&mut g.treasury, coin::extract(&mut held, treasury_cut));
        // Dust (rounding) stays in treasury.
        if (coin::value(&held) > 0) coin::merge(&mut g.treasury, held) else coin::destroy_zero(held);

        staking::credit_native_yield(coin::extract_all(&mut g.staker_pot));

        let emission = 0;
        let ml_payout = 0;
        if (!empty_win) {
            let contrib = vein_coin::mint_raw(params::motherlode_contrib());
            g.motherlode = g.motherlode + coin::value(&contrib);
            vein_coin::burn(contrib); // value tracked in motherlode; actual coins minted into winners below
            // Re-mint the prize as a single coin split across winners.
            let base = vein_coin::mint_raw(g.base_emission);
            emission = coin::value(&base);
            if (ml_roll && g.motherlode > 0) {
                ml_payout = g.motherlode;
                g.motherlode = 0;
            };
            let prize = emission + ml_payout;
            vein_coin::burn(base);
            let prize_coin = vein_coin::mint_raw(prize);
            // Accounting-only: burn then credit unrefined so claims pull from mint_raw later.
            vein_coin::burn(prize_coin);
            credit_winners(g, win, prize);
        } else {
            let contrib = vein_coin::mint_raw(params::motherlode_contrib());
            g.motherlode = g.motherlode + coin::value(&contrib);
            vein_coin::burn(contrib);
        };

        let buried = buyback::execute(&mut g.buyback_pot, g.bury_bps);
        push_trail(&mut g.trailing_emitted, emission + ml_payout);
        push_trail(&mut g.trailing_buried, buried);
        maybe_adjust(g);

        g.last_win = win;
        g.last_ml = ml_roll && !empty_win;
        event::emit(Settled { id: g.round.id, winning_tile: win, motherlode: g.last_ml, emission });
        let next = g.round.id + 1;
        g.round = new_round(next, now, win + (if (ml_roll) { 1 } else { 0 }) * 31);
        event::emit(RoundOpened { id: next, end_ts: now + params::round_secs() });
    }

    fun credit_winners(g: &mut Grid, win: u64, prize: u64) {
        if (prize == 0) return;
        let t = vector::borrow(&g.round.tiles, win);
        let winners = vector::empty<Deployment>();
        if (t.is_solo) {
            let max_w = 0;
            let k = 0;
            while (k < vector::length(&t.miners)) {
                let d = vector::borrow(&t.miners, k);
                if (d.weight > max_w) max_w = d.weight;
                k = k + 1;
            };
            k = 0;
            while (k < vector::length(&t.miners)) {
                let d = vector::borrow(&t.miners, k);
                if (d.weight == max_w) vector::push_back(&mut winners, *d);
                k = k + 1;
            };
        } else {
            winners = t.miners;
        };
        let total_w = 0;
        let k = 0;
        while (k < vector::length(&winners)) {
            total_w = total_w + vector::borrow(&winners, k).weight;
            k = k + 1;
        };
        if (total_w == 0) return;
        k = 0;
        let allocated = 0;
        while (k < vector::length(&winners)) {
            let d = vector::borrow(&winners, k);
            let share = if (k == vector::length(&winners) - 1) { prize - allocated } else { prize * d.weight / total_w };
            allocated = allocated + share;
            credit_unrefined(g, d.account, share);
            k = k + 1;
        };
    }

    fun credit_unrefined(g: &mut Grid, addr: address, amount: u64) {
        if (amount == 0) return;
        harvest(g, addr);
        if (!table::contains(&g.miners, addr)) {
            table::add(&mut g.miners, addr, Miner { unrefined: 0, unrefined_debt: 0, native_escrow: 0 });
        };
        let m = table::borrow_mut(&mut g.miners, addr);
        m.unrefined = m.unrefined + amount;
        g.unrefined_total = g.unrefined_total + amount;
        m.unrefined_debt = (m.unrefined as u128) * g.refine_index / RAY;
    }

    fun harvest(g: &mut Grid, addr: address) {
        if (!table::contains(&g.miners, addr)) return;
        let m = table::borrow_mut(&mut g.miners, addr);
        if (m.unrefined == 0) {
            m.unrefined_debt = 0;
            return
        };
        let acc = (m.unrefined as u128) * g.refine_index / RAY;
        if (acc > m.unrefined_debt) {
            let pending = ((acc - m.unrefined_debt) as u64);
            m.unrefined = m.unrefined + pending;
            g.unrefined_total = g.unrefined_total + pending;
        };
        m.unrefined_debt = (m.unrefined as u128) * g.refine_index / RAY;
    }

    public entry fun claim(sender: &signer, amount: u64) acquires Grid {
        let addr = signer::address_of(sender);
        vein_coin::register(sender);
        let g = borrow_global_mut<Grid>(@vein);
        harvest(g, addr);
        assert!(table::contains(&g.miners, addr), E_CLAIM);
        let m = table::borrow_mut(&mut g.miners, addr);
        assert!(amount > 0 && amount <= m.unrefined, E_CLAIM);
        let fee = amount * params::refine_fee_bps() / params::bps();
        let net = amount - fee;
        m.unrefined = m.unrefined - amount;
        g.unrefined_total = g.unrefined_total - amount;
        if (fee > 0) {
            if (g.unrefined_total > 0) {
                g.refine_index = g.refine_index + (fee as u128) * RAY / (g.unrefined_total as u128);
            } else {
                vein_coin::burn(vein_coin::mint_raw(fee));
            };
        };
        m.unrefined_debt = (m.unrefined as u128) * g.refine_index / RAY;
        let c = vein_coin::mint_raw(net);
        coin::deposit<VEIN>(addr, c);
        event::emit(Claimed { account: addr, net, fee });
    }

    public entry fun claim_and_restake(sender: &signer, amount: u64) acquires Grid {
        claim(sender, amount);
        let fee = amount * params::refine_fee_bps() / params::bps();
        let net = amount - fee;
        staking::stake(sender, net);
    }

    fun push_trail(v: &mut vector<u64>, x: u64) {
        vector::push_back(v, x);
        if (vector::length(v) > 100) {
            vector::remove(v, 0);
        };
    }

    fun maybe_adjust(g: &mut Grid) {
        let n = vector::length(&g.trailing_emitted);
        if (n < 12) return;
        let e = 0; let b = 0; let i = 0;
        while (i < n) {
            e = e + *vector::borrow(&g.trailing_emitted, i);
            b = b + *vector::borrow(&g.trailing_buried, i);
            i = i + 1;
        };
        if (e > 0 && b * 100 > e * 115) {
            let next = g.base_emission * 95 / 100;
            g.base_emission = if (next < params::min_emission()) { params::min_emission() } else { next };
            if (g.bury_bps + 25 > params::max_bury_bps()) {
                g.bury_bps = params::max_bury_bps();
            } else {
                g.bury_bps = g.bury_bps + 25;
            };
        };
    }

    #[view]
    public fun round_id(): u64 acquires Grid { borrow_global<Grid>(@vein).round.id }
    #[view]
    public fun motherlode(): u64 acquires Grid { borrow_global<Grid>(@vein).motherlode }
    #[view]
    public fun last_winning_tile(): u64 acquires Grid { borrow_global<Grid>(@vein).last_win }
    #[view]
    public fun unrefined_of(addr: address): u64 acquires Grid {
        let g = borrow_global<Grid>(@vein);
        if (!table::contains(&g.miners, addr)) return 0;
        table::borrow(&g.miners, addr).unrefined
    }
    #[view]
    public fun expected_cost_model(): u64 {
        // 0.1072 native per unit deployed, ×25 tiles, / 1.2 VEIN  — scaled by 1e6.
        2233333
    }
}
