import { DECIMALS, UNIT } from "./constants.ts";

export function fromUnits(v: bigint, digits = 4): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / UNIT;
  const frac = abs % UNIT;
  if (digits <= 0) return `${neg ? "-" : ""}${whole.toString()}`;
  const fracStr = frac.toString().padStart(DECIMALS, "0").slice(0, digits).replace(/0+$/, "");
  const body = fracStr.length ? `${whole.toString()}.${fracStr}` : whole.toString();
  return `${neg ? "-" : ""}${body}`;
}

export function toUnits(s: string): bigint {
  const t = s.trim();
  if (!t) return 0n;
  const neg = t.startsWith("-");
  const raw = neg ? t.slice(1) : t;
  const [w, f = ""] = raw.split(".");
  const whole = BigInt(w || "0");
  const frac = (f + "0".repeat(DECIMALS)).slice(0, DECIMALS);
  const v = whole * UNIT + BigInt(frac || "0");
  return neg ? -v : v;
}

export function compact(v: bigint): string {
  const n = Number(v) / Number(UNIT);
  if (!Number.isFinite(n)) return fromUnits(v, 2);
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  if (abs >= 10) return n.toFixed(2);
  if (abs >= 1) return n.toFixed(3);
  if (abs === 0) return "0";
  return n.toFixed(4);
}

export function shortAddr(id: string): string {
  if (id.startsWith("0x") && id.length > 14) return `${id.slice(0, 6)}…${id.slice(-4)}`;
  if (id === "demo-miner") return "You";
  return id;
}

export function tileLabel(i: number): string {
  const row = Math.floor(i / 5);
  const col = i % 5;
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

export function formatSecs(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${r.toString().padStart(2, "0")}` : `${s}s`;
}

export function pct(n: number, digits = 1): string {
  return `${(n * 100).toFixed(digits)}%`;
}
