import { createHmac } from "node:crypto";
import { z } from "zod";
import { withCRMIdentity } from "../../lib/auth/route";
import { crmMemberContext } from "../../lib/auth/context";
import { requireApiAccess } from "../../lib/crm-access";
import { isSameOriginRequest } from "../../lib/google-calendar/config";
import { getSupabaseAdmin, getSupabaseServiceClient } from "../../lib/supabase/server";
import { prepareGmailSender, sendPreparedGmailMessage, gmailMessageHtml, gmailSignatureHtmlToText, gmailSignatureLinks, GmailSendError, GmailAuthorizationRequiredError, GmailNotEnabledError, GmailSignatureAuthorizationRequiredError } from "../../lib/google-gmail/service";
import { checkTemplate, renderReview, ReviewError, reviewMessage } from "../../lib/reviews";
import { BROKER_LABELS } from "../../data/contact-types";
import { BUSINESS_BROKERS } from "../../lib/workspace";

const draft = z.object({ subject:z.string().max(250), message:z.string().max(10000) });
const target = draft.extend({ broker:z.enum(BUSINESS_BROKERS), contactId:z.uuid(), version:z.uuid(), email:z.string() });
const payload = z.discriminatedUnion("action",[
  z.object({action:z.literal("load")}),
  z.object({action:z.literal("sample"),broker:z.enum(BUSINESS_BROKERS),version:z.uuid()}),
  draft.extend({action:z.literal("save"),url:z.string().trim().max(512),version:z.uuid().nullable()}),
  z.object({action:z.literal("last"),contactId:z.uuid()}),
  target.extend({action:z.literal("preview")}),
  target.extend({action:z.literal("send"),confirmed:z.literal(true), consent:z.literal(true).optional(), repeat:z.boolean(),
    attempt:z.uuid(), expires:z.number().int(), proof:z.string().length(64)})
]);
const stale = "Les informations ont changé. Actualisez et prévisualisez de nouveau.";
const uncertain = "Envoi incertain. Vérifiez les messages envoyés dans Gmail avant toute autre action.";
function reply(data:unknown,status=200) {
  return Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
}

class RenewalRequired extends ReviewError {}

async function prepareReview(broker:typeof BUSINESS_BROKERS[number],url:string, rendered:ReturnType<typeof renderReview>) {
  const sender = await prepareGmailSender(broker,"default").catch(error=>{
    if (error instanceof GmailSignatureAuthorizationRequiredError || error instanceof GmailNotEnabledError ||
        (error instanceof Error && error.message.includes("invalid_grant")))
      throw new RenewalRequired(`Connexion Gmail à renouveler pour ${BROKER_LABELS[broker]}.`);
    throw new ReviewError("Impossible de vérifier l’expéditeur Gmail. Réessayez plus tard.");
  });
  const {signature="",sendAsEmail,displayName} = sender.identity;
  if (sender.connection.broker !== broker || !(gmailSignatureHtmlToText(signature) || /<img\b/i.test(signature)))
    throw new ReviewError("Vérifiez la signature de l’expéditeur par défaut dans Gmail.");
  const message = reviewMessage(rendered.message,url,gmailSignatureLinks(signature));
  if (!message) throw new ReviewError("Complétez votre message avant de prévisualiser.");
  const mail = {...rendered,message};
  const view = {from:sendAsEmail,displayName,url,subject:mail.subject,html:gmailMessageHtml(message,sender.identity,url)};
  return {sender,mail,view};
}

async function handle(request:Request) {
  const access = await requireApiAccess();
  if (access.response) return access.response;
  const member = crmMemberContext.getStore();
  if (!member || !isSameOriginRequest(request)) return reply({error:"Connexion individuelle requise."},403);
  const parsed = payload.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return reply({error:"Demande invalide."},400);
  const input = parsed.data;
  if ("broker" in input && !member.brokers.includes(input.broker)) return reply({error:"Expéditeur non autorisé."},403);

  // Contacts always use the member's RLS scope. The private ledger is server-only.
  const db = getSupabaseServiceClient();
  const templates = () => db.from("google_review_template");
  const requests = () => db.from("google_review_requests");
  if (input.action === "save") {
    const {subject,message,url,version} = input;
    checkTemplate({subject,message,url});
    const row = {subject,message,url,version:crypto.randomUUID(),updated_by:member.memberId,updated_at:new Date().toISOString()};
    const query = version ? templates().update(row).eq("version",version) : templates().insert(row);
    const saved = await query.select("version").maybeSingle();
    if (saved.error || !saved.data) throw new ReviewError("Enregistrement impossible. Rechargez le modèle.");
    return reply({subject,message,url,version:row.version});
  }
  const current = await templates().select("subject,message,url,version").maybeSingle().throwOnError();
  // Preview the saved template without a contact, recipient, reservation or signed send proof.
  if (input.action === "sample") {
    if (!current.data || current.data.version !== input.version) throw new ReviewError(stale);
    const mail = renderReview(current.data,{firstName:"Marie-Lou",lastName:"Exemple",email:"preview@example.invalid"});
    const {view} = await prepareReview(input.broker,current.data.url,mail);
    return reply({sample:true,...view});
  }
  if (input.action === "load") {
    const {data} = await requests().select("contact_id,sender_broker,created_at,sent_at,status")
      .order("created_at",{ascending:false}).limit(30).throwOnError();
    if (!data.length) return reply({template:current.data,history:[]});
    const visible = await getSupabaseAdmin().from("contacts").select("id").in("id",data.map(r=>r.contact_id)).throwOnError();
    const ids = new Set(visible.data.map(r=>r.id));
    return reply({template:current.data,history:data.filter(r=>ids.has(r.contact_id))});
  }
  const {data:contact} = await getSupabaseAdmin().from("contacts").select("id,first_name,last_name,email,status,client_type,updated_at")
    .eq("id",input.contactId).maybeSingle().throwOnError();
  if (!contact) throw new ReviewError("Contact inaccessible.");
  const {data:last} = await requests().select("id,sent_at").eq("contact_id",contact.id).eq("status","sent")
    .order("sent_at",{ascending:false}).limit(1).maybeSingle().throwOnError();
  if (input.action === "last") return reply({date:last?.sent_at ?? null});
  if (contact.status !== "active") throw new ReviewError("Contact inactif.");
  if (contact.client_type === "buyer" && /vente de votre propriété/i.test(input.message))
    throw new ReviewError("Ce contact est acheteur. Adaptez le passage sur la vente avant de prévisualiser.");
  if (!current.data || current.data.version !== input.version || contact.email !== input.email) throw new ReviewError(stale);
  const {url} = current.data;
  const rendered = renderReview({...current.data,subject:input.subject,message:input.message},
    {firstName:contact.first_name,lastName:contact.last_name,email:contact.email});
  const {sender,mail,view} = await prepareReview(input.broker,url,rendered);
  const preview = {
    ...mail, ...view, name:[contact.first_name,contact.last_name].filter(Boolean).join(" "),
    recent:Boolean(last && Date.now()-Date.parse(last.sent_at)<30*86400000),
    attempt:input.action==="preview" ? crypto.randomUUID() : input.attempt,
    expires:input.action==="preview" ? Date.now()+600000 : input.expires
  };
  const proof = createHmac("sha256",process.env.GOOGLE_OAUTH_STATE_SECRET!)
    .update(JSON.stringify(["manual-review-v1",member.memberId,input.broker,contact.id,contact.updated_at,
      input.version,last?.id,sender.identity.replyToAddress,sender.identity.displayName,preview])).digest("hex");
  if (input.action==="preview") return reply({...preview,proof});
  if (input.proof!==proof || Date.now()>=input.expires || (preview.recent && !input.repeat)) throw new ReviewError(stale);

  const claim = await db.rpc("reserve_google_review",{p_id:input.attempt,p_contact:contact.id,p_updated:contact.updated_at,
    p_version:input.version,p_previous:last?.id ?? null,p_sender:input.broker,p_actor:member.memberId}).throwOnError();
  if (claim.data!==true) throw new ReviewError("Demande déjà traitée, incertaine ou modifiée. Vérifiez l’historique.");
  let result;
  try {
    result = await sendPreparedGmailMessage(sender,mail,url);
  } catch (error) {
    const rejected = error instanceof GmailSendError || error instanceof GmailAuthorizationRequiredError;
    await requests().update({status:rejected?"failed":"uncertain"}).eq("id",input.attempt);
    throw new ReviewError(rejected?"Envoi refusé. Vérifiez Gmail dans Paramètres.":uncertain);
  }
  const saved = await requests().update({status:"sent",sent_at:new Date().toISOString(),gmail_message_id:result.id})
    .eq("id",input.attempt).select("id").single();
  if (saved.error) throw new ReviewError(uncertain);
  return reply({sent:true});
}

export const POST = withCRMIdentity(async (request:Request)=>{
  try { return await handle(request); }
  catch (error) {
    if (error instanceof RenewalRequired) return reply({error:error.message,renew:true},409);
    return error instanceof ReviewError ? reply({error:error.message},409) : reply({error:"Service indisponible. Vérifiez l’historique."},503);
  }
});
