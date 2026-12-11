import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderReview } from "../../lib/reviews";
import { buildGmailRawMessage } from "../../lib/google-gmail/service";
import { POST } from "./route";

const m = vi.hoisted(()=>({send:vi.fn(),prepare:vi.fn(),reserve:vi.fn(),from:vi.fn(),access:vi.fn()}));
vi.mock("../../lib/auth/route",()=>({withCRMIdentity:(handler:unknown)=>handler}));
vi.mock("../../lib/auth/context",()=>({crmMemberContext:{getStore:()=>({memberId:"actor",brokers:["france","sandrine"]})}}));
vi.mock("../../lib/crm-access",()=>({requireApiAccess:m.access}));
vi.mock("../../lib/supabase/server",()=>({getSupabaseAdmin:()=>m,getSupabaseServiceClient:()=>({...m,rpc:m.reserve})}));
vi.mock("../../lib/google-gmail/service",async importOriginal=>({
  ...await importOriginal<typeof import("../../lib/google-gmail/service")>(),
  prepareGmailSender:m.prepare,sendPreparedGmailMessage:m.send
}));
const email="qa@example.invalid";
const contactId=crypto.randomUUID();
const template={subject:"Avis",message:"Bonjour {{firstName}} {{lastName}}",version:crypto.randomUUID(),url:"https://search.google.com/local/writereview?placeid=ChIJX19CbPgvyUwRN19eNoVfpMw"};
const target={subject:template.subject,message:template.message,broker:"france",contactId,email,version:template.version};
const sender={identity:{sendAsEmail:email,signature:"<b>Signature</b>"},connection:{broker:"france",google_account_email:email}};
const rows:Record<string,unknown>={};
const update=vi.fn();
function post(body:object,origin="https://crm.test"){
  return POST(new Request("https://crm.test/api/reviews",{method:"POST",headers:{origin},body:JSON.stringify(body)}));
}
async function confirmation(){
  const result=await post({...target,action:"preview"});
  expect(result.status).toBe(200);
  return {...await result.json(),...target,action:"send",confirmed:true,consent:true,repeat:false};
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv("GOOGLE_OAUTH_STATE_SECRET","mock-only");
  vi.stubEnv("NEXT_PUBLIC_APP_URL","https://crm.test");
  vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("Network forbidden");}));
  rows.contacts={id:contactId,first_name:"Test",last_name:"Exemple",status:"active",email};
  rows.google_review_template=template;
  rows.google_review_requests=null;
  m.from.mockImplementation((table:string)=>{
    const chain={select:()=>chain,eq:()=>chain,order:()=>chain,limit:()=>chain,maybeSingle:()=>chain,
      update:(v:unknown)=>{update(v);return chain;},single:()=>({error:null}),throwOnError:()=>({data:rows[table]})};
    return chain;
  });
  m.access.mockResolvedValue({response:null});
  m.prepare.mockResolvedValue(sender);
  let reserved=false;
  m.reserve.mockImplementation(()=>({throwOnError:()=>{const data=!reserved;reserved=true;return {data};}}));
  m.send.mockResolvedValue({id:"mock"});
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it.each(["","http://g.page/r/abc/review","https://google.com/search?q=avis","https://g.page/r/abc/review?next=foo"])("refuse %s",url=>{
  expect(()=>renderReview({...template,url},{email})).toThrow();
});
it("refuse prénom absent, variable inconnue et destinataires multiples",()=>{
  expect(()=>renderReview(template,{email})).toThrow("Prénom");
  expect(()=>renderReview({...template,message:"{{email}}"},{email})).toThrow("Variable");
  expect(()=>renderReview({...template,message:"Texte"},{email:email+","+email})).toThrow();
});
it("refuse les origines et expéditeurs non autorisés",async()=>{
  expect((await post({action:"load"},"https://other.invalid")).status).toBe(403);
  expect((await post({...target,broker:"maxime",action:"preview"})).status).toBe(403);
  expect(m.prepare).not.toHaveBeenCalled();
});
it("bloque le modèle absent",async()=>{
  rows.google_review_template=null;
  expect((await post({...target,action:"preview"})).status).toBe(409);
  expect(m.prepare).not.toHaveBeenCalled();
});
it("bloque Gmail indisponible ou sans signature",async()=>{
  m.prepare.mockRejectedValueOnce(Error()).mockResolvedValueOnce({...sender,identity:{sendAsEmail:email}});
  for(let i=0;i<2;i++) expect((await post({...target,action:"preview"})).status).toBe(409);
  expect(m.send).not.toHaveBeenCalled();
});
const official = {"subject":"Votre expérience avec l’Équipe Forbes ⭐","message":"Bonjour {{firstName}},\n\nCe fut un réel plaisir de vous accompagner dans la vente de votre propriété!\n\nNous vous invitons à prendre quelques instants pour partager votre expérience sur Google en cliquant sur le lien dans notre signature ci-dessous.\n\nVotre évaluation en étoiles, accompagnée de quelques mots, contribue grandement à notre visibilité et fait une réelle différence pour notre équipe.\n\nMerci encore pour votre confiance et au plaisir de vous accompagner à nouveau!","url":"https://www.google.com/search?hl=fr-CA&gl=ca&q=%C3%89quipe+Forbes+Team+courtiers+immobiliers,+479+Bd+Arthur-Sauv%C3%A9,+Saint-Eustache,+QC+J7P+2B3&ludocid=14746016105665290039&lsig=AB86z5UAof5pR2Vue39MdqrPsg9u&utm_source=chatgpt.com&sec_src=gmail#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3"};
it("conserve le texte officiel et le lien unique dans les deux parties MIME",async()=>{
  rows.google_review_template={...official,version:template.version};
  const draft={...target,...official,broker:"sandrine"};
  const identity={...sender.identity,sendAsEmail:"sandrine@example.invalid"};
  const selected={identity,connection:{broker:"sandrine",google_account_email:identity.sendAsEmail}};
  m.prepare.mockResolvedValue(selected);
  const result=await post({...draft,action:"preview"});
  const preview=await result.json();
  expect(result.status).toBe(200);
  expect(m.send).not.toHaveBeenCalled();
  expect(preview.message).toBe(official.message.replace("{{firstName}}","Test").replace(" dans notre signature","")+"\n\n"+official.url);
  expect(preview.html).toContain('href="'+official.url.replaceAll("&","&amp;")+'"');
  expect(preview.html).toMatch(/le lien ci-<a [^>]+>dessous<\/a>\.<br><br>Votre évaluation/);
  expect(preview.html).not.toContain("Donner un avis Google");
  expect(preview.html.split("#lrd=")).toHaveLength(2);
  expect(preview.html.match(/Signature/g)).toHaveLength(1);
  expect(preview.html).not.toContain("{{");
  const mime=Buffer.from(buildGmailRawMessage(preview,identity,"boundary",official.url),"base64url").toString();
  const parts=mime.split("Content-Transfer-Encoding: base64\r\n\r\n").slice(1)
    .map(s=>Buffer.from(s.split("--boundary")[0],"base64").toString());
  expect(parts[0].split(official.url)).toHaveLength(2);
  expect(parts[1]).toBe(preview.html);
  const response=await post({...preview,...draft,action:"send",confirmed:true,consent:true,repeat:false});
  expect(response.status).toBe(200);
  expect(m.prepare).toHaveBeenCalledWith("sandrine","default");
  expect(m.send).toHaveBeenCalledWith(selected,{subject:official.subject,message:preview.message,to:email},official.url);
});
it("bloque le texte vendeur pour un acheteur et accepte un ajustement ponctuel",async()=>{
  rows.contacts={...rows.contacts as object,client_type:"buyer"};
  const input={...target,...official,action:"preview"};
  expect((await post(input)).status).toBe(409);
  expect((await post({...input,message:"Bonjour {{firstName}}"})).status).toBe(200);
});
it("refuse les liens en double ou pointant vers une autre fiche",()=>{
  const contact={firstName:"Marie-Lou",email};
  const config={...official,version:null};
  expect(renderReview(config,contact).message).toContain("Bonjour Marie-Lou,");
  expect(()=>renderReview({...config,message:"{{googleReviewUrl}} {{googleReviewUrl}}"},contact)).toThrow();
  for (const url of [official.url.replace("cca45","bbb45"),official.url.replace("14746","99999"),
    official.url.replace("#","&q=extra#"),official.url.replace("#","&continue=https://evil.test#")])
    expect(()=>renderReview({...config,url},contact)).toThrow();
});
it("prévisualise sans réserver ni envoyer et signe une seule fois",async()=>{
  const preview=await confirmation();
  expect(preview.html.match(/Signature/g)).toHaveLength(1);
  expect(preview.html).toContain("Bonjour Test Exemple");
  expect(preview.html).toContain(template.url);
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});
it("refuse tout changement après aperçu",async()=>{
  const input=await confirmation();
  for(const change of [{message:"autre"},{consent:false},{confirmed:false},{attempt:crypto.randomUUID()}])
    expect((await post({...input,...change})).ok).toBe(false);
  rows.contacts={...rows.contacts as object,email:"new@example.invalid"};
  expect((await post(input)).status).toBe(409);
  rows.contacts={...rows.contacts as object,email};
  rows.google_review_template={...template,version:crypto.randomUUID()};
  expect((await post(input)).status).toBe(409);
  expect(m.send).not.toHaveBeenCalled();
});
it("deux confirmations simultanées ne transmettent qu’une fois",async()=>{
  const input=await confirmation();
  const results=await Promise.all([post(input),post(input)]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(m.send).toHaveBeenCalledTimes(1);
});
it("ne réessaie pas un timeout",async()=>{
  m.send.mockRejectedValueOnce(Error("timeout"));
  const input=await confirmation();
  expect((await post(input)).status).toBe(409);
  expect(update).toHaveBeenCalledWith({status:"uncertain"});
  await post(input);
  expect(m.send).toHaveBeenCalledTimes(1);
});
it("demande une confirmation renforcée",async()=>{
  rows.google_review_requests={id:"previous",sent_at:new Date().toISOString()};
  const input=await confirmation();
  expect((await post(input)).status).toBe(409);
  expect((await post({...input,repeat:true})).status).toBe(200);
});

it("accepts the team's Google review link without an external redirect",()=>{
  const googleUrl = "https://www.google.com/search?hl=fr-CA&gl=ca&q=%C3%89quipe+Forbes+Team+courtiers+immobiliers%2C+479+Bd+Arthur-Sauv%C3%A9%2C+Saint-Eustache%2C+QC+J7P+2B3&ludocid=14746016105665290039&lsig=AB86z5UAof5pR2Vue39MdqrPsg9u&utm_source=chatgpt.com&sec_src=gmail#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3";
  const rendered = renderReview({...template,url:googleUrl,subject:"Votre expérience avec l’Équipe Forbes ⭐",message:"Bonjour {{firstName}},\\nVotre avis : {{googleReviewUrl}}"}, {firstName:"Émilie",lastName:"Exemple",email});
  expect(rendered.message).toContain("Bonjour Émilie");
  expect(rendered.message).toContain(googleUrl);
  expect(m.send).not.toHaveBeenCalled();
});
it.each([
  "https://www.google.com/search?hl=fr-CA&q=Entreprise&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
])("accepts Google review anchors %s",url=>{
  expect(()=>renderReview({...template,url},{firstName:"Émilie",lastName:"Exemple",email})).not.toThrow();
});
it.each([
  "https://evil.google.com/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com.evil.test/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com/search?url=https://evil.test&q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,4",
])("rejects invalid or unsafe Google review link %s",url=>{
  expect(()=>renderReview({...template,url},{firstName:"Émilie",lastName:"Exemple",email})).toThrow("lien Google Avis");
});
it("conserve intégralement l’invitation Gmail, le logo et le tableau dans l’aperçu et le MIME",async()=>{
  rows.google_review_template={...official,version:template.version};
  const base='<table><tr><td><img src="https://example.invalid/logo" alt="Logo"><b>Signature</b><a href="https://example.invalid">Site</a></td></tr></table>';
  const signature=base+'<a href="'+official.url.replace("&sec_src=gmail","").replaceAll("&","&amp;")+'">Invitation</a>';
  const account={...sender,identity:{...sender.identity,signature}};
  m.prepare.mockResolvedValue(account);
  const draft={...target,...official};
  const preview=await (await post({...draft,action:"preview"})).json();
  expect(preview.html).toContain(base);
  expect(preview.html.match(/#lrd=/g)).toHaveLength(2);
  expect(preview.html).toContain(signature);
  expect(preview.html).toContain('dans notre signature ci-<a href="'+official.url.replaceAll("&","&amp;")+'" target="_blank" rel="noopener noreferrer">dessous</a>.');
  expect(preview.html).not.toContain("Donner un avis Google");
  const sample=await (await post({action:"sample",broker:"france",version:template.version})).json();
  expect(sample.html).toBe(preview.html.replace("Bonjour Test,", "Bonjour Marie-Lou,"));
  const mime=Buffer.from(buildGmailRawMessage(preview,account.identity,"boundary",official.url),"base64url").toString();
  const [plain,html]=mime.split("Content-Transfer-Encoding: base64\r\n\r\n").slice(1)
    .map(s=>Buffer.from(s.split("--boundary")[0],"base64").toString());
  expect(plain.split("#lrd=")).toHaveLength(2);
  expect(plain).toContain("https://example.invalid");
  expect(html).toBe(preview.html);
  expect((await post({...preview,...draft,action:"send",confirmed:true,consent:true,repeat:false})).status).toBe(200);
  expect(m.send.mock.calls[0][0].identity.signature).toBe(signature);
  expect(account.identity.signature).toBe(signature);
});
it.each([{sendAsEmail:"other@example.invalid"},{signature:"<b>Nouveau</b>"},{replyToAddress:"reply@example.invalid"}])("relit Gmail et refuse la confirmation après changement %o",async change=>{
  const identity={...sender.identity,sendAsEmail:"alias@example.invalid",displayName:"Alias",isDefault:true,verificationStatus:"accepted"};
  m.prepare.mockResolvedValue({...sender,identity});
  const input=await confirmation();
  expect(input.from).toBe(identity.sendAsEmail);
  m.prepare.mockResolvedValue({...sender,identity:{...identity,...change}});
  expect((await post(input)).status).toBe(409);
  const next=await confirmation();
  expect(next.html).toContain(change.signature ?? identity.signature);
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});
it.each(["https://g.page/r/elsewhere/review","https://example.invalid","https://search.google.com/local/writereview?placeid=other"])("bloque un lien ambigu %s",async href=>{
  m.prepare.mockResolvedValue({...sender,identity:{...sender.identity,signature:'<a href="'+href+'">Avis Google</a>'}});
  expect((await post({...target,action:"preview"})).status).toBe(409);
  expect(m.send).not.toHaveBeenCalled();
});
it("distingue un refus OAuth d’une panne réseau",async()=>{
  m.prepare.mockRejectedValueOnce(Error("invalid_grant")).mockRejectedValueOnce(Error("timeout"));
  const sample={action:"sample",broker:"france",version:template.version};
  expect(await (await post(sample)).json()).toEqual({renew:true,error:"Connexion Gmail à renouveler pour France."});
  expect(await (await post(sample)).json()).not.toHaveProperty("renew");
  expect(m.send).not.toHaveBeenCalled();
});
it("aperçu du modèle sans destinataire ni preuve d’envoi",async()=>{
  rows.google_review_template={...official,version:template.version};
  const sample=await (await post({action:"sample",broker:"france",version:template.version})).json();
  expect(sample.html).toContain("Bonjour Marie-Lou,");
  expect(sample.html.match(/Signature/g)).toHaveLength(1);
  expect(sample).not.toHaveProperty("proof");
  expect(sample).not.toHaveProperty("to");
  expect(m.from).toHaveBeenCalledTimes(1);
  expect(m.send).not.toHaveBeenCalled();
});
it("enregistre le modèle sous l’identité authentifiée sans réserver de demande",async()=>{
  const insert=vi.fn((row:object)=>({select:()=>({maybeSingle:()=>({data:row})})}));
  m.from.mockReturnValueOnce({insert});
  const result=await post({action:"save",...official,version:null,updated_by:"other"});
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject(official);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({...official,updated_by:"actor"}));
  expect(m.from).toHaveBeenCalledTimes(1);
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});
