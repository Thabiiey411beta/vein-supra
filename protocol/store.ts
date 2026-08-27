import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { DEMO_FAUCET, DEMO_PLAYER, DEMO_ROUND_MS } from "./constants.ts";
import {
  buyVein,
  claim,
  claimAll,
  claimAndRestake,
  claimNativeYield,
  cloneState,
  createInitialState,
  deploy,
  faucet,
  jsonToState,
  seedAmm,
  sellVein,
  settle,
  stake,
  stateToJson,
  tick,
  unstake,
} from "./engine.ts";
import { resetBots, runBots } from "./bots.ts";
import type { ProtocolState, SettleReceipt } from "./types.ts";

type VeinStore = {
  hydrated: boolean;
  player: string;
  state: ProtocolState;
  lastReceipt: SettleReceipt | null;
  selectedTile: number | null;
  deployAmount: string;
  notice: string | null;
  setHydrated: () => void;
  setPlayer: (id: string) => void;
  selectTile: (tile: number | null) => void;
  setDeployAmount: (v: string) => void;
  tickNow: () => SettleReceipt | null;
  deployOn: (tile: number, amount: bigint) => void;
  claimAmount: (amount: bigint) => void;
  claimEverything: () => void;
  claimRestake: (amount: bigint) => void;
  stakeVein: (amount: bigint) => void;
  unstakeSt: (amount: bigint) => void;
  takeYield: () => void;
  seed: (vein: bigint, native: bigint) => void;
  sell: (vein: bigint) => void;
  buy: (native: bigint) => void;
  topUp: () => void;
  resetWorld: () => void;
};

function mutate(set: (fn: (s: VeinStore) => Partial<VeinStore>) => void, fn: (s: ProtocolState) => void) {
  set((store) => {
    try {
      const next = cloneState(store.state);
      fn(next);
      return { state: next, notice: null };
    } catch (err) {
      return { notice: err instanceof Error ? err.message : "Action failed" };
    }
  });
}

export const useVeinStore = create<VeinStore>()(
  persist(
    (set, get) => ({
      hydrated: true,
      player: DEMO_PLAYER,
      state: createInitialState({ now: Date.now(), roundMs: DEMO_ROUND_MS }),
      lastReceipt: null,
      selectedTile: null,
      deployAmount: "10",
      notice: null,
      setHydrated: () => set({ hydrated: true }),
      setPlayer: (id) => {
        set((store) => {
          const next = cloneState(store.state);
          if (!next.accounts[id]) faucet(next, id, DEMO_FAUCET);
          return { player: id, state: next };
        });
      },
      selectTile: (tile) => set({ selectedTile: tile }),
      setDeployAmount: (v) => set({ deployAmount: v }),
      tickNow: () => {
        const store = get();
        const now = Date.now();
        const next = cloneState(store.state);
        runBots(next, now);
        const receipt = tick(next, now);
        set({
          state: next,
          lastReceipt: receipt ?? store.lastReceipt,
        });
        return receipt;
      },
      deployOn: (tile, amount) =>
        mutate(set, (s) => deploy(s, get().player, tile, amount, Date.now())),
      claimAmount: (amount) => mutate(set, (s) => void claim(s, get().player, amount)),
      claimEverything: () => mutate(set, (s) => void claimAll(s, get().player)),
      claimRestake: (amount) => mutate(set, (s) => void claimAndRestake(s, get().player, amount)),
      stakeVein: (amount) => mutate(set, (s) => void stake(s, get().player, amount)),
      unstakeSt: (amount) => mutate(set, (s) => void unstake(s, get().player, amount)),
      takeYield: () => mutate(set, (s) => void claimNativeYield(s, get().player)),
      seed: (vein, native) => mutate(set, (s) => seedAmm(s, get().player, vein, native)),
      sell: (vein) => mutate(set, (s) => void sellVein(s, get().player, vein)),
      buy: (native) => mutate(set, (s) => void buyVein(s, get().player, native)),
      topUp: () => mutate(set, (s) => faucet(s, get().player, DEMO_FAUCET)),
      resetWorld: () => {
        resetBots();
        set({
          state: createInitialState({ now: Date.now(), roundMs: DEMO_ROUND_MS }),
          lastReceipt: null,
          selectedTile: null,
          notice: null,
        });
      },
    }),
    {
      name: "vein-protocol-v1",
      skipHydration: true,
      storage: createJSONStorage(() => localStorage, {
        replacer: (_k, v) => (typeof v === "bigint" ? `${v}n` : v),
        reviver: (_k, v) =>
          typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v,
      }),
      partialize: (s) =>
        ({
          player: s.player,
          state: JSON.parse(stateToJson(s.state)),
        }) as unknown as VeinStore,
      merge: (persisted, current) => {
        const p = persisted as { player?: string; state?: ProtocolState } | undefined;
        if (!p?.state) return current;
        try {
          const raw = typeof p.state === "string" ? p.state : stateToJson(p.state as ProtocolState);
          const state = jsonToState(raw);
          if (!state.round?.tiles || state.round.tiles.length !== 25) return current;
          return { ...current, player: p.player ?? current.player, state };
        } catch {
          return current;
        }
      },
    },
  ),
);
