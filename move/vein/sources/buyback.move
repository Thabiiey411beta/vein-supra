/// Buyback + bury executor. Constant-product AMM (VEIN / native).
/// Automation calls `crank` after settlement, or grid calls `execute` inline.
/// 90% of purchased VEIN is burned; 10% boosts stVEIN backing.
module vein::buyback {
    use std::signer;
    use aptos_framework::coin::{Self, Coin};
    use vein::params;
    use vein::vein_coin::{Self, VEIN};
    use vein::staking;

    friend vein::grid;

    struct Pool has key {
        vein: Coin<VEIN>,
        native: Coin<0x1::supra_coin::SupraCoin>,
    }

    const E_BOTH: u64 = 1;
    const FEE_BPS: u64 = 30;

    fun init_module(sender: &signer) {
        move_to(sender, Pool {
            vein: coin::zero<VEIN>(),
            native: coin::zero<0x1::supra_coin::SupraCoin>(),
        });
    }

    public entry fun seed(sender: &signer, vein_amt: u64, native_amt: u64) acquires Pool {
        assert!(vein_amt > 0 && native_amt > 0, E_BOTH);
        let p = borrow_global_mut<Pool>(@vein);
        coin::merge(&mut p.vein, coin::withdraw<VEIN>(sender, vein_amt));
        coin::merge(&mut p.native, coin::withdraw<0x1::supra_coin::SupraCoin>(sender, native_amt));
    }

    public entry fun sell_vein(sender: &signer, vein_amt: u64) acquires Pool {
        let p = borrow_global_mut<Pool>(@vein);
        let in_c = coin::withdraw<VEIN>(sender, vein_amt);
        let out = swap_vein_for_native(p, in_c);
        coin::deposit<0x1::supra_coin::SupraCoin>(signer::address_of(sender), out);
    }

    public(friend) fun execute(
        native_in: &mut Coin<0x1::supra_coin::SupraCoin>,
        bury_bps: u64,
    ): u64 acquires Pool {
        let spend = coin::value(native_in);
        if (spend == 0) return 0;
        let p = borrow_global_mut<Pool>(@vein);
        if (coin::value(&p.vein) <= 1 || coin::value(&p.native) == 0) return 0;
        let paid = coin::extract(native_in, spend);
        let bought = swap_native_for_vein(p, paid);
        let qty = coin::value(&bought);
        if (qty == 0) {
            vein_coin::burn(bought);
            return 0
        };
        let bury = qty * bury_bps / params::bps();
        let rest = qty - bury;
        let bury_c = coin::extract(&mut bought, bury);
        vein_coin::burn(bury_c);
        staking::credit_backing(bought);
        bury
    }

    fun swap_native_for_vein(
        p: &mut Pool,
        native_in: Coin<0x1::supra_coin::SupraCoin>,
    ): Coin<VEIN> {
        let amt = coin::value(&native_in);
        let v = coin::value(&p.vein);
        let n = coin::value(&p.native);
        if (amt == 0 || v <= 1 || n == 0) {
            coin::merge(&mut p.native, native_in);
            return coin::zero<VEIN>()
        };
        let effective = amt * (params::bps() - FEE_BPS) / params::bps();
        let k = (v as u128) * (n as u128);
        let new_n = (n as u128) + (effective as u128);
        let new_v = k / new_n;
        let out = (v as u128) - new_v;
        let out_u = if (out >= (v as u128)) { v - 1 } else { (out as u64) };
        coin::merge(&mut p.native, native_in);
        coin::extract(&mut p.vein, out_u)
    }

    fun swap_vein_for_native(
        p: &mut Pool,
        vein_in: Coin<VEIN>,
    ): Coin<0x1::supra_coin::SupraCoin> {
        let amt = coin::value(&vein_in);
        let v = coin::value(&p.vein);
        let n = coin::value(&p.native);
        let effective = amt * (params::bps() - FEE_BPS) / params::bps();
        let k = (v as u128) * (n as u128);
        let new_v = (v as u128) + (effective as u128);
        let new_n = k / new_v;
        let out = (n as u128) - new_n;
        let out_u = if (out >= (n as u128)) { n - 1 } else { (out as u64) };
        coin::merge(&mut p.vein, vein_in);
        coin::extract(&mut p.native, out_u)
    }

    #[view]
    public fun reserves(): (u64, u64) acquires Pool {
        let p = borrow_global<Pool>(@vein);
        (coin::value(&p.vein), coin::value(&p.native))
    }
}
