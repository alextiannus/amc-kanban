import { CliApprovalError } from './cli-approval.ts';

type Actor = { userId: string; authVersion: number; credentialId?: string; source: string };
type Grant = { id: string; userId: string; authVersion: number; credentialId: string;
  approvalId: string; brandId: string; projectId: string; revision: string;
  profileId: string; modelName: string; maxCredits: number; maxSupplierAmount: number; currency: string; allowUnknown: boolean; expiresAt: number };

function deny(code = 'cli_generation_not_delegated', status = 403): never { throw new CliApprovalError(code, status); }

/** An operator-provisioned one-job grant. Never accept this data from a request body. */
export function validateDelegatedSeedance(raw: string | undefined, actor: Actor, id: string, now: number): Grant {
  if (!raw || raw.length > 4096) deny('cli_delegation_not_configured', 503);
  let g: Grant;
  try { g = JSON.parse(raw!); } catch { return deny('cli_delegation_not_configured', 503); }
  if (!g || typeof g !== 'object' || Array.isArray(g) || !actor.credentialId || actor.source !== 'api_key' ||
      g.userId !== actor.userId || g.credentialId !== actor.credentialId || g.authVersion !== actor.authVersion ||
      g.approvalId !== id || !Number.isSafeInteger(g.expiresAt) || g.expiresAt <= now ||
      !Number.isSafeInteger(g.maxCredits) || g.maxCredits < 1 ||
      !Number.isFinite(g.maxSupplierAmount) || g.maxSupplierAmount < 0 || typeof g.allowUnknown !== 'boolean') return deny();
  for (const k of ['id','brandId','projectId','revision','profileId','modelName'] as const)
    if (typeof g[k] !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(g[k])) return deny();
  if (typeof g.currency !== 'string' || !/^[A-Z]{3}$/.test(g.currency)) return deny();
  return g;
}

export function matchDelegatedSeedance(g: Grant, preview: any, now: number): boolean {
  const p = preview?.project, e = preview?.estimate, m = e?.breakdown?.generation;
  const costUnknown = e?.providerEstimateUnavailable === true;
  if (g.expiresAt <= now || preview?.kind !== 'generation' || preview.id !== g.approvalId ||
      p?.brandId !== g.brandId || p?.projectId !== g.projectId || p?.revision !== g.revision ||
      !m || m.configured !== true || m.profileId !== g.profileId || m.modelName !== g.modelName || !/^(?:doubao-)?(?:video-)?seedance(?:[-_.][a-z0-9]+)+$/i.test(String(m.modelName)) ||
      e?.amcCredit?.unit !== 'AMC Credit' || !Number.isSafeInteger(e.amcCredit.amount) ||
      e.amcCredit.amount < 1 || e.amcCredit.amount > g.maxCredits || e.currency !== g.currency ||
      (costUnknown ? !g.allowUnknown || e.estimatedAmount !== null :
        !Number.isFinite(e.estimatedAmount) || e.estimatedAmount < 0 || e.estimatedAmount > g.maxSupplierAmount)) {
    return deny('cli_delegation_scope_changed', 409);
  }
  return costUnknown;
}
