import { createPublicKey, verify } from "node:crypto";

/** A short-lived assertion from the approval host, never from the tool caller. */
export type CliGenerationApproval = {
  iss: "amc-generation-approval-v1";
  aud: "amc-video-generation";
  sub: string;
  authVersion: number;
  approvalId: string;
  brandId: string;
  projectId: string;
  revision: string;
  inputHash: string;
  quoteId: string;
  credits: number;
  supplierEstimate: number | null;
  currency: string;
  allowUnknown: boolean;
  iat: number;
  exp: number;
};

export class CliApprovalError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) { super(code); this.code = code; this.status = status; }
}
export function validateCliReceipt(
  encoded: unknown, publicKey: string, userId: string, authVersion: number,
  approvalId: string, now: number,
): CliGenerationApproval {
  const bad = () => new CliApprovalError("invalid_approval_receipt", 403);
  if (typeof encoded !== "string" || encoded.length > 5200) throw bad();
  const parts = encoded.split(".");
  if (parts.length !== 2 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) throw bad();
  const [payload, signature] = parts;
  try {
    const key = createPublicKey(publicKey);
    const sig = Buffer.from(signature, "base64url");
    if (key.asymmetricKeyType !== "ed25519" || sig.length !== 64 ||
        !verify(null, Buffer.from(payload, "ascii"), key, sig)) throw bad();
    const c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!c || c.iss !== "amc-generation-approval-v1" || c.aud !== "amc-video-generation" ||
        c.sub !== userId || c.authVersion !== authVersion || c.approvalId !== approvalId ||
        !Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) ||
        c.iat > now || c.exp <= now || c.exp <= c.iat || c.exp - c.iat > 300) throw bad();
    for (const k of ["brandId", "projectId", "revision", "inputHash", "quoteId", "currency"]) {
      if (typeof c[k] !== "string" || !c[k] || c[k].length > 256) throw bad();
    }
    if (!Number.isSafeInteger(c.credits) || c.credits <= 0 ||
        !(c.supplierEstimate === null ||
          (Number.isFinite(c.supplierEstimate) && c.supplierEstimate >= 0)) ||
        typeof c.allowUnknown !== "boolean" || c.allowUnknown !== (c.supplierEstimate === null)) throw bad();
    return c;
  } catch {
    throw bad();
  }
}

export function matchCliReceipt(c: CliGenerationApproval, data: any) {
  const p = data?.project, e = data?.estimate;
  if (data?.kind !== "generation" || data.id !== c.approvalId ||
      p?.brandId !== c.brandId || p?.projectId !== c.projectId || p?.revision !== c.revision ||
      e?.id !== c.quoteId || e?.inputHash !== c.inputHash || e?.amcCredit?.unit !== "AMC Credit" ||
      e?.amcCredit?.amount !== c.credits || e?.estimatedAmount !== c.supplierEstimate ||
      e?.currency !== c.currency || (e?.providerEstimateUnavailable === true) !== c.allowUnknown) {
    throw new CliApprovalError("approval_scope_changed", 409);
  }
}
