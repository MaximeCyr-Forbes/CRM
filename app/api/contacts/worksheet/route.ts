import { z } from "zod";
import { withCRMIdentity } from "../../../lib/auth/route";
import { crmMemberContext } from "../../../lib/auth/context";
import { supabaseRequestContext } from "../../../lib/supabase/request-context";
import { requireApiAccess } from "../../../lib/crm-access";
import { isSameOriginRequest } from "../../../lib/google-calendar/config";
import { prepareWorksheet } from "../../../lib/contact-worksheet-server";
import { generateWorksheetPDF } from "../../../lib/contact-worksheet-pdf";

export const dynamic = "force-dynamic";
const schema = z.object({ action: z.enum(["prepare", "generate"]), mode: z.enum(["selected", "filtered", "all"]), ids: z.array(z.string().uuid()).max(10000).default([]), token: z.string().regex(/^[a-f0-9]{64}$/).optional(), confirmedCount: z.number().int().min(1).optional() }).strict();
const headers = { "Cache-Control": "private, no-store" };
async function handler(request: Request) {
  const access = await requireApiAccess(); if (access.response) return access.response;
  if (!crmMemberContext.getStore() || !supabaseRequestContext.getStore() || !isSameOriginRequest(request)) return Response.json({ error: "Accès refusé." }, { status: 403, headers });
  let input: z.infer<typeof schema>;
  try { const raw = await request.text(); if (raw.length > 500000) throw new Error(); input = schema.parse(JSON.parse(raw)); }
  catch { return Response.json({ error: "Sélection invalide." }, { status: 400, headers }); }
  try {
    const plan = await prepareWorksheet(input);
    if (input.action === "prepare") return Response.json({ count: plan.count, token: plan.token }, { headers });
    if (plan.token !== input.token || input.confirmedCount !== plan.count || !plan.count) return Response.json({ error: "Les contacts ont changé. Actualisez la préparation et confirmez le nombre." }, { status: 409, headers });
    const bytes = await generateWorksheetPDF(plan.entries);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="selection-postale-contacts.pdf"' } });
  } catch (error) {
    const forbidden = error instanceof Error && error.message === "WORKSHEET_FORBIDDEN";
    return Response.json({ error: forbidden ? "Un contact n’est plus accessible. Actualisez votre sélection." : "Préparation impossible. Vérifiez la sélection et réessayez." }, { status: forbidden ? 403 : 409, headers });
  }
}
export const POST = withCRMIdentity(handler);
