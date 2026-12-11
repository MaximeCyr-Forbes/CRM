import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("réserve une seule demande par contact même avec deux aperçus et refuse les clients directs",async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table contacts(id uuid, updated_at timestamptz,status text);
      insert into contacts values(gen_random_uuid(),now(),'active');`);
    await db.exec(readFileSync("supabase/migrations/20261211203308_manual_google_reviews.sql","utf8"));
    await db.exec("insert into google_review_template(subject,message,url,updated_by) values ('test','test','test',gen_random_uuid())");
    const reserve=()=>db.query("select reserve_google_review(gen_random_uuid(),id,contacts.updated_at,version,null,'france',updated_by) ok from contacts,google_review_template");
    expect((await Promise.all([reserve(),reserve()])).map(r=>r.rows[0])).toEqual([{ok:true},{ok:false}]);
    await db.exec("update google_review_requests set status='uncertain'");
    expect((await reserve()).rows[0]).toEqual({ok:false});
    await db.exec("update google_review_requests set status='sent',sent_at=now(),gmail_message_id='mock'");
    expect((await reserve()).rows[0]).toEqual({ok:false});
    await db.exec("set role authenticated");
    await expect(db.query("select * from google_review_requests")).rejects.toThrow(/permission denied/);
  } finally {await db.close();}
},30000);
