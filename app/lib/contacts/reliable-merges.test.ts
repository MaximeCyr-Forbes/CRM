import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), reconcile: vi.fn(), google: vi.fn() }));
vi.mock("./merge-reconciliation", () => ({ reconcileContactMerge: mocks.reconcile }));
vi.mock("../google-calendar/service", () => ({ mapServerContact: (x: any) => x, deleteCalendarEventForContact: mocks.google,
  deleteBirthdayEventsForContact: mocks.google, deleteMortgageRenewalEventsForContact: mocks.google, syncContactFollowUp: mocks.google, syncContactMortgageRenewals: mocks.google }));
vi.mock("../supabase/server", () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc, from: () => { const q: any = { select: () => q, eq: () => q, order: async () => ({ data: [] }) }; return q; } }) }));
import { mergeExistingContacts } from "./server-service";
const input: any = { targetId: "target", sourceId: "source", values: { firstName: "Synthetic" }, targetVersion: "v1", sourceVersion: "v2", nextFollowUpDate: null, addresses: [] };
beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: { id: "target", googleCalendarSyncStatus: "pending" } }); mocks.reconcile.mockResolvedValue(null); });
it("commits the atomic RPC before any Google work", async () => {
  await mergeExistingContacts(input); expect(mocks.rpc).toHaveBeenCalledWith("merge_contacts_reliably", expect.objectContaining({ p_target_id: "target", p_source_id: "source" }));
  expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.reconcile.mock.invocationCallOrder[0]); expect(mocks.google).not.toHaveBeenCalled();
});
it("returns committed contact when Google is unavailable", async () => {
  mocks.reconcile.mockRejectedValue(new Error("Google unavailable"));
  expect(await mergeExistingContacts(input)).toMatchObject({ id: "target", googleCalendarSyncStatus: "pending" }); expect(mocks.rpc).toHaveBeenCalledOnce();
});
it("does not call Google or compensating writes after database failure", async () => {
  mocks.rpc.mockResolvedValue({ error: { message: "MERGE_STALE" } });
  await expect(mergeExistingContacts(input)).rejects.toEqual({ message: "MERGE_STALE" }); expect(mocks.reconcile).not.toHaveBeenCalled(); expect(mocks.google).not.toHaveBeenCalled();
});
it("keeps explicit pending status when Google cleanup returns an error", async () => {
  mocks.reconcile.mockResolvedValue({ status: "error", message: "Réconciliation à réessayer." });
  expect(await mergeExistingContacts(input)).toMatchObject({ id: "target", googleCalendarSyncStatus: "error", googleCalendarLastError: "Réconciliation à réessayer." });
});
