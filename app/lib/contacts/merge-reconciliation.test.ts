import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ job: null as any, visible: true, writes: [] as any[], deletes: vi.fn(), sync: vi.fn(), queue: vi.fn(), deniedClaim: false }));
vi.mock("../google-calendar/service", () => ({ deleteCalendarEventForContact: state.deletes, syncContactFollowUp: state.sync, queueContactBirthdays: state.queue, queueContactMortgageRenewals: state.queue }));
vi.mock("../supabase/server", () => {
  const db = { from: (table: string) => {
    let operation = "select", values: any; let claiming = false;
    const result = () => {
      if (table === "contacts") return operation === "select" ? { data: state.visible ? { id: "target" } : null, error: state.visible ? null : "denied" } : { data: null };
      if (operation === "select") return { data: state.job ? { ...state.job } : null };
      if (operation === "delete") { state.job = null; return { data: null }; }
      if (claiming && state.deniedClaim) return { data: null };
      state.writes.push(values); state.job = { ...state.job, ...values }; return { data: state.job };
    };
    const q: any = { select: () => q, eq: () => q, neq: () => q, or: () => { claiming = true; return q; },
      update: (v: any) => { operation = "update"; values = v; return q; }, delete: () => { operation = "delete"; return q; },
      single: async () => result(), maybeSingle: async () => result(), then: (resolve: any) => resolve(result()) };
    return q;
  } };
  return { getSupabaseAdmin: () => db, getSupabaseServiceClient: () => db };
});
import { reconcileContactMerge } from "./merge-reconciliation";
const event = { eventId: "obsolete", broker: "france", calendarId: "original-calendar" };
beforeEach(() => { vi.clearAllMocks(); state.visible = true; state.deniedClaim = false; state.writes = []; state.job = { state: "pending", events: [event, event] }; state.deletes.mockResolvedValue(undefined); state.sync.mockResolvedValue({ status: "synced", message: "OK" }); state.queue.mockResolvedValue(undefined); });
it("deletes only deduplicated captured IDs in their original calendar, then syncs", async () => {
  await reconcileContactMerge("target"); expect(state.deletes).toHaveBeenCalledOnce();
  expect(state.deletes).toHaveBeenCalledWith({ googleCalendarEventId: "obsolete", googleCalendarEventBroker: "france" }, "original-calendar");
  expect(state.deletes.mock.invocationCallOrder[0]).toBeLessThan(state.sync.mock.invocationCallOrder[0]); expect(state.job).toBeNull();
  await reconcileContactMerge("target"); expect(state.deletes).toHaveBeenCalledOnce();
});
it("persists a retryable failure and never creates events while cleanup fails", async () => {
  state.deletes.mockRejectedValueOnce(new Error("Google unavailable"));
  expect((await reconcileContactMerge("target"))?.status).toBe("error"); expect(state.job.state).toBe("error"); expect(state.sync).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled();
  expect((await reconcileContactMerge("target"))?.status).toBe("synced"); expect(state.job).toBeNull();
});
it("refuses to guess a missing calendar or touch unrelated events", async () => {
  state.job.events = [{ ...event, calendarId: null }]; await reconcileContactMerge("target"); expect(state.deletes).not.toHaveBeenCalled(); expect(state.sync).not.toHaveBeenCalled();
});
it("a second worker does no Google work while the first lease is held", async () => { state.deniedClaim = true; expect((await reconcileContactMerge("target"))?.status).toBe("pending"); expect(state.deletes).not.toHaveBeenCalled(); expect(state.sync).not.toHaveBeenCalled(); });
it("checks member access before privileged outbox access", async () => { state.visible = false; await expect(reconcileContactMerge("target")).rejects.toThrow("inaccessible"); expect(state.writes).toEqual([]); expect(state.deletes).not.toHaveBeenCalled(); });
