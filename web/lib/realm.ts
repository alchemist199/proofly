// Proofly realm: the single source of truth for everything on-chain
// on the Gno Onyx testnet. The realm holds the prize pools, takes the
// raffle fees, runs the draw, pays winners, and holds stakes.
//
// Pinned interface (the realm is deployed to this exact contract; if
// it changes, this file is the one place to update):
//   pkgpath: gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/proofly3
//     (v3: v2 at .../proofly2 is frozen with the old exactly-500 Stake;
//     v3 accepts any positive Stake send, added to the wallet total.)
//   Deposit(campaignID, poolUGNOT, feeUGNOT, gasUGNOT, winnerCount, endUnix)
//     sent = pool + fee + gas. Holds pool + gas, forwards fee to platform.
//   Join(campaignID), sent = 1 GNOT (0 when 500+ GNOT staked).
//   Draw(campaignID), creator or platform only, after endUnix.
//   Claim(campaignID), winner only, within 14 days of the draw.
//   Stake(), sent = any positive amount, added to the wallet total.
//     The 500 GNOT minimum is enforced in the app, not the realm.
//   Unstake(feeUGNOT), realm enforces the 7-day rule + 200 GNOT fee cap.
//   1 GNOT = 1,000,000 ugnot.
//
// TESTNET ONLY. Nothing here ever touches mainnet.

export const REALM_PKGPATH =
  "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/proofly3";

// The platform owner. Every fee on every quest belongs to this wallet,
// never to the quest creator. GNO address confirmed by the user;
// the EVM address below is the user's primary EVM wallet and still
// needs his final confirmation, so it lives in this one named constant.
export const PLATFORM_GNO_ADDRESS = "g1xqkskhu47t8u8kwmsmqym9epnrhcj9d202rzma";
export const PLATFORM_EVM_ADDRESS = "0x37d70356edfad4d7bbd1777faefdc87404b05e9e";

export const UGNOT_PER_GNOT = 1_000_000;

// How much gas the realm pays back per Join while a campaign's gas
// budget lasts. Measured on-chain 2026-12-01: the first Join in a
// campaign costs 164,800 ugnot (50,000 gas fee + 114,800 storage),
// later joins ~75,000. The rebate is 0.2 GNOT, rounded up from the
// worst measured case. Gasless spots are always computed from this
// constant, never hardcoded as 1 GNOT each.
export const GAS_REBATE_GNOT = 0.2;
export const GAS_REBATE_UGNOT = GAS_REBATE_GNOT * UGNOT_PER_GNOT;

// The 1 GNOT raffle entry fee, in ugnot.
export const JOIN_FEE_UGNOT = 1_000_000;

// The realm pays the Join gas rebate out of the campaign gas budget.
// How many proofers the budget covers: floor(budget / rebate).
// A budget of 30 GNOT covers 150 joins at 0.2 GNOT each.
export function gaslessSpots(gasBudgetGnot: number): number {
  if (!Number.isFinite(gasBudgetGnot) || gasBudgetGnot <= 0) return 0;
  return Math.floor(gasBudgetGnot / GAS_REBATE_GNOT);
}

export function toUgnot(gnot: number): number {
  return Math.round(gnot * UGNOT_PER_GNOT);
}

export function fromUgnot(ugnot: number): number {
  return ugnot / UGNOT_PER_GNOT;
}

// Realm read paths. Reads go through the realm Render function
// (vm/qrender, path "getter/campaignID"), which needs no wallet.
// The realm has NO "winners/" render path: the winner list lives in
// the "campaign/<id>" render, after the "Winners (N):" marker, so the
// winners getter points at the campaign render and readRealmWinners
// slices that section out (see lib/gno-rpc.ts). Until the realm is
// live these reads return null and callers say so plainly instead of
// guessing.
export const REALM_GETTERS = {
  // One line per campaign: pool, fee, gas budget, end, winners.
  campaign: "campaign",
  // The winners of a finished draw, one address per line. Lives in the
  // campaign render (see above), not under its own path.
  winners: "campaign",
  // How much GNOT this wallet has staked in the realm.
  stake: "stake",
  // Whether this wallet already joined this campaign.
  joined: "joined",
} as const;

export function realmRenderPath(getter: string, ...parts: string[]): string {
  return [getter, ...parts].filter((p) => p !== "").join("/");
}

// ---- DoContract message builders (shared by the app + the tests) ----
// A realm call message is { type: "/vm.m_call", value: { caller, send,
// pkg_path, func, args } }. send is "" when nothing is sent, otherwise
// "<ugnot>ugnot". args are always strings, in the realm's order.

export interface RealmCallMessage {
  type: string;
  value: {
    caller: string;
    send: string;
    pkg_path: string;
    func: string;
    args: string[];
  };
}

export function buildRealmCall(
  caller: string,
  func: string,
  args: string[],
  sendUgnot = 0
): RealmCallMessage {
  return {
    type: "/vm.m_call",
    value: {
      caller,
      send: sendUgnot > 0 ? `${sendUgnot}ugnot` : "",
      pkg_path: REALM_PKGPATH,
      func,
      args,
    },
  };
}

export function buildDepositCall(
  caller: string,
  campaignId: string,
  poolUgnot: number,
  feeUgnot: number,
  gasUgnot: number,
  winnerCount: number,
  endUnix: number
): RealmCallMessage {
  return buildRealmCall(
    caller,
    "Deposit",
    [
      campaignId,
      String(poolUgnot),
      String(feeUgnot),
      String(gasUgnot),
      String(winnerCount),
      String(endUnix),
    ],
    poolUgnot + feeUgnot + gasUgnot
  );
}

export function buildJoinCall(caller: string, campaignId: string, feeWaived: boolean): RealmCallMessage {
  return buildRealmCall(caller, "Join", [campaignId], feeWaived ? 0 : JOIN_FEE_UGNOT);
}

export function buildDrawCall(caller: string, campaignId: string): RealmCallMessage {
  return buildRealmCall(caller, "Draw", [campaignId], 0);
}

export function buildClaimCall(caller: string, campaignId: string): RealmCallMessage {
  return buildRealmCall(caller, "Claim", [campaignId], 0);
}

export function buildStakeCall(caller: string, sendUgnot: number): RealmCallMessage {
  return buildRealmCall(caller, "Stake", [], sendUgnot);
}

export function buildUnstakeCall(caller: string, feeUgnot: number): RealmCallMessage {
  return buildRealmCall(caller, "Unstake", [String(feeUgnot)], 0);
}
