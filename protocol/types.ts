export type TileState = {
  deployed: bigint;
  miners: Record<string, bigint>;
  isSolo: boolean;
};

export type AccountState = {
  native: bigint;
  vein: bigint;
  unrefined: bigint;
  unrefinedDebt: bigint;
  stVein: bigint;
  nativeYieldDebt: bigint;
  nativeYield: bigint;
};

export type RoundStatus = "open" | "settling" | "settled";

export type RoundState = {
  id: number;
  startMs: number;
  endMs: number;
  status: RoundStatus;
  tiles: TileState[];
  entropy: string;
  winningTile: number | null;
  motherlodeHit: boolean;
  totalDeployed: bigint;
};

export type RoundHistory = {
  id: number;
  winningTile: number;
  motherlodeHit: boolean;
  emission: bigint;
  motherlodePayout: bigint;
  protocolNative: bigint;
  buriedVein: bigint;
  totalDeployed: bigint;
  winnerDeployed: bigint;
  settledAt: number;
  emptyWin: boolean;
};

export type AmmState = {
  vein: bigint;
  native: bigint;
};

export type VeinEvent =
  | { t: number; type: "round_open"; roundId: number; solo: number[] }
  | { t: number; type: "deploy"; account: string; tile: number; amount: bigint }
  | {
      t: number;
      type: "settle";
      roundId: number;
      winningTile: number;
      motherlodeHit: boolean;
      emission: bigint;
    }
  | { t: number; type: "refund"; account: string; amount: bigint }
  | { t: number; type: "reward"; account: string; amount: bigint }
  | { t: number; type: "motherlode"; amount: bigint }
  | { t: number; type: "buyback"; nativeIn: bigint; veinBought: bigint; buried: bigint }
  | { t: number; type: "claim"; account: string; net: bigint; fee: bigint }
  | { t: number; type: "stake"; account: string; vein: bigint; st: bigint }
  | { t: number; type: "unstake"; account: string; st: bigint; vein: bigint }
  | { t: number; type: "emission_adjust"; emission: bigint; buryBps: bigint }
  | { t: number; type: "amm_seed"; account: string; vein: bigint; native: bigint }
  | { t: number; type: "swap"; account: string; side: "sell" | "buy"; vein: bigint; native: bigint };

export type ProtocolState = {
  accounts: Record<string, AccountState>;
  round: RoundState;
  history: RoundHistory[];
  motherlode: bigint;
  totalSupply: bigint;
  buried: bigint;
  unrefinedTotal: bigint;
  refineIndex: bigint;
  stVeinSupply: bigint;
  stVeinBacking: bigint;
  nativeYieldIndex: bigint;
  treasuryNative: bigint;
  buybackPending: bigint;
  amm: AmmState;
  baseEmission: bigint;
  buryBps: bigint;
  trailingEmitted: string[];
  trailingBuried: string[];
  events: VeinEvent[];
  roundLengthMs: number;
  genesisMs: number;
  seed: number;
  minted: bigint;
};

export type VrfOutcome = {
  winningTile: number;
  motherlodeHit: boolean;
  soloTiles: number[];
};

export type SettleReceipt = {
  winningTile: number;
  motherlodeHit: boolean;
  emission: bigint;
  motherlodePayout: bigint;
  refunds: Record<string, bigint>;
  rewards: Record<string, bigint>;
  protocolNative: bigint;
  buriedVein: bigint;
  emptyWin: boolean;
};
