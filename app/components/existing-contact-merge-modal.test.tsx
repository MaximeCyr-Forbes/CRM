// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExistingContactMergeModal } from "./existing-contact-merge-modal";
import type { Contact } from "../data/contact-types";
import { getDuplicateReasons } from "../lib/contact-normalization";
const base = { firstName: "Synthetic", lastName: "Person", phone: "5551234567", email: "qa@example.test", birthDate: "", mortgageRenewalDate: "", civicNumber: "12", address: "rue Exemple", apartment: "", city: "Ville Test", province: "QC", postalCode: "A1A1A1", country: "Canada", broker: "france", status: "active", clientType: "buyer", priority: "warm", clientProvenance: "referral", nextFollowUpDate: "2026-12-10", addresses: [] } as unknown as Contact;
const target = { ...base, id: "target" }, source = { ...base, id: "source", firstName: "Ms Synthetic", lastName: "", phone: "555-123-4567", civicNumber: "90", nextFollowUpDate: "2026-12-20" };
afterEach(cleanup);
it("detects different names by normalized phone and email", () => { expect(getDuplicateReasons(source, target)).toEqual(["phone", "email"]); });
it("does not merge on open or selection and cancels without a write", () => {
  const onMerge = vi.fn(), onCancel = vi.fn(); render(<ExistingContactMergeModal existing={target} incoming={source} isSaving={false} onMerge={onMerge} onCancel={onCancel} />);
  fireEvent.click(screen.getAllByRole("radio")[1]); expect(onMerge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "ANNULER" })); expect(onCancel).toHaveBeenCalledOnce(); expect(onMerge).not.toHaveBeenCalled();
});
it("edits apartment and sends all old addresses only after explicit confirmation", async () => {
  const onMerge = vi.fn().mockResolvedValue(undefined); render(<ExistingContactMergeModal existing={target} incoming={source} isSaving={false} onMerge={onMerge} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText("Appartement"), { target: { value: "519" } });
  expect(onMerge).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "CONFIRMER LA FUSION" }));
  await waitFor(() => expect(onMerge).toHaveBeenCalledOnce());
  const selection = onMerge.mock.calls[0][0]; expect(selection.targetId).toBe("target"); expect(selection.values.apartment).toBe("519");
  expect(selection.addresses).toHaveLength(3); expect(selection.addresses.filter((a: any) => a.isPrimary)).toHaveLength(1);
});
it("keeps edits across focus and re-render, and blocks double-click submission", async () => {
  let finish!: () => void; const onMerge = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const props = { existing: target, incoming: source, isSaving: false, onMerge, onCancel: vi.fn() };
  const view = render(<ExistingContactMergeModal {...props} />);
  fireEvent.change(screen.getByLabelText("Appartement"), { target: { value: "519" } });
  fireEvent(window, new Event("focus")); view.rerender(<ExistingContactMergeModal {...props} existing={{ ...target }} />);
  expect((screen.getByLabelText("Appartement") as HTMLInputElement).value).toBe("519");
  const button = screen.getByRole("button", { name: "CONFIRMER LA FUSION" }); fireEvent.click(button); fireEvent.click(button);
  expect(onMerge).toHaveBeenCalledOnce(); finish(); await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
});
it("shows server conflict without silently retrying or closing", async () => {
  const onMerge = vi.fn().mockRejectedValue(new Error("Rechargez les fiches.")), onCancel = vi.fn();
  render(<ExistingContactMergeModal existing={target} incoming={source} isSaving={false} onMerge={onMerge} onCancel={onCancel} />);
  fireEvent.click(screen.getByRole("button", { name: "CONFIRMER LA FUSION" })); await screen.findByRole("alert");
  expect(onMerge).toHaveBeenCalledOnce(); expect(onCancel).not.toHaveBeenCalled();
});
