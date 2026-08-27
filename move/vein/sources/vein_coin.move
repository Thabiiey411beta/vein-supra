/// VEIN coin. Mint capability is held exclusively by this module and exposed
/// only to friend mining / buyback / staking modules. There is no admin mint
/// and no way to rotate the capability after `init_module`.
module vein::vein_coin {
    use std::signer;
    use std::string;
    use aptos_framework::coin::{Self, BurnCapability, Coin, FreezeCapability, MintCapability};
    use vein::params;

    friend vein::grid;
    friend vein::buyback;
    friend vein::staking;

    struct VEIN {}

    struct Caps has key {
        mint: MintCapability<VEIN>,
        burn: BurnCapability<VEIN>,
        freeze: FreezeCapability<VEIN>,
    }

    struct Supply has key {
        minted: u64,
        buried: u64,
    }

    fun init_module(sender: &signer) {
        let (burn, freeze, mint) = coin::initialize<VEIN>(
            sender,
            string::utf8(b"Vein"),
            string::utf8(b"VEIN"),
            8,
            true,
        );
        move_to(sender, Caps { mint, burn, freeze });
        move_to(sender, Supply { minted: 0, buried: 0 });
    }

    public(friend) fun mint_raw(amount: u64): Coin<VEIN> acquires Caps, Supply {
        if (amount == 0) return coin::zero<VEIN>();
        let supply = borrow_global_mut<Supply>(@vein);
        let room = params::max_supply() - supply.minted;
        let amt = if (amount > room) { room } else { amount };
        if (amt == 0) return coin::zero<VEIN>();
        supply.minted = supply.minted + amt;
        let caps = borrow_global<Caps>(@vein);
        coin::mint<VEIN>(amt, &caps.mint)
    }

    public(friend) fun burn(c: Coin<VEIN>) acquires Caps, Supply {
        let v = coin::value(&c);
        if (v == 0) {
            coin::destroy_zero(c);
            return
        };
        let caps = borrow_global<Caps>(@vein);
        coin::burn(c, &caps.burn);
        let supply = borrow_global_mut<Supply>(@vein);
        supply.buried = supply.buried + v;
    }

    public fun register(sender: &signer) {
        if (!coin::is_account_registered<VEIN>(signer::address_of(sender))) {
            coin::register<VEIN>(sender);
        }
    }

    #[view]
    public fun minted(): u64 acquires Supply { borrow_global<Supply>(@vein).minted }

    #[view]
    public fun buried(): u64 acquires Supply { borrow_global<Supply>(@vein).buried }
}
