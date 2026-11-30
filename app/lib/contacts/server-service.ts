import type {
  ContactBroker,
  ContactUpdate,
  DraftMergeSelection,
  ContactAddressInput,
} from "../../data/contact-types";
import {
  deleteCalendarEventForContact,
  deleteBirthdayEventsForContact,
  deleteMortgageRenewalEventsForContact,
  mapServerContact,
  syncContactFollowUp,
  syncContactMortgageRenewals,
  type ServerContactRow,
} from "../google-calendar/service";
import { getSupabaseAdmin } from "../supabase/server";
import { isAddressHistoryUnavailableError } from "../contact-addresses";
import { reconcileContactMerge } from "./merge-reconciliation";

type ExistingMergeInput = {
  targetId: string;
  sourceId: string;
  values: ContactUpdate;
  followUpSource: "target" | "source" | null;
  mergedByUserId: string | null;
  addresses?: ReadonlyArray<ContactAddressInput>;
  targetVersion: string;
  sourceVersion: string;
  nextFollowUpDate: string | null;
};

function addressRpcPayload(addresses: ReadonlyArray<ContactAddressInput> | undefined) {
  return (addresses ?? []).map((address) => ({
    civic_number: address.civicNumber.trim().normalize("NFC"),
    address: address.address.trim().normalize("NFC"),
    apartment: address.apartment.trim().normalize("NFC"),
    city: address.city.trim().normalize("NFC"),
    province: address.province.trim().normalize("NFC"),
    postal_code: address.postalCode.trim().normalize("NFC"),
    country: address.country.trim().normalize("NFC"),
    is_primary: address.isPrimary,
    label: address.label,
  }));
}

async function getServerContact(id: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("contacts")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data as ServerContactRow;
}

async function withAddressHistory(contact: ReturnType<typeof mapServerContact>) {
  const { data, error } = await getSupabaseAdmin().from("contact_addresses").select("*").eq("contact_id", contact.id).order("is_primary", { ascending: false });
  if (error) {
    if (isAddressHistoryUnavailableError(error)) return contact;
    throw error;
  }
  return {
    ...contact,
    addresses: (data ?? []).map((row) => ({
      id: row.id as string,
      contactId: row.contact_id as string,
      civicNumber: String(row.civic_number ?? ""), address: String(row.address ?? ""), apartment: String(row.apartment ?? ""),
      city: String(row.city ?? ""), province: String(row.province ?? ""), postalCode: String(row.postal_code ?? ""), country: String(row.country ?? ""),
      isPrimary: Boolean(row.is_primary), label: row.label as ContactAddressInput["label"],
      createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    })),
  };
}

export async function mergeExistingContacts(input: ExistingMergeInput) {
  const atomic = await getSupabaseAdmin().rpc("merge_contacts_reliably", {
    p_target_id: input.targetId, p_source_id: input.sourceId,
    p_values: input.values, p_addresses: addressRpcPayload(input.addresses),
    p_target_version: input.targetVersion, p_source_version: input.sourceVersion,
    p_follow_up_date: input.nextFollowUpDate ?? null,
  });
  if (atomic.error) throw atomic.error;
  const merged = mapServerContact((Array.isArray(atomic.data) ? atomic.data[0] : atomic.data) as ServerContactRow);
  // The durable RPC has committed. Google and subsequent reads must never turn that into a failed merge.
  try {
    const sync = await reconcileContactMerge(merged.id);
    return await withAddressHistory(sync?.contact ?? { ...merged,
      googleCalendarSyncStatus: sync?.status ?? merged.googleCalendarSyncStatus,
      googleCalendarLastError: sync?.status === "error" ? sync.message : merged.googleCalendarLastError });
  } catch {
    return { ...merged, googleCalendarSyncStatus: "pending" as const,
      googleCalendarLastError: "Fusion enregistrée · réconciliation Google à réessayer." };
  }
}

export async function mergeDraftIntoContact(
  targetId: string,
  values: DraftMergeSelection,
  incomingDraft: Record<string, unknown>,
  mergedByUserId: string | null,
  addresses?: ReadonlyArray<ContactAddressInput>,
) {
  const target = await getServerContact(targetId);
  const brokerChanged = target.broker !== values.broker;
  const atomic = await getSupabaseAdmin().rpc("merge_draft_into_contact_with_addresses", {
    p_target_id: targetId,
    p_values: values,
    p_addresses: addressRpcPayload(addresses ?? values.addresses),
    p_incoming_draft: incomingDraft,
    p_merged_by_user_id: mergedByUserId,
  });
  if (atomic.error) throw atomic.error;
  const merged = mapServerContact((Array.isArray(atomic.data) ? atomic.data[0] : atomic.data) as ServerContactRow);
  await syncContactMortgageRenewals({ contactIds: [targetId], limit: 3 });
  if (brokerChanged || merged.nextFollowUpDate || merged.googleCalendarEventId) {
    const sync = await syncContactFollowUp(targetId);
    return withAddressHistory(sync.contact ?? merged);
  }
  return withAddressHistory(merged);
}

export async function deleteContactAndCalendar(contactId: string) {
  const contact = await getServerContact(contactId);
  const mapped = mapServerContact(contact);
  if (mapped.googleCalendarEventId) {
    await deleteCalendarEventForContact(mapped);
  }
  await deleteBirthdayEventsForContact(contactId);
  await deleteMortgageRenewalEventsForContact(contactId);

  const { error } = await getSupabaseAdmin().from("contacts").delete().eq("id", contactId);
  if (error) {
    await syncContactFollowUp(contactId).catch(() => undefined);
    throw error;
  }
}

export function isAssignedBroker(value: unknown): value is Exclude<ContactBroker, "unassigned"> {
  return value === "france" || value === "maxime" || value === "sandrine";
}
