import { withCRMIdentity } from "../../../../lib/auth/route";
import { requireApiAccess } from "../../../../lib/crm-access";
import { isSameOriginRequest } from "../../../../lib/google-calendar/config";
import { contactRelationshipCommand, getContactRelationship } from "../../../../lib/contacts/relationship-service";
import { relationshipMessages } from "../../../../lib/contacts/relationships";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ contactId: string }> };
export function relationshipError(error: unknown) {
 const code = error && typeof error === "object" && "message" in error ? String(error.message) : "";
 return Response.json({ error: relationshipMessages[code] ?? "Le lien conjoint est indisponible. Réessayez après actualisation." }, { status: code === "RELATIONSHIP_FORBIDDEN" ? 403 : 409 });
}
async function GETHandler(_request: Request, context: Context) {
 const access = await requireApiAccess(); if (access.response) return access.response;
 const { contactId } = await context.params;
 if (!uuid.test(contactId)) return Response.json({ error: "Contact invalide." }, { status: 400 });
 try { return Response.json(await getContactRelationship(contactId), { headers: { "Cache-Control": "no-store" } }); }
 catch (error) { return relationshipError(error); }
}
async function POSTHandler(request: Request, context: Context) {
 const access = await requireApiAccess(); if (access.response) return access.response;
 if (!isSameOriginRequest(request)) return Response.json({ error: "Origine refusée." }, { status: 403 });
 const { contactId } = await context.params;
 const body = await request.json().catch(() => null);
 if (!uuid.test(contactId) || !body || !["link", "end", "share", "distinct"].includes(body.action) ||
   Object.keys(body).some(key => !["action", "otherId", "id", "version", "address", "contactVersion", "otherVersion"].includes(key)) ||
   (body.action === "link" ? !uuid.test(body.otherId ?? "") : !uuid.test(body.id ?? ""))) {
   return Response.json({ error: "Lien invalide." }, { status: 400 });
 }
 try { await contactRelationshipCommand(contactId, body.action, body); return Response.json({ saved: true }); }
 catch (error) { return relationshipError(error); }
}
export const GET = withCRMIdentity(GETHandler);
export const POST = withCRMIdentity(POSTHandler);
