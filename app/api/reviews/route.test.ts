import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderReview } from "../../lib/reviews";
import { POST } from "./route";

const m = vi.hoisted(()=>({send:vi.fn(),prepare:vi.fn(),reserve:vi.fn(),from:vi.fn(),access:vi.fn()}));
vi.mock("../../lib/auth/route",()=>({withCRMIdentity:(handler:unknown)=>handler}));
vi.mock("../../lib/auth/context",()=>({crmMemberContext:{getStore:()=>({memberId:"actor",brokers:["france"]})}}));
vi.mock("../../lib/crm-access",()=>({requireApiAccess:m.access}));
vi.mock("../../lib/supabase/server",()=>({getSupabaseAdmin:()=>m,getSupabaseServiceClient:()=>({...m,rpc:m.reserve})}));
vi.mock("../../lib/google-gmail/service",async importOriginal=>({
  ...await importOriginal<typeof import("../../lib/google-gmail/service")>(),
  prepareGmailSender:m.prepare,sendPreparedGmailMessage:m.send
}));
const email="qa@example.invalid";
const contactId=crypto.randomUUID();
const template={subject:"Avis",message:"Bonjour {{firstName}} {{lastName}}",version:crypto.randomUUID(),url:"https://g.page/r/abc/review"};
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
  expect(()=>renderReview({...template,url},{firstName:"Émilie",email})).not.toThrow();
});
it.each([
  "https://evil.google.com/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com.evil.test/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com/search?url=https://evil.test&q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3",
  "https://www.google.com/search?q=test&ludocid=14746016105665290039#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,4",
])("rejects invalid or unsafe Google review link %s",url=>{
  expect(()=>renderReview({...template,url},{firstName:"Émilie",email})).toThrow();
});
