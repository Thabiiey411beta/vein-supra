// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Vein (EVM secondary)
/// @notice Solidity mirror of the Move protocol for a future SupraEVM deploy.
///         Prefer the Move package on MoveVM (native dVRF + automation).
///         No premine. Mint restricted to the grid. Max supply 3_000_000e8.
contract VeinToken {
    string public constant name = "Vein";
    string public constant symbol = "VEIN";
    uint8 public constant decimals = 8;
    uint256 public constant MAX_SUPPLY = 3_000_000 * 1e8;

    uint256 public totalSupply;
    uint256 public buried;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    address public immutable grid;

    error Cap();
    error Auth();

    constructor(address grid_) {
        grid = grid_;
    }

    function mint(address to, uint256 amt) external {
        if (msg.sender != grid) revert Auth();
        if (totalSupply + amt > MAX_SUPPLY) amt = MAX_SUPPLY - totalSupply;
        if (amt == 0) return;
        totalSupply += amt;
        balanceOf[to] += amt;
    }

    function burn(uint256 amt) external {
        balanceOf[msg.sender] -= amt;
        totalSupply -= amt;
        buried += amt;
    }

    function transfer(address to, uint256 amt) external returns (bool) {
        balanceOf[msg.sender] -= amt;
        balanceOf[to] += amt;
        return true;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) allowance[f][msg.sender] = al - a;
        balanceOf[f] -= a;
        balanceOf[t] += a;
        return true;
    }
}

interface IVrf {
    function request(uint8 count, uint64 seed) external returns (uint64 nonce);
}

contract VeinGrid {
    uint256 public constant GRID = 25;
    uint256 public constant REFUND_BPS = 9_300;
    uint256 public constant TAKE_BPS = 700;
    uint256 public constant BPS = 10_000;
    uint256 public constant BASE = 1e8;
    uint256 public constant ML = 2e7;
    uint256 public constant ODDS = 625;
    uint256 public constant ROUND = 60;

    VeinToken public immutable vein;
    IVrf public immutable vrf;

    struct Tile {
        uint256 deployed;
        bool solo;
        address[] miners;
        mapping(address => uint256) amount;
        mapping(address => uint256) weight;
    }

    uint64 public roundId;
    uint64 public roundEnd;
    bool public pending;
    uint256 public motherlode;
    mapping(uint256 => Tile) public tiles;
    mapping(address => uint256) public unrefined;

    event Deployed(address indexed miner, uint256 tile, uint256 amount);
    event Settled(uint64 roundId, uint256 tile, bool motherlode, uint256 emission);

    constructor(IVrf vrf_) {
        vrf = vrf_;
        vein = new VeinToken(address(this));
        roundId = 1;
        roundEnd = uint64(block.timestamp + ROUND);
    }

    function deploy(uint256 tile) external payable {
        require(block.timestamp < roundEnd && !pending, "closed");
        require(tile < GRID && msg.value >= 1e17, "tile");
        Tile storage t = tiles[tile];
        if (t.amount[msg.sender] == 0) t.miners.push(msg.sender);
        t.amount[msg.sender] += msg.value;
        t.weight[msg.sender] += msg.value;
        t.deployed += msg.value;
        emit Deployed(msg.sender, tile, msg.value);
    }

    function crank() external {
        require(block.timestamp >= roundEnd && !pending, "early");
        pending = true;
        vrf.request(2, roundId);
    }

    /// @dev VRF callback. On SupraEVM wire this to the native dVRF fulfill path.
    function fulfill(uint256 a, uint256 b) external {
        require(pending, "idle");
        uint256 win = a % GRID;
        bool ml = (b % ODDS) == 0;
        _settle(win, ml);
    }

    function _settle(uint256 win, bool ml) internal {
        uint256 protocol;
        for (uint256 i; i < GRID; i++) {
            Tile storage t = tiles[i];
            bool isWin = i == win && t.deployed > 0;
            for (uint256 j; j < t.miners.length; j++) {
                address m = t.miners[j];
                uint256 amt = t.amount[m];
                if (isWin) protocol += amt;
                else {
                    uint256 back = amt * REFUND_BPS / BPS;
                    protocol += amt - back;
                    (bool ok,) = m.call{value: back}("");
                    require(ok);
                }
            }
        }
        uint256 emission;
        Tile storage w = tiles[win];
        if (w.deployed > 0) {
            motherlode += ML;
            emission = BASE;
            uint256 prize = emission + (ml ? motherlode : 0);
            if (ml) motherlode = 0;
            vein.mint(address(this), prize);
            _payWinners(w, prize);
        }
        emit Settled(roundId, win, ml && w.deployed > 0, emission);
        roundId += 1;
        roundEnd = uint64(block.timestamp + ROUND);
        pending = false;
        for (uint256 i; i < GRID; i++) _reset(tiles[i]);
    }

    function _payWinners(Tile storage t, uint256 prize) internal {
        uint256 tw;
        for (uint256 i; i < t.miners.length; i++) tw += t.weight[t.miners[i]];
        if (tw == 0) return;
        for (uint256 i; i < t.miners.length; i++) {
            address m = t.miners[i];
            unrefined[m] += prize * t.weight[m] / tw;
        }
    }

    function _reset(Tile storage t) internal {
        for (uint256 i; i < t.miners.length; i++) {
            address m = t.miners[i];
            t.amount[m] = 0;
            t.weight[m] = 0;
        }
        delete t.miners;
        t.deployed = 0;
    }

    function claim(uint256 amount) external {
        require(amount <= unrefined[msg.sender], "bal");
        uint256 fee = amount * 1_000 / 10_000;
        unrefined[msg.sender] -= amount;
        vein.transfer(msg.sender, amount - fee);
        // fee remains on the grid as bury/redistribute buffer
        if (fee > 0) vein.burn(fee);
    }
}
