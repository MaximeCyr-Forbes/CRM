import { randomUUID } from "node:crypto";
import { getSupabaseAdmin, getSupabaseServiceClient } from "../supabase/server";
import { deleteCalendarEventForContact, syncContactFollowUp, queueContactBirthdays, queueContactMortgageRenewals } from "../google-calendar/service";
import type { CalendarBroker, CalendarSyncResult } from "../../data/calendar-types";

/** Only obsolete IDs captured atomically by the merge RPC are eligible for cleanup. */
export async function reconcileContactMerge(contactId: string): Promise<CalendarSyncResult | null> {
  const scoped = getSupabaseAdmin();
  const visible = await scoped.from("contacts").select("id").eq("id", contactId).single();
  if (visible.error || !visible.data) throw new Error("Contact inaccessible.");
  const db = getSupabaseServiceClient();
  const pending = await db.from("contact_merge_reconciliations").select("*").eq("contact_id", contactId).maybeSingle();
  if (pending.error) throw pending.error;
  if (!pending.data || pending.data.state === "synced") return null;
  const token = randomUUID();
  const now = new Date().toISOString();
  const claim = await db.from("contact_merge_reconciliations").update({ state: "running", lease_token: token,
    lease_until: new Date(Date.now() + 600_000).toISOString(), updated_at: now })
    .eq("contact_id", contactId).neq("state", "synced").or(`lease_until.is.null,lease_until.lt.${now}`).select("events").maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return { status: "pending", message: "Fusion enregistrée · réconciliation Google en cours." };
  try {
    const seen = new Set<string>();
    for (const event of claim.data.events as Array<{ eventId: string; broker: CalendarBroker | null; calendarId: string | null }>) {
      if (!event.broker || !event.calendarId) throw new Error("Métadonnées de l’ancien événement manquantes.");
      const key = `${event.broker}/${event.calendarId}/${event.eventId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await deleteCalendarEventForContact({ googleCalendarEventId: event.eventId, googleCalendarEventBroker: event.broker }, event.calendarId);
    }
    // Queue the existing birthday/mortgage workers; do not create a second calendar implementation.
    await queueContactBirthdays(contactId);
    await queueContactMortgageRenewals(contactId);
    const sync = await syncContactFollowUp(contactId);
    const saved = sync.status === "synced"
      ? await db.from("contact_merge_reconciliations").delete().eq("contact_id", contactId).eq("lease_token", token)
      : await db.from("contact_merge_reconciliations").update({ state: "error", lease_token: null, lease_until: null,
        updated_at: new Date().toISOString() }).eq("contact_id", contactId).eq("lease_token", token);
    if (saved.error) throw saved.error;
    return sync;
  } catch {
    const message = "Fusion enregistrée · réconciliation Google à réessayer.";
    await db.from("contact_merge_reconciliations").update({ state: "error", lease_token: null, lease_until: null,
      updated_at: new Date().toISOString() }).eq("contact_id", contactId).eq("lease_token", token);
    await scoped.from("contacts").update({ google_calendar_sync_status: "error", google_calendar_last_error: message }).eq("id", contactId);
    return { status: "error", message };
  }
}
