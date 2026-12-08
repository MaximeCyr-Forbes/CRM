import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), member: vi.fn(), client: vi.fn(), same: vi.fn(), prepare: vi.fn(), pdf: vi.fn() }));
vi.mock("../../../lib/auth/route", () => ({ withCRMIdentity: (h: unknown) => h }));
vi.mock("../../../lib/crm-access", () => ({ requireApiAccess: mocks.access }));
vi.mock("../../../lib/auth/context", () => ({ crmMemberContext: { getStore: mocks.member } }));
vi.mock("../../../lib/supabase/request-context", () => ({ supabaseRequestContext: { getStore: mocks.client } }));
vi.mock("../../../lib/google-calendar/config", () => ({ isSameOriginRequest: mocks.same }));
vi.mock("../../../lib/contact-worksheet-server", () => ({ prepareWorksheet: mocks.prepare }));
vi.mock("../../../lib/contact-worksheet-pdf", () => ({ generateWorksheetPDF: mocks.pdf }));
import { POST } from "./route";
const token = "a".repeat(64);
const request = (body: object) => new Request("https://crm.test/api/contacts/worksheet", { method: "POST", body: JSON.stringify({ action: "prepare", mode: "all", ...body }) });
beforeEach(() => { vi.clearAllMocks(); mocks.access.mockResolvedValue({}); mocks.member.mockReturnValue({}); mocks.client.mockReturnValue({}); mocks.same.mockReturnValue(true); mocks.prepare.mockResolvedValue({ count: 700, token, entries: [] }); mocks.pdf.mockResolvedValue(new Uint8Array([37,80,68,70])); });
it("requires identity, scoped RLS and same origin", async () => {
  mocks.member.mockReturnValue(null); expect((await POST(request({}))).status).toBe(403);
  mocks.member.mockReturnValue({}); mocks.same.mockReturnValue(false); expect((await POST(request({}))).status).toBe(403);
  mocks.same.mockReturnValue(true); mocks.client.mockReturnValue(null); expect((await POST(request({}))).status).toBe(403);
  expect(mocks.prepare).not.toHaveBeenCalled();
});
it.each([{ ids: ["fake"] }, { entries: [{ name: "INJECTED" }] }, { broker: "maxime" }, { mode: "other" }])("rejects forged input %j", async body => { expect((await POST(request(body))).status).toBe(400); expect(mocks.prepare).not.toHaveBeenCalled(); });
it("prepares only a count and private token, then rereads and requires confirmation", async () => {
  const plan = await POST(request({})); expect(await plan.json()).toEqual({ count: 700, token }); expect(plan.headers.get("Cache-Control")).toBe("private, no-store");
  expect((await POST(request({ action: "generate", token, confirmedCount: 50 }))).status).toBe(409);
  expect((await POST(request({ action: "generate", token: "b".repeat(64), confirmedCount: 700 }))).status).toBe(409);
  const pdf = await POST(request({ action: "generate", token, confirmedCount: 700 })); expect(pdf.headers.get("Content-Type")).toBe("application/pdf"); expect(mocks.prepare).toHaveBeenCalledTimes(4);
});
it("refuses revoked contacts and does not leak database errors", async () => {
  mocks.prepare.mockRejectedValue(new Error("WORKSHEET_FORBIDDEN")); expect((await POST(request({ action: "generate", token, confirmedCount: 700 }))).status).toBe(403);
  mocks.prepare.mockRejectedValue(new Error("PRIVATE ADDRESS")); expect(await (await POST(request({}))).text()).not.toContain("PRIVATE"); expect(mocks.pdf).not.toHaveBeenCalled();
});
