import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  type GuardedPaymentRequest,
  type AgentPolicy,
  type Merchant,
} from "@cspr-agentpay/protocol";
import {
  evaluateGuardedPayment,
  type EvaluateGuardedPaymentInput,
} from "../src/index";

const now = new Date("2030-01-01T00:00:00Z");
const future = "2030-01-01T00:05:00Z";
const bodyHash = "a".repeat(64),
  requestHash = "b".repeat(64);
function valid(): EvaluateGuardedPaymentInput {
  const request: GuardedPaymentRequest = {
    version: PROTOCOL_VERSION,
    x402Version: 2,
    scheme: "exact",
    method: "POST",
    url: "https://example.test/receipt",
    endpointId: "receipt",
    bodyHash,
    requestHash,
    merchantId: "m",
    providerId: "m",
    payee: "synthetic-payee",
    network: "synthetic:test",
    asset: "CSPR",
    amount: "20",
    nonce: "n",
    issuedAt: now.toISOString(),
    expiresAt: future,
    originalPaymentRequired: {},
    selectedRequirement: {},
  };
  const policy: AgentPolicy = {
    version: PROTOCOL_VERSION,
    policyId: "p",
    ownerAccount: "synthetic-owner",
    agentId: "a",
    status: "active",
    currency: "CSPR",
    maxAmountPerPayment: "50",
    totalBudget: "100",
    spentAmount: "30",
    budgetWindow: "test",
    allowedMerchantIds: ["m"],
    allowedResourcePatterns: ["POST https://example.test/receipt"],
    allowedNetworks: ["synthetic:test"],
    allowedAssets: ["CSPR"],
    allowedPayees: ["synthetic-payee"],
    allowedFacilitators: ["https://facilitator.example.test"],
    expiresAt: future,
    policyNonce: "pn",
    createdAt: now.toISOString(),
  };
  const merchant: Merchant = {
    version: PROTOCOL_VERSION,
    merchantId: "m",
    displayName: "Synthetic",
    status: "active",
    casperAccount: "synthetic-payee",
    settlementAccount: "synthetic-payee",
    allowedOrigins: ["https://example.test"],
    allowedResourcePatterns: policy.allowedResourcePatterns,
    createdAt: now.toISOString(),
  };
  return {
    policy,
    merchant,
    request,
    expectedBodyHash: bodyHash,
    expectedRequestHash: requestHash,
    expectedAmount: "20",
    expectedPayee: "synthetic-payee",
    usedNonces: new Set(),
    policySignatureValid: true,
    now,
  };
}
type Case = [string, (i: EvaluateGuardedPaymentInput) => void, string];
const cases: Case[] = [
  [
    "inactive policy",
    (i) => {
      i.policy!.status = "paused";
    },
    "POLICY_INACTIVE",
  ],
  [
    "invalid policy signature",
    (i) => {
      i.policySignatureValid = false;
    },
    "POLICY_SIGNATURE_INVALID",
  ],
  [
    "wrong network",
    (i) => {
      i.request.network = "other:test";
    },
    "NETWORK_NOT_ALLOWED",
  ],
  [
    "wrong asset",
    (i) => {
      i.request.asset = "OTHER";
    },
    "ASSET_NOT_ALLOWED",
  ],
  [
    "fixed payee mismatch",
    (i) => {
      i.expectedPayee = "other";
    },
    "PAYEE_MISMATCH",
  ],
  [
    "payee allowlist",
    (i) => {
      i.policy!.allowedPayees = ["other"];
    },
    "PAYEE_NOT_ALLOWED",
  ],
  [
    "merchant inactive",
    (i) => {
      i.merchant!.status = "paused";
    },
    "MERCHANT_NOT_ALLOWED",
  ],
  [
    "resource mismatch",
    (i) => {
      i.request.method = "DELETE";
    },
    "RESOURCE_NOT_ALLOWED",
  ],
  [
    "amount integrity",
    (i) => {
      i.expectedAmount = "21";
    },
    "AMOUNT_MISMATCH",
  ],
  [
    "per-payment max",
    (i) => {
      i.policy!.maxAmountPerPayment = "19";
    },
    "AMOUNT_EXCEEDS_PAYMENT_LIMIT",
  ],
  [
    "remaining budget",
    (i) => {
      i.policy!.spentAmount = "81";
    },
    "BUDGET_EXCEEDED",
  ],
  [
    "expired exactly now",
    (i) => {
      i.request.expiresAt = now.toISOString();
    },
    "REQUIREMENT_EXPIRED",
  ],
  [
    "issued in future",
    (i) => {
      i.request.issuedAt = "2030-01-01T00:01:00Z";
    },
    "REQUIREMENT_EXPIRED",
  ],
  [
    "body hash mismatch",
    (i) => {
      i.expectedBodyHash = "c".repeat(64);
    },
    "BODY_HASH_MISMATCH",
  ],
  [
    "request hash mismatch",
    (i) => {
      i.expectedRequestHash = "c".repeat(64);
    },
    "REQUEST_HASH_MISMATCH",
  ],
  [
    "reused nonce",
    (i) => {
      i.usedNonces = new Set(["m:n"]);
    },
    "NONCE_ALREADY_USED",
  ],
  [
    "unlisted facilitator",
    (i) => {
      i.request.facilitator = "https://other.example.test";
    },
    "FACILITATOR_NOT_ALLOWED",
  ],
];
describe("guarded authorization: synthetic regression cases", () => {
  it("allows valid request and computes budget, without mutating input", () => {
    const input = valid();
    const before = JSON.stringify(input);
    const d = evaluateGuardedPayment(input);
    expect(d.allowed).toBe(true);
    expect(d.decision).toBe("ALLOW");
    expect(d.budgetBefore).toBe("70");
    expect(d.budgetAfter).toBe("50");
    expect(d.checks.every((c) => c.passed)).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("allows exact budget boundary", () => {
    const input = valid();
    input.policy!.spentAmount = "80";
    expect(evaluateGuardedPayment(input).budgetAfter).toBe("0");
    expect(evaluateGuardedPayment(input).allowed).toBe(true);
  });
  it.each(cases)("%s", (_name, change, reason) => {
    const input = valid();
    change(input);
    const d = evaluateGuardedPayment(input);
    expect(d.allowed).toBe(false);
    expect(d.decision).toBe("DENY");
    expect(d.reason).toBe(reason);
    expect(d.budgetAfter).toBe(d.budgetBefore);
    expect(d.checks.at(-1)?.passed).toBe(false);
  });
});
