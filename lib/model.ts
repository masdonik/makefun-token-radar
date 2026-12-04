// Token radar model, version radar-2. One sealed snapshot in, one ranked board and one dashboard payload out.
//
// The implied value of a protocol that records no token is a peer valuation corrected by two things the
// snapshot itself reports:
//
//   implied = TVL x peer ratio(category) x growth multiplier(7-day TVL change) x age multiplier(days with no token)
//
// The peer ratio is the median market cap per dollar of TVL among protocols of the same category whose
// token already trades (mcap_usd recorded), shrunk toward its family and then toward the whole universe
// when a category has few peers. Nothing below names a protocol: every number comes from the snapshot.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL = {
  version: 'radar-2',
  growth_weight: 0.5, // a +10% week lifts the value 5%
  growth_floor: -40, // weekly TVL change is clamped to this range before it is used
  growth_cap: 100,
  age_floor: 0.8, // a protocol tracked for a day is worth 0.8 of its peer value
  age_gain: 0.4, // and one tracked for years approaches 1.2
  age_tau_days: 540,
  shrink_k: 4, // peers a category must have to outweigh its family's median
  ratio_min: 0.03, // a peer ratio outside this range is a data accident, not a valuation
  ratio_max: 25,
  airdrop_share: 0.08, // share of supply assumed for users, for the per-$1,000 upside figure
  early_days: 180,
  hot_pct: 10,
  old_days: 730,
  max_rows: 320,
};

export type Family = 'lending' | 'dex' | 'yield' | 'perps' | 'staking' | 'rwa' | 'bridge' | 'chain' | 'other';

export interface Comp {
  slug: string;
  name: string;
  tvl: number;
  mcap: number;
  ratio: number;
  cat: string;
}

export interface PeerStat {
  key: string;
  n: number;
  ratio: number; // shrunk median
  low: number;
  high: number;
  raw: number | null; // the category's own median, null when it has no peers
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_low_usd: number;
  implied_high_usd: number;
  token_status: 'no token recorded';
  model_version: string;
}

export interface RadarRow {
  s: string; // slug
  n: string; // name
  c: string; // category label
  f: Family;
  ch: string[];
  tvl: number;
  d7: number | null;
  age: number | null;
  ageKnown: boolean;
  v: number; // implied value
  lo: number;
  hi: number;
  rank: number;
  w: boolean; // on the watchlist
  ratio: number; // peer ratio used
  peers: number; // peers behind it
  gm: number; // growth multiplier
  am: number; // age multiplier
  up: number; // value per $1,000 of deposits at the assumed airdrop share
  tags: string[];
  comps: Comp[];
  steps: FarmStep[];
}

export interface RadarData {
  model: typeof MODEL;
  as_of: string;
  source: string;
  floor_usd: number;
  universe: number;
  watchlist: number;
  rows: RadarRow[];
  live: LiveRow[];
  peers: PeerStat[];
  global_ratio: number;
}

export interface LiveRow {
  s: string;
  n: string;
  c: string;
  tvl: number;
  mcap: number;
  ratio: number;
  sym: string;
}

export class SnapshotError extends Error {}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_START = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX', 'Staking Pool']);

const FAMILY_OF: Record<string, Family> = {
  Lending: 'lending', CDP: 'lending', 'Risk Curators': 'lending', 'Onchain Capital Allocator': 'lending', 'Uncollateralized Lending': 'lending', 'NFT Lending': 'lending', 'RWA Lending': 'lending', 'Undercollateralized Lending': 'lending',
  Dexs: 'dex', 'Liquidity Manager': 'dex', 'DEX Aggregator': 'dex', 'NFT Marketplace': 'dex', Launchpad: 'dex',
  Yield: 'yield', 'Yield Aggregator': 'yield', Farm: 'yield', 'Leveraged Farming': 'yield', 'Basis Trading': 'yield', Indexes: 'yield', 'Token Locker': 'yield',
  Derivatives: 'perps', Options: 'perps', 'Prediction Market': 'perps', 'Options Vault': 'perps', Perps: 'perps',
  'Liquid Staking': 'staking', 'Staking Pool': 'staking', Restaking: 'staking', 'Liquid Restaking': 'staking', 'Restaked BTC': 'staking',
  RWA: 'rwa', 'Tokenized Gold': 'rwa', 'Treasury Manager': 'rwa',
  Bridge: 'bridge', 'Canonical Bridge': 'bridge', 'Cross Chain Bridge': 'bridge',
  Chain: 'chain',
};

export function familyOf(category: string | null): Family {
  return category === null ? 'other' : (FAMILY_OF[category] ?? 'other');
}

function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Whole days from the listing day to the snapshot day, null when DefiLlama reports no listing day. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

function median(values: number[]): number {
  return quantile([...values].sort((a, b) => a - b), 0.5);
}

/** The live-token protocols with a usable market cap: the peers every valuation is read from. */
export function liveComps(snapshot: Snapshot): { p: SnapshotProtocol; ratio: number }[] {
  const out: { p: SnapshotProtocol; ratio: number }[] = [];
  for (const p of snapshot.protocols) {
    if (!hasToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (ratio < MODEL.ratio_min || ratio > MODEL.ratio_max) continue;
    out.push({ p, ratio });
  }
  return out;
}

/** Peer statistics by category: the shrunk log-median ratio and a band from the family's spread. */
export function peerTable(snapshot: Snapshot): { stats: Map<string, PeerStat>; global: number; globalSpread: number } {
  const comps = liveComps(snapshot);
  const logs = comps.map((c) => Math.log(c.ratio));
  const globalLog = logs.length > 0 ? median(logs) : Math.log(0.5);
  const spreadOf = (xs: number[], fallback: number): number => {
    if (xs.length < 4) return fallback;
    const m = median(xs);
    return Math.max(0.35, 1.4826 * median(xs.map((x) => Math.abs(x - m))));
  };
  const globalSpread = spreadOf(logs, 1);
  const byFamily = new Map<Family, number[]>();
  const byCat = new Map<string, number[]>();
  for (const c of comps) {
    const f = familyOf(c.p.category);
    (byFamily.get(f) ?? byFamily.set(f, []).get(f)!).push(Math.log(c.ratio));
    const k = c.p.category ?? 'Uncategorised';
    (byCat.get(k) ?? byCat.set(k, []).get(k)!).push(Math.log(c.ratio));
  }
  const familyStat = (f: Family): { log: number; spread: number } => {
    const xs = byFamily.get(f) ?? [];
    return xs.length >= 3 ? { log: median(xs), spread: spreadOf(xs, globalSpread) } : { log: globalLog, spread: globalSpread };
  };
  const stats = new Map<string, PeerStat>();
  const categories = new Set<string>(snapshot.protocols.map((p) => p.category ?? 'Uncategorised'));
  for (const key of categories) {
    const xs = byCat.get(key) ?? [];
    const fam = familyStat(familyOf(key === 'Uncategorised' ? null : key));
    const own = xs.length > 0 ? median(xs) : null;
    const k = MODEL.shrink_k;
    const log = own === null ? fam.log : (xs.length * own + k * fam.log) / (xs.length + k);
    const z = 0.6745 * fam.spread;
    stats.set(key, { key, n: xs.length, ratio: Math.exp(log), low: Math.exp(log - z), high: Math.exp(log + z), raw: own === null ? null : Math.exp(own) });
  }
  return { stats, global: Math.exp(globalLog), globalSpread };
}

/** Whether the board may rank a protocol beyond the watchlist: no token, and not a wrapped, bridged or versioned product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (hasToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_START.test(p.name)) return false;
  return true;
}

export function growthMultiplier(change: number | null): number {
  const g = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(change, 0)));
  return 1 + (g / 100) * MODEL.growth_weight;
}

export function ageMultiplier(age: number): number {
  return MODEL.age_floor + MODEL.age_gain * (1 - Math.exp(-age / MODEL.age_tau_days));
}

// ---------------------------------------------------------------------------------------------------
// Farm plans. Capital, gas and time come from the protocol's own record: its TVL, its chains, its age.

const CHEAP_CHAINS = new Set(['Base', 'Arbitrum', 'Optimism', 'Polygon', 'BSC', 'Binance', 'Avalanche', 'Linea', 'Scroll', 'Blast', 'Mantle', 'Sonic', 'Gnosis', 'Fantom', 'Manta', 'Mode', 'Ink', 'Unichain', 'Berachain', 'Hyperliquid L1', 'zkSync Era', 'Polygon zkEVM', 'Arbitrum Nova', 'Celo', 'Metis', 'Taiko']);

interface Gas {
  chain: string;
  tx: number; // dollars per transaction
  label: string;
}

function gasFor(chains: string[]): Gas {
  const solana = chains.find((c) => c === 'Solana');
  if (solana !== undefined) return { chain: 'Solana', tx: 0.05, label: 'under $0.10' };
  const cheap = chains.find((c) => CHEAP_CHAINS.has(c));
  if (cheap !== undefined) return { chain: cheap, tx: 0.3, label: 'about $0.30' };
  const eth = chains.find((c) => c === 'Ethereum');
  if (eth !== undefined) return { chain: 'Ethereum', tx: 6, label: 'about $6' };
  const first = chains[0];
  return first === undefined ? { chain: 'its main chain', tx: 1, label: 'about $1' } : { chain: first, tx: 1, label: 'about $1' };
}

function capitalFor(tvl: number): number {
  if (tvl >= 2_000_000_000) return 500;
  if (tvl >= 500_000_000) return 300;
  if (tvl >= 100_000_000) return 200;
  return 100;
}

function usd(n: number): string {
  if (n >= 100) return `$${Math.round(n)}`;
  if (n >= 10) return `$${n.toFixed(0)}`;
  return `$${n.toFixed(2)}`;
}

function holdDaysFor(age: number | null, change: number | null): number {
  const young = age !== null && age < MODEL.early_days;
  const hot = finite(change, 0) >= MODEL.hot_pct;
  if (young) return 60;
  if (hot) return 45;
  return 30;
}

/** The one core action of a family, the verb a farmer actually performs. */
function coreAction(family: Family, name: string, chain: string, capital: number): { action: string; extra: string; risk: string } {
  switch (family) {
    case 'lending':
      return {
        action: `Supply $${capital} of a stablecoin to ${name} on ${chain}, then borrow about 25% of it against the deposit and leave the loan open.`,
        extra: `Repay and re-borrow a small amount once a week: lenders usually weight borrowers and suppliers both.`,
        risk: `Keep the loan-to-value under 40% so a price move cannot liquidate you, and check the oracle and the audit list before depositing.`,
      };
    case 'dex':
      return {
        action: `Add $${capital} of liquidity to ${name}'s deepest stablecoin or blue-chip pool on ${chain} and keep the LP position open.`,
        extra: `Make one swap of about $20 through ${name} each week so the account shows trading as well as liquidity.`,
        risk: `Prefer a stable pair to avoid impermanent loss, and never approve more than the amount you are depositing.`,
      };
    case 'yield':
      return {
        action: `Deposit $${capital} into ${name}'s main vault on ${chain} and hold the vault shares in the same wallet.`,
        extra: `Move the position between two of its vaults once to show more than one product used.`,
        risk: `Check the vault's strategy page first: leveraged or looped vaults can lose principal when a peg slips.`,
      };
    case 'perps':
      return {
        action: `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small long and one small short of about $25 notional.`,
        extra: `Place a handful of small trades across weeks rather than one big one: volume with a few distinct days is what points systems count.`,
        risk: `Use 1x to 2x leverage at most and close both legs before you withdraw, because open positions can be liquidated by a spike.`,
      };
    case 'staking':
      return {
        action: `Stake $${capital} of the staking asset ${name} accepts on ${chain} and keep the receipt token in the wallet.`,
        extra: `Restake or delegate the receipt token once through the protocol's own partner product.`,
        risk: `Check the unstake delay before you start: it can be days to weeks, and the receipt token can trade under its value in a panic.`,
      };
    case 'rwa':
      return {
        action: `Mint or buy $${capital} of ${name}'s yield-bearing token on ${chain} after completing any KYC it asks for.`,
        extra: `Hold the token and, if it has a redemption window, redeem a small amount once to prove the exit works.`,
        risk: `Real-world-asset products can gate redemptions: read the terms and size the position as money you can leave for the full hold.`,
      };
    case 'chain':
      return {
        action: `Bridge $${capital} of ETH or USDC to ${chain} and use two or three of its native apps for swaps and lending.`,
        extra: `Interact on separate weeks so the wallet shows steady use, not one burst.`,
        risk: `Bridge only through the chain's own official route and keep a small gas balance on both ends.`,
      };
    default:
      return {
        action: `Deposit $${capital} of a stablecoin into ${name} on ${chain}, using its main product, and keep the position open.`,
        extra: `Use one second feature of ${name} once a week, such as a withdrawal, a swap or a vote, so the wallet shows repeated use.`,
        risk: `Read the audit list and the team's own announcements first, and never approve an unlimited allowance.`,
      };
  }
}

export function farmPlan(p: SnapshotProtocol, family: Family, age: number | null, upPer1k: number): FarmStep[] {
  const gas = gasFor(p.chains);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age, p.change_7d);
  const core = coreAction(family, p.name, gas.chain, capital);
  const setupGas = gas.tx * 3;
  const weeklyGas = gas.tx * 2;
  const weeks = Math.ceil(hold / 7);
  const total = capital + setupGas + weeklyGas * weeks;
  const young = age !== null && age < MODEL.early_days;
  return [
    {
      text: `Open the app from the link on ${p.name}'s own site or docs and connect a wallet that holds only the funds you plan to farm${p.chains.length > 1 ? `; DefiLlama counts its TVL on ${p.chains.length} chains and this plan uses ${gas.chain}, the cheapest of them to transact on` : ''}. Confirm the app's address in the explorer before signing anything.`,
      cost: `no fee; ${gas.label} gas per transaction on ${gas.chain}`,
      time: '10 minutes',
    },
    {
      text: core.action,
      cost: `$${capital} of capital plus about ${usd(setupGas)} of gas for approval, deposit and one adjustment`,
      time: '20 minutes',
    },
    {
      text: core.extra,
      cost: `about ${usd(weeklyGas)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: young
        ? `${p.name} has been tracked only ${age} days, so early users are the likeliest to be counted: keep the position open for at least ${hold} days and stay on your first wallet.`
        : `Keep the position open for at least ${hold} days so it is counted in more than one snapshot, and stay on a single wallet instead of splitting the money across many.`,
      cost: `the $${capital} stays deployed; about ${usd(weeklyGas * weeks)} of gas over ${weeks} weeks`,
      time: `${hold} days`,
    },
    {
      text: core.risk,
      cost: `no fee; it limits the loss you can take to the $${capital} you deposited`,
      time: '5 minutes',
    },
    {
      text: `At the model's implied value, $1,000 of deposits would be worth about ${usd(upPer1k)} if users received ${Math.round(MODEL.airdrop_share * 100)}% of supply pro rata to TVL: use it only to rank this plan against others, and stop if the real programme turns out to exclude your actions.`,
      cost: `all-in about ${usd(total)} for the plan, of which ${usd(total - capital)} is lost to gas`,
      time: '5 minutes to check',
    },
    {
      text: `Unwind when the window is over: withdraw, repay any loan first, and claim a reward only from the page the team itself links, never from a message, and never pay to claim.`,
      cost: `${usd(gas.tx * 2)} of gas to exit`,
      time: '15 minutes',
    },
  ];
}

export function stepText(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
}

// ---------------------------------------------------------------------------------------------------

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Partial<Snapshot>;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new SnapshotError('the snapshot is missing as_of, protocols or watchlist');
  const seen = new Set<string>();
  for (const p of raw.protocols) {
    if (typeof p.slug !== 'string' || p.slug.length === 0 || seen.has(p.slug)) throw new SnapshotError(`a protocol has a missing or repeated slug: ${String(p.slug)}`);
    seen.add(p.slug);
    if (!Number.isFinite(p.tvl_usd)) throw new SnapshotError(`${p.slug}: tvl_usd is not a number`);
  }
  for (const slug of raw.watchlist) if (!seen.has(slug)) throw new SnapshotError(`watchlist names ${slug}, which is not a protocol`);
  return { as_of: raw.as_of, source: String(raw.source ?? ''), floor_usd: finite(raw.floor_usd, 50_000_000), protocols: raw.protocols, watchlist: raw.watchlist };
}

const label = (c: string | null): string => c ?? 'Uncategorised';

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { stats, global } = peerTable(snapshot);
  const watch = new Set(snapshot.watchlist);
  const comps = liveComps(snapshot);
  const known = snapshot.protocols.map((p) => ageDays(snapshot.as_of, p.listed_at)).filter((a): a is number => a !== null && true);
  const medianAge = known.length > 0 ? Math.round(median(known)) : 365;

  const scored: RadarRow[] = [];
  for (const p of snapshot.protocols) {
    const onList = watch.has(p.slug);
    if (!onList && !isRankable(p)) continue;
    if (!onList && hasToken(p)) continue;
    const key = label(p.category);
    const peer = stats.get(key) ?? { key, n: 0, ratio: global, low: global * 0.5, high: global * 2, raw: null };
    const age = ageDays(snapshot.as_of, p.listed_at);
    const ageUsed = age ?? medianAge;
    const gm = growthMultiplier(p.change_7d);
    const am = ageMultiplier(ageUsed);
    const base = p.tvl_usd * gm * am;
    const v = Math.max(1, Math.round(base * peer.ratio));
    const lo = Math.max(1, Math.round(base * peer.low));
    const hi = Math.max(v, Math.round(base * peer.high));
    const family = familyOf(p.category);
    const up = Math.round(((v * MODEL.airdrop_share) / p.tvl_usd) * 1000 * 100) / 100;
    const tags: string[] = [];
    if (onList) tags.push('watchlist');
    else tags.push('below floor');
    if (age !== null && age < MODEL.early_days) tags.push('early');
    if (age !== null && age >= MODEL.old_days) tags.push('long untokened');
    if (finite(p.change_7d, 0) >= MODEL.hot_pct) tags.push('growing');
    if (finite(p.change_7d, 0) <= -MODEL.hot_pct) tags.push('shrinking');
    if (age === null) tags.push('age unknown');
    const closeness = (c: { p: SnapshotProtocol }): number => Math.abs(Math.log(c.p.tvl_usd / p.tvl_usd));
    const sameCat = comps.filter((c) => label(c.p.category) === key).sort((a, b) => closeness(a) - closeness(b));
    const sameFamily = comps.filter((c) => label(c.p.category) !== key && familyOf(c.p.category) === family).sort((a, b) => closeness(a) - closeness(b));
    const near = [...sameCat, ...sameFamily].slice(0, 4).map((c): Comp => ({ slug: c.p.slug, name: c.p.name, tvl: c.p.tvl_usd, mcap: c.p.mcap_usd ?? 0, ratio: Math.round(c.ratio * 1000) / 1000, cat: label(c.p.category) }));
    scored.push({
      s: p.slug, n: p.name, c: key, f: family, ch: p.chains, tvl: p.tvl_usd, d7: p.change_7d, age, ageKnown: age !== null,
      v, lo, hi, rank: 0, w: onList, ratio: Math.round(peer.ratio * 1000) / 1000, peers: peer.n,
      gm: Math.round(gm * 1000) / 1000, am: Math.round(am * 1000) / 1000, up, tags, comps: near, steps: farmPlan(p, family, age, up),
    });
  }
  scored.sort((a, b) => b.v - a.v || (a.s < b.s ? -1 : 1));
  // keep every watchlist row and fill the rest of the board by implied value
  const kept: RadarRow[] = [];
  let extra = 0;
  for (const r of scored) {
    if (r.w || extra < MODEL.max_rows - snapshot.watchlist.length) {
      kept.push(r);
      if (!r.w) extra += 1;
    }
  }
  kept.forEach((r, i) => {
    r.rank = i + 1;
  });

  const byslug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const board: BoardRow[] = kept.map((r) => {
    const p = byslug.get(r.s)!;
    return {
      slug: r.s, name: r.n, rank: r.rank, implied_value_usd: r.v, farm_steps: r.steps.map(stepText),
      category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, age_days: r.age, on_watchlist: r.w,
      implied_low_usd: r.lo, implied_high_usd: r.hi, token_status: 'no token recorded', model_version: MODEL.version,
    };
  });

  const live: LiveRow[] = comps
    .map((c) => ({ s: c.p.slug, n: c.p.name, c: label(c.p.category), tvl: c.p.tvl_usd, mcap: c.p.mcap_usd ?? 0, ratio: Math.round(c.ratio * 1000) / 1000, sym: c.p.symbol ?? '' }))
    .sort((a, b) => b.mcap - a.mcap)
    .slice(0, 120);
  const peers = [...stats.values()].filter((s) => s.n > 0).sort((a, b) => b.n - a.n).slice(0, 14);

  const radar: RadarData = {
    model: MODEL, as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, universe: snapshot.protocols.length,
    watchlist: snapshot.watchlist.length, rows: kept, live, peers, global_ratio: Math.round(global * 1000) / 1000,
  };
  return { board, radar };
}

/** The gate's own shape, checked before anything is written: a board the scorer would refuse stops the run. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `${board.length} rows: a board holds 100 to 4,000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, r] of board.entries()) {
    if (!slugs.has(r.slug) || seen.has(r.slug)) return `row ${i + 1}: ${r.slug} is invented or repeated`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1}: rank ${r.rank} is not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `row ${i + 1}: implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1}: value rises with rank`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug}: ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug}: a farm step is ${s.trim().length} characters`;
  }
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist protocol ${w} is not on the board`;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
