import { authenticateRequest } from "@/lib/auth-v2";
import { videoAssistant } from "@/lib/video-assistant/runtime";
import { CliApprovalError, matchCliReceipt, validateCliReceipt } from "@/lib/video-assistant/cli-approval";

import { matchDelegatedSeedance, validateDelegatedSeedance } from "@/lib/video-assistant/delegated-seedance";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
const headers = { "cache-control": "no-store" };
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const key = process.env.AMC_CLI_GENERATION_APPROVAL_PUBLIC_KEY;
    const enabledUser = process.env.AMC_CLI_GENERATION_APPROVAL_USER_ID;
    const p = await authenticateRequest(request);
    if (!p || p.source !== "api_key") return Response.json({ error: "personal_api_key_required" }, { status: 401, headers });
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new CliApprovalError("invalid_content_type", 415);
    }
    // Bound the stream while reading, independent of client-supplied Content-Length.
    const reader = request.body?.getReader();
    if (!reader) throw new CliApprovalError("invalid_approval_body", 400);
    let size = 0;
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 6000) { await reader.cancel(); throw new CliApprovalError("approval_body_too_large", 413); }
      parts.push(value);
    }
    let body: any;
    try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); }
    catch { throw new CliApprovalError("invalid_approval_body", 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new CliApprovalError("invalid_approval_body", 400);
    }
    const actor = { userId: p.userId, authVersion: p.authVersion };
    const { id } = await params;
    if (Object.keys(body).join(",") === "delegated" && body.delegated === true) {
      const now = () => Math.floor(Date.now() / 1000);
      const grant = validateDelegatedSeedance(process.env.AMC_DELEGATED_SEEDANCE_GRANT, p, id, now());
      const preview = await videoAssistant.preview(actor, id);
      const acknowledgeUnknown = matchDelegatedSeedance(grant, preview, now());
      return Response.json(await videoAssistant.confirm(actor, id, acknowledgeUnknown, "generation", grant.id), { headers });
    }
    if (Object.keys(body).join(",") !== "receipt") throw new CliApprovalError("invalid_approval_body", 400);
    if (!key || !enabledUser) return Response.json({ error: "cli_approval_not_configured" }, { status: 503, headers });
    if (p.userId !== enabledUser) throw new CliApprovalError("cli_approval_not_available_for_user", 403);
    const receipt = validateCliReceipt(body.receipt, key, actor.userId, actor.authVersion, id, Math.floor(Date.now() / 1000));
    const preview = await videoAssistant.preview(actor, id);
    matchCliReceipt(receipt, preview);
    if (receipt.exp <= Math.floor(Date.now() / 1000)) throw new CliApprovalError("approval_receipt_expired", 403);
    return Response.json(await videoAssistant.confirm(actor, id, receipt.allowUnknown, "generation"), { headers });
  } catch (error) {
    if (error instanceof CliApprovalError) return Response.json({ error: error.code }, { status: error.status, headers });
    const status = (error as { status?: number })?.status;
    const code = error instanceof Error && /^video_[a-z_]+$/.test(error.message) ? error.message : "cli_approval_failed";
    return Response.json({ error: code }, { status: status && status >= 400 && status <= 599 ? status : 503, headers });
  }
}
