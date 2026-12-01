// Memo format for review-decision signatures. Shared by the browser
// (lib/adena.ts, when asking Adena to sign) and the server
// (lib/gno-sign.ts, when checking the signature). This file must stay
// free of node imports so both sides can use it.
//
// Adena cannot sign an arbitrary message, so a review decision is
// authorized by signing a 1 ugnot self-send whose memo carries the
// decision. The memo is the whole decision in one line:
//   proofly-review:<decision>:<submissionId>:<wallet>:<timestamp>:<nonce>
// The server rebuilds this exact string and rejects anything else.

export type ReviewDecision = "review" | "approve" | "reject";

export const REVIEW_DECISIONS: ReviewDecision[] = ["review", "approve", "reject"];

export function buildReviewMemo(
  decision: ReviewDecision,
  submissionId: string,
  walletAddress: string,
  timestamp: number,
  nonce: string
): string {
  return `proofly-review:${decision}:${submissionId}:${walletAddress}:${timestamp}:${nonce}`;
}
