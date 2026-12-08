import { z } from "zod";
import { withCRMIdentity } from "../../../lib/auth/route";
import { crmMemberContext } from "../../../lib/auth/context";
import { supabaseRequestContext } from "../../../lib/supabase/request-context";
import { requireApiAccess } from "../../../lib/crm-access";
import { isSameOriginRequest } from "../../../lib/google-calendar/config";
import { preparePostalPlan } from "../../../lib/postal-households-server";
import { generateLabelsPDF } from "../../../lib/postal-labels-pdf";
import { MAX_LABELS, POSTAL_PRIMARY_ONLY } from "../../../lib/postal-labels";

export const dynamic = "force-dynamic";
const input = z.object({
  action: z.enum(["prepare", "generate"]), ids: z.array(z.string().uuid()).max(MAX_LABELS),
  addresses: z.record(z.string().uuid(), z.string().max(100)).default({}),
  decisions: z.record(z.string().uuid(), z.object({ mode: z.enum(["confirm", "first", "second", "separate", "exclude"]), version: z.string().max(60_000) }).strict()).default({}),
  copies: z.number().int().min(1).max(30).default(1), start: z.number().int().min(1).max(30).default(1),
  token: z.string().regex(/^[a-f0-9]{64}$/).optional(), confirmedCount: z.number().int().min(0).optional(),
}).strict();
const headers = { "Cache-Control": "private, no-store" };
async function POSTHandler(request: Request) {
  const access = await requireApiAccess(); if (access.response) return access.response;
  // Printing joint identities requires authenticated, RLS-scoped business access.
  if (!crmMemberContext.getStore() || !supabaseRequestContext.getStore()) return Response.json({ error: "Une connexion individuelle au CRM est requise." }, { status: 403, headers });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Origine refusée." }, { status: 403, headers });
  const raw = await request.text();
  if (raw.length > 4_000_000) return Response.json({ error: "Sélection trop volumineuse." }, { status: 413, headers });
  let body: z.infer<typeof input>;
  try { body = input.parse(JSON.parse(raw)); }
  catch { return Response.json({ error: "Options d’impression invalides." }, { status: 400, headers }); }
  try {
    const plan = await preparePostalPlan(body);
    if (body.action === "prepare") return Response.json(plan, { headers });
    if (body.token !== plan.token) return Response.json({ error: "Les destinataires ont changé. Actualisez l’aperçu et confirmez à nouveau les adresses." }, { status: 409, headers });
    const count = plan.recipients.length * body.copies;
    if (plan.pending || !count || count > MAX_LABELS || ((count >= 200 || plan.selectedCount >= 200) && body.confirmedCount !== count)) {
      return Response.json({ error: "Vérifiez les adresses, le nombre d’étiquettes et les confirmations avant génération." }, { status: 409, headers });
    }
    const bytes = await generateLabelsPDF(plan.recipients, body.copies, body.start);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="etiquettes-basics-31341.pdf"' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === POSTAL_PRIMARY_ONLY) return Response.json({ error: message }, { status: 400, headers });
    if (message === "POSTAL_FORBIDDEN") return Response.json({ error: "Un ou plusieurs contacts ne sont plus accessibles. Actualisez la sélection." }, { status: 403, headers });
    return Response.json({ error: "Préparation impossible. Vérifiez les adresses et actualisez la sélection." }, { status: 409, headers });
  }
}
export const POST = withCRMIdentity(POSTHandler);
