// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Contact } from "../data/contact-types";
import { planPostalHouseholds } from "../lib/postal-households";
import type { SpouseRelationship } from "../lib/contacts/relationships";
import { ContactLabelModal } from "./contact-label-modal";

const a = { id: "a", firstName: "Jean", lastName: "Tremblay", civicNumber: "811", address: "AV PIERRE-DANSEREAU", apartment: "519", city: "Terrebonne", province: "QC", postalCode: "J6Y0P1", country: "Canada", addresses: [], broker: "maxime" } as unknown as Contact;
const b = { ...a, id: "b", firstName: "Marie", lastName: "Gagnon" };
configure({ asyncUtilTimeout: 5000 });
let relationship: SpouseRelationship;
let requests: Record<string, unknown>[];
beforeEach(() => {
  relationship = { id: "r", contact_a_id: "a", contact_b_id: "b", status: "active", shared_address: null, updated_at: "v1", created_at: "v1", ended_at: null };
  requests = [];
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body); requests.push(body);
    if (body.action === "generate") return new Response("%PDF", { headers: { "Content-Type": "application/pdf" } });
    return Response.json({ ...planPostalHouseholds([a, b], [relationship], body), token: "a".repeat(64), relationshipsAvailable: true });
  }));
  URL.createObjectURL = vi.fn(() => "blob:synthetic"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("requires address confirmation and previews the two names from one selected spouse", async () => {
  render(<ContactLabelModal contacts={[a]} onClose={() => {}} />);
  const choice = await screen.findByLabelText("Choix pour cette impression");
  expect(screen.queryByLabelText("Adresse à imprimer")).toBeNull();
  expect(screen.getByText("Adresses principales (1)")).toBeTruthy();
  const generate = screen.getByRole("button", { name: "Générer le PDF" });
  expect((generate as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(choice, { target: { value: "confirm" } });
  await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByText("Conjoints regroupés")).toBeTruthy();
  expect(screen.getByText("Destinataires postaux finaux (1)")).toBeTruthy();
  fireEvent.click(generate);
  await screen.findByRole("link", { name: "Télécharger le PDF" });
  expect(requests.at(-1)).toMatchObject({ action: "generate", ids: ["a"], copies: 1, start: 1, decisions: { r: { mode: "confirm" } } });
  expect(requests.at(-1)).not.toHaveProperty("lines");
});
it("switches a couple to two distinct final recipients and excludes it without writes", async () => {
  render(<ContactLabelModal contacts={[a, b]} onClose={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Choix pour cette impression"), { target: { value: "separate" } });
  await screen.findByText("Destinataires postaux finaux (2)");
  fireEvent.change(screen.getByLabelText("Choix pour cette impression"), { target: { value: "exclude" } });
  await screen.findByText("Destinataires postaux finaux (0)");
  expect((screen.getByRole("button", { name: "Générer le PDF" }) as HTMLButtonElement).disabled).toBe(true);
  expect(requests.every(request => request.action === "prepare")).toBe(true);
});
