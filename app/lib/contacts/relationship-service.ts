import { getSupabaseAdmin } from "../supabase/server";
import { relationshipContactFromRow, type RelationshipData, type SpouseRelationship } from "./relationships";

const summaryColumns = "id,first_name,last_name,broker,civic_number,address,apartment,city,province,postal_code,country,updated_at";
export async function getContactRelationship(contactId: string): Promise<RelationshipData> {
 const client = getSupabaseAdmin(); // Request-scoped identity and RLS, never service-role escalation.
 const own = await client.from("contacts").select(summaryColumns).eq("id", contactId).single();
 if (own.error || !own.data) throw new Error("RELATIONSHIP_FORBIDDEN");
 const links = await client.from("contact_relationships").select("id,contact_a_id,contact_b_id,status,updated_at,created_at,ended_at,shared_address")
   .or(`contact_a_id.eq.${contactId},contact_b_id.eq.${contactId}`).order("created_at", { ascending: false });
 if (links.error) throw links.error;
 const relationship = (links.data ?? []).find(r => r.status === "active") as SpouseRelationship | undefined;
 let spouse = null;
 if (relationship) {
   const otherId = relationship.contact_a_id === contactId ? relationship.contact_b_id : relationship.contact_a_id;
   const other = await client.from("contacts").select(summaryColumns).eq("id", otherId).single();
   if (other.error || !other.data) throw new Error("RELATIONSHIP_FORBIDDEN");
   spouse = relationshipContactFromRow(other.data);
 }
 return { relationship: relationship ?? null, contact: relationshipContactFromRow(own.data), spouse,
   history: (links.data ?? []).map(r => ({ id: r.id, created_at: r.created_at, ended_at: r.ended_at })) };
}
export async function contactRelationshipCommand(contactId: string, action: string, payload: Record<string, unknown>) {
 const { data, error } = await getSupabaseAdmin().rpc("contact_relationship_command", { p_contact_id: contactId, p_action: action, p_payload: payload });
 if (error) throw error;
 return data;
}
