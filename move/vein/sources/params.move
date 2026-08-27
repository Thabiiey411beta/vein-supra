/// Immutable parameter table for Vein.
/// Hard caps cannot be raised. Mutable knobs (base emission, bury bps) are
/// bounded by the constants in this module and adjusted only by on-chain
/// controller math — never by an admin key.
module vein::params {
    const GRID_SIZE: u64 = 25;
    const SOLO_COUNT: u64 = 5;
    const DECIMALS: u8 = 8;
    const UNIT: u64 = 100_000_000;
    const MAX_SUPPLY: u64 = 3_000_000 * 100_000_000;
    const BASE_EMISSION: u64 = 100_000_000;
    const MOTHERLODE_CONTRIB: u64 = 20_000_000;
    const MIN_EMISSION: u64 = 25_000_000;
    const MOTHERLODE_ODDS: u64 = 625;
    const BPS: u64 = 10_000;
    const REFUND_BPS: u64 = 9_300;
    const TAKE_BPS: u64 = 700;
    const MIN_REFUND_BPS: u64 = 9_200;
    const MAX_TAKE_BPS: u64 = 800;
    const BUYBACK_SHARE_BPS: u64 = 7_000;
    const STAKER_SHARE_BPS: u64 = 2_000;
    const TREASURY_SHARE_BPS: u64 = 1_000;
    const BURY_BPS: u64 = 9_000;
    const STAKER_BUYBACK_BPS: u64 = 1_000;
    const MAX_BURY_BPS: u64 = 9_500;
    const REFINE_FEE_BPS: u64 = 1_000;
    const ROUND_SECS: u64 = 60;
    const BOOST_MAX_EXTRA_BPS: u64 = 5_000;
    const BOOST_REF_STAKE: u64 = 10_000 * 100_000_000;

    public fun grid_size(): u64 { GRID_SIZE }
    public fun solo_count(): u64 { SOLO_COUNT }
    public fun decimals(): u8 { DECIMALS }
    public fun unit(): u64 { UNIT }
    public fun max_supply(): u64 { MAX_SUPPLY }
    public fun base_emission(): u64 { BASE_EMISSION }
    public fun motherlode_contrib(): u64 { MOTHERLODE_CONTRIB }
    public fun min_emission(): u64 { MIN_EMISSION }
    public fun motherlode_odds(): u64 { MOTHERLODE_ODDS }
    public fun bps(): u64 { BPS }
    public fun refund_bps(): u64 { REFUND_BPS }
    public fun take_bps(): u64 { TAKE_BPS }
    public fun min_refund_bps(): u64 { MIN_REFUND_BPS }
    public fun max_take_bps(): u64 { MAX_TAKE_BPS }
    public fun buyback_share_bps(): u64 { BUYBACK_SHARE_BPS }
    public fun staker_share_bps(): u64 { STAKER_SHARE_BPS }
    public fun treasury_share_bps(): u64 { TREASURY_SHARE_BPS }
    public fun bury_bps(): u64 { BURY_BPS }
    public fun staker_buyback_bps(): u64 { STAKER_BUYBACK_BPS }
    public fun max_bury_bps(): u64 { MAX_BURY_BPS }
    public fun refine_fee_bps(): u64 { REFINE_FEE_BPS }
    public fun round_secs(): u64 { ROUND_SECS }
    public fun boost_max_extra_bps(): u64 { BOOST_MAX_EXTRA_BPS }
    public fun boost_ref_stake(): u64 { BOOST_REF_STAKE }
}
