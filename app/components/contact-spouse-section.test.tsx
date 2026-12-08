// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ContactSpouseSection } from "./contact-spouse-section";
import { ContactEditorModal } from "./contact-editor-modal";
import type { Contact } from "../data/contact-types";
import type { RelationshipData } from "../lib/contacts/relationships";
const a = { id: "11111111-1111-4111-8111-111111111111", firstName: "Alex", lastName: "Exemple", phone: "5551234567", email: "qa@example.test", birthDate: "", mortgageRenewalDate: "", civicNumber: "12", address: "rue Exemple", apartment: "101", city: "Ville", province: "QC", postalCode: "A1A1A1", country: "Canada", broker: "france", status: "active", clientType: null, priority: null, clientProvenance: null, addresses: [], updatedAt: "2026-12-01T00:00:00Z" } as unknown as Contact;
const b = { ...a, id: "22222222-2222-4222-8222-222222222222", firstName: "Sam", broker: "maxime" } as Contact;
const data: RelationshipData = { relationship: null, contact: a, spouse: null, history: [] };
const props = { contact: a, contacts: [a, b], data, error: "", onRefresh: vi.fn().mockResolvedValue(undefined), listings: [], transactions: [] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
it("searches and confirms explicitly, never writes on selection or cancel", () => {
 const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); render(<ContactSpouseSection {...props} />);
 fireEvent.click(screen.getByText("+ LIER UN CONJOINT")); fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Sam" } });
 fireEvent.click(screen.getByRole("radio")); expect(fetch).not.toHaveBeenCalled(); expect(screen.getByText(/Leurs fiches et leurs adresses resteront distinctes/)).toBeTruthy();
 fireEvent.click(screen.getByText("ANNULER")); expect(fetch).not.toHaveBeenCalled(); expect(screen.queryByRole("dialog")).toBeNull();
});
it("guards double-click and refreshes only after server confirmation", async () => {
 let resolve!: (value: unknown) => void;
 const fetch = vi.fn(() => new Promise(r => { resolve = r; })); vi.stubGlobal("fetch", fetch); render(<ContactSpouseSection {...props} />);
 fireEvent.click(screen.getByText("+ LIER UN CONJOINT")); fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Sam" } }); fireEvent.click(screen.getByRole("radio"));
 const button = screen.getByText("LIER CES DEUX CONTACTS"); fireEvent.click(button); fireEvent.click(button); expect(fetch).toHaveBeenCalledOnce(); expect(props.onRefresh).not.toHaveBeenCalled();
 resolve({ ok: true, json: async () => ({ saved: true }) }); await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce());
});
it("keeps server errors visible and does not pretend the relationship exists", async () => {
 vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Conflit de lien" }) })); render(<ContactSpouseSection {...props} />);
 fireEvent.click(screen.getByText("+ LIER UN CONJOINT")); fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Sam" } }); fireEvent.click(screen.getByRole("radio")); fireEvent.click(screen.getByText("LIER CES DEUX CONTACTS"));
 expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Conflit de lien"); expect(props.onRefresh).not.toHaveBeenCalled(); expect(screen.getByRole("dialog")).toBeTruthy();
});
it("supports Escape, restores focus and exposes the reciprocal URL", () => {
 render(<ContactSpouseSection {...props} />); const opener = screen.getByText("+ LIER UN CONJOINT"); opener.focus(); fireEvent.click(opener);
 fireEvent.keyDown(window, { key: "Escape" }); expect(screen.queryByRole("dialog")).toBeNull(); expect(document.activeElement).toBe(opener);
 cleanup(); render(<ContactSpouseSection {...props} data={{ ...data, spouse: b, relationship: { id: "r", contact_a_id: a.id, contact_b_id: b.id, status: "active", shared_address: null, updated_at: "v", created_at: "2026-12-01", ended_at: null } }} />);
 expect(screen.getByText("OUVRIR LA FICHE").getAttribute("href")).toBe(`/contacts/${b.id}`);
});
it("requires an explicit one/both choice and preserves draft on focus/rerender", async () => {
 const save = vi.fn().mockResolvedValue(undefined);
 const sharedAddress = { name: "Sam", id: "r", version: "v", contactVersion: "a", otherVersion: "b" };
 const view = render(<ContactEditorModal contact={a} isSaving={false} onCancel={() => {}} onSave={save} sharedAddress={sharedAddress} />);
 fireEvent.change(screen.getByLabelText("Appartement / unité"), { target: { value: "202" } }); fireEvent.click(screen.getByText("ENREGISTRER")); expect(save).not.toHaveBeenCalled();
 fireEvent(window, new Event("focus")); view.rerender(<ContactEditorModal contact={{ ...a, apartment: "999" }} isSaving={false} onCancel={() => {}} onSave={save} sharedAddress={{ ...sharedAddress, version: "new" }} />);
 expect((screen.getByLabelText("Appartement / unité") as HTMLInputElement).value).toBe("202");
 fireEvent.click(screen.getByLabelText("Modifier pour ce contact seulement")); fireEvent.click(screen.getByText("ENREGISTRER"));
 await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ apartment: "202" }), expect.objectContaining({ scope: "one", version: "v" })));
});
