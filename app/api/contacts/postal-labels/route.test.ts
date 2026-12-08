import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), member: vi.fn(), client: vi.fn(), same: vi.fn(), prepare: vi.fn(), pdf: vi.fn() }));
vi.mock("../../../lib/auth/route", () => ({ withCRMIdentity: (handler: unknown) => handler }));
vi.mock("../../../lib/crm-access", () => ({ requireApiAccess: mocks.access }));
vi.mock("../../../lib/auth/context", () => ({ crmMemberContext: { getStore: mocks.member } }));
vi.mock("../../../lib/supabase/request-context", () => ({ supabaseRequestContext: { getStore: mocks.client } }));
vi.mock("../../../lib/google-calendar/config", () => ({ isSameOriginRequest: mocks.same }));
vi.mock("../../../lib/postal-households-server", () => ({ preparePostalPlan: mocks.prepare }));
vi.mock("../../../lib/postal-labels-pdf", () => ({ generateLabelsPDF: mocks.pdf }));
import { POST } from "./route";
import { POSTAL_PRIMARY_ONLY } from "../../../lib/postal-labels";
const id = "11111111-1111-4111-8111-111111111111", token = "a".repeat(64);
const request = (body: object) => new Request("https://crm.test/api/contacts/postal-labels", { method: "POST", body: JSON.stringify({ ids: [id], action: "prepare", ...body }) });
beforeEach(() => {
  vi.clearAllMocks(); mocks.access.mockResolvedValue({ response: null }); mocks.member.mockReturnValue({}); mocks.client.mockReturnValue({}); mocks.same.mockReturnValue(true);
  mocks.prepare.mockResolvedValue({ recipients: [{ status: "complete", lines: ["TEST"] }], token, pending: 0, selectedCount: 1 }); mocks.pdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
});
it("requires both individual identity and scoped database access", async () => {
  mocks.member.mockReturnValue(null); expect((await POST(request({}))).status).toBe(403); expect(mocks.prepare).not.toHaveBeenCalled();
  mocks.member.mockReturnValue({}); mocks.client.mockReturnValue(null); expect((await POST(request({}))).status).toBe(403);
});
it("rejects anonymous and cross-origin requests before reading contacts", async () => {
  mocks.access.mockResolvedValue({ response: new Response(null, { status: 401 }) }); expect((await POST(request({}))).status).toBe(401);
  mocks.access.mockResolvedValue({}); mocks.same.mockReturnValue(false); expect((await POST(request({}))).status).toBe(403); expect(mocks.prepare).not.toHaveBeenCalled();
});
it.each([{ ids: ["fake"] }, { ids: Array(1501).fill(id) }, { start: 31 }, { copies: 0 }, { lines: ["INJECTED"] }, { broker: "maxime" }, { decisions: { [id]: { mode: "first", version: "v", address: "injected" } } }])("rejects forged or malformed input %j", async body => {
  expect((await POST(request(body))).status).toBe(400); expect(mocks.prepare).not.toHaveBeenCalled();
});
it("returns private no-store plans and revalidates before generating", async () => {
  const preview = await POST(request({})); expect(preview.status).toBe(200); expect(preview.headers.get("Cache-Control")).toBe("private, no-store");
  const pdf = await POST(request({ action: "generate", token })); expect(pdf.headers.get("Content-Type")).toBe("application/pdf"); expect(mocks.prepare).toHaveBeenCalledTimes(2);
});
it("rejects an outdated preview, unconfirmed couple, and unconfirmed bulk count", async () => {
  expect((await POST(request({ action: "generate", token: "b".repeat(64) }))).status).toBe(409);
  mocks.prepare.mockResolvedValue({ recipients: [{}], token, pending: 1, selectedCount: 1 }); expect((await POST(request({ action: "generate", token }))).status).toBe(409);
  mocks.prepare.mockResolvedValue({ recipients: Array(200).fill({}), token, pending: 0, selectedCount: 200 }); expect((await POST(request({ action: "generate", token }))).status).toBe(409);
  expect(mocks.pdf).not.toHaveBeenCalled(); expect((await POST(request({ action: "generate", token, confirmedCount: 200 }))).status).toBe(200);
});
it("does not leak SQL errors, inaccessible names or relationship information", async () => {
  mocks.prepare.mockRejectedValue(new Error("POSTAL_FORBIDDEN")); expect((await POST(request({}))).status).toBe(403);
  mocks.prepare.mockRejectedValue(new Error("PRIVATE SQL MARIE")); const response = await POST(request({})); expect(await response.text()).not.toContain("MARIE");
});
it.each(["prepare", "generate"])("returns an explicit validation error for historical overrides during %s", async action => {
  mocks.prepare.mockRejectedValue(new Error(POSTAL_PRIMARY_ONLY));
  const response = await POST(request({ action, addresses: { [id]: "old" }, token }));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: POSTAL_PRIMARY_ONLY });
  expect(mocks.pdf).not.toHaveBeenCalled();
});
