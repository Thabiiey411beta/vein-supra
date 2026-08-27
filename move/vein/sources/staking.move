/// Liquid staking (stVEIN) + native yield from protocol take.
module vein::staking {
    use std::signer;
    use aptos_framework::coin::{Self, Coin};
    use aptos_std::table::{Self, Table};
    use vein::vein_coin::{Self, VEIN};

    friend vein::grid;

    struct Position has store {
        st: u64,
        debt: u128,
        yield_stored: u64,
    }

    struct Pool has key {
        backing: Coin<VEIN>,
        st_supply: u64,
        yield_index: u128,
        positions: Table<address, Position>,
        native_pot: Coin<0x1::supra_coin::SupraCoin>,
    }

    const RAY: u128 = 1000000000000000000;
    const E_AMOUNT: u64 = 1;

    fun init_module(sender: &signer) {
        move_to(sender, Pool {
            backing: coin::zero<VEIN>(),
            st_supply: 0,
            yield_index: 0,
            positions: table::new(),
            native_pot: coin::zero<0x1::supra_coin::SupraCoin>(),
        });
    }

    public entry fun stake(sender: &signer, amount: u64) acquires Pool {
        assert!(amount > 0, E_AMOUNT);
        let addr = signer::address_of(sender);
        let p = borrow_global_mut<Pool>(@vein);
        harvest(p, addr);
        let paid = coin::withdraw<VEIN>(sender, amount);
        let minted;
        if (p.st_supply == 0 || coin::value(&p.backing) == 0) {
            minted = amount;
        } else {
            minted = (amount as u128) * (p.st_supply as u128) / (coin::value(&p.backing) as u128);
            minted = minted as u64;
            assert!(minted > 0, E_AMOUNT);
        };
        coin::merge(&mut p.backing, paid);
        p.st_supply = p.st_supply + minted;
        if (!table::contains(&p.positions, addr)) {
            table::add(&mut p.positions, addr, Position { st: 0, debt: 0, yield_stored: 0 });
        };
        let pos = table::borrow_mut(&mut p.positions, addr);
        pos.st = pos.st + minted;
        pos.debt = (pos.st as u128) * p.yield_index / RAY;
    }

    public entry fun unstake(sender: &signer, st_amount: u64) acquires Pool {
        let addr = signer::address_of(sender);
        let p = borrow_global_mut<Pool>(@vein);
        harvest(p, addr);
        let pos = table::borrow_mut(&mut p.positions, addr);
        assert!(st_amount > 0 && st_amount <= pos.st, E_AMOUNT);
        let out = (st_amount as u128) * (coin::value(&p.backing) as u128) / (p.st_supply as u128);
        let out_u = out as u64;
        pos.st = pos.st - st_amount;
        p.st_supply = p.st_supply - st_amount;
        let c = coin::extract(&mut p.backing, out_u);
        vein_coin::register(sender);
        coin::deposit<VEIN>(addr, c);
        pos.debt = if (pos.st == 0) { 0 } else { (pos.st as u128) * p.yield_index / RAY };
    }

    public entry fun claim_yield(sender: &signer) acquires Pool {
        let addr = signer::address_of(sender);
        let p = borrow_global_mut<Pool>(@vein);
        harvest(p, addr);
        let pos = table::borrow_mut(&mut p.positions, addr);
        let y = pos.yield_stored;
        pos.yield_stored = 0;
        if (y > 0) {
            let c = coin::extract(&mut p.native_pot, y);
            coin::deposit<0x1::supra_coin::SupraCoin>(addr, c);
        };
    }

    public(friend) fun credit_native_yield(c: Coin<0x1::supra_coin::SupraCoin>) acquires Pool {
        let p = borrow_global_mut<Pool>(@vein);
        let v = coin::value(&c);
        if (v == 0) {
            coin::destroy_zero(c);
            return
        };
        if (p.st_supply == 0) {
            // No stakers — leave coins in pool as unclaimed treasury-adjacent.
            coin::merge(&mut p.native_pot, c);
            return
        };
        p.yield_index = p.yield_index + (v as u128) * RAY / (p.st_supply as u128);
        coin::merge(&mut p.native_pot, c);
    }

    public(friend) fun credit_backing(c: Coin<VEIN>) acquires Pool {
        let p = borrow_global_mut<Pool>(@vein);
        if (p.st_supply == 0) {
            vein_coin::burn(c);
            return
        };
        coin::merge(&mut p.backing, c);
    }

    fun harvest(p: &mut Pool, addr: address) {
        if (!table::contains(&p.positions, addr)) return;
        let pos = table::borrow_mut(&mut p.positions, addr);
        if (pos.st == 0) {
            pos.debt = 0;
            return
        };
        let acc = (pos.st as u128) * p.yield_index / RAY;
        if (acc > pos.debt) {
            pos.yield_stored = pos.yield_stored + ((acc - pos.debt) as u64);
        };
        pos.debt = (pos.st as u128) * p.yield_index / RAY;
    }

    #[view]
    public fun staked_vein(addr: address): u64 acquires Pool {
        let p = borrow_global<Pool>(@vein);
        if (!table::contains(&p.positions, addr) || p.st_supply == 0) return 0;
        let st = table::borrow(&p.positions, addr).st;
        ((st as u128) * (coin::value(&p.backing) as u128) / (p.st_supply as u128) as u64)
    }

    #[view]
    public fun st_supply(): u64 acquires Pool { borrow_global<Pool>(@vein).st_supply }
}
