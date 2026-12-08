import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), same: vi.fn(), get: vi.fn(), command: vi.fn() }));
vi.mock("../../../../lib/auth/route", () => ({ withCRMIdentity: (handler: unknown) => handler }));
vi.mock("../../../../lib/crm-access", () => ({ requireApiAccess: mocks.access }));
vi.mock("../../../../lib/google-calendar/config", () => ({ isSameOriginRequest: mocks.same }));
vi.mock("../../../../lib/contacts/relationship-service", () => ({ getContactRelationship: mocks.get, contactRelationshipCommand: mocks.command }));
import { GET, POST } from "./route";
const id = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const context = { params: Promise.resolve({ contactId: id }) };
const request = (body: unknown) => new Request("https://crm.example.test/api/contacts/" + id + "/relationships", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.access.mockResolvedValue({}); mocks.same.mockReturnValue(true); mocks.command.mockResolvedValue({}); mocks.get.mockResolvedValue({ relationship: null }); });
it("rejects missing session and cross-origin writes before reading data", async () => {
 mocks.access.mockResolvedValue({ response: new Response(null, { status: 401 }) }); expect((await POST(request({}), context)).status).toBe(401);
 mocks.access.mockResolvedValue({}); mocks.same.mockReturnValue(false); expect((await POST(request({}), context)).status).toBe(403); expect(mocks.command).not.toHaveBeenCalled();
});
it.each([{ action: "link", otherId: "x" }, { action: "link", otherId: other, broker: "france" }, { action: "edit", id: other }, null])("rejects malformed or injected payload %j", async body => { expect((await POST(request(body), context)).status).toBe(400); expect(mocks.command).not.toHaveBeenCalled(); });
it("returns no-store authenticated reads and uses scoped RPC writes", async () => {
 expect((await GET(new Request("https://crm.example.test"), context)).headers.get("Cache-Control")).toBe("no-store");
 expect((await POST(request({ action: "link", otherId: other }), context)).status).toBe(200); expect(mocks.command).toHaveBeenCalledWith(id, "link", { action: "link", otherId: other });
});
it("does not expose a raw SQL message or private coordinates", async () => {
 mocks.command.mockRejectedValue(new Error("private SQL details")); const response = await POST(request({ action: "link", otherId: other }), context);
 expect(response.status).toBe(409); expect(await response.text()).not.toContain("private SQL");
});
