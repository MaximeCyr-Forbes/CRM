// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ContactWorksheetModal } from "./contact-worksheet-modal";
let requests: Record<string, unknown>[];
beforeEach(() => {
  requests = []; HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function () {};
  URL.createObjectURL = vi.fn(() => "blob:worksheet"); URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => { const body = JSON.parse(init.body); requests.push(body); return body.action === "generate" ? new Response("%PDF") : Response.json({ count: body.mode === "all" ? 700 : body.ids.length, token: "a".repeat(64) }); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("defaults to selected IDs across pages and requires count confirmation before preview", async () => {
  render(<ContactWorksheetModal selectedIds={["a", "b"]} filteredIds={["a"]} onClose={() => {}} />);
  await screen.findByText("2 contacts à imprimer");
  expect(requests[0]).toMatchObject({ mode: "selected", ids: ["a", "b"] });
  expect((screen.getByRole("button", { name: "Prévisualiser" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(screen.getByRole("button", { name: "Prévisualiser" }));
  await screen.findByRole("link", { name: "Télécharger PDF" });
  expect(requests.at(-1)).toMatchObject({ action: "generate", confirmedCount: 2 });
  expect(screen.getByTitle("Aperçu de la feuille de sélection")).toBeTruthy();
});
it("defaults to the full filtered set and switches to all accessible contacts without changing selection", async () => {
  const selected: string[] = []; const filtered = ["france1", "france2"];
  render(<ContactWorksheetModal selectedIds={selected} filteredIds={filtered} onClose={() => {}} />);
  await screen.findByText("2 contacts à imprimer"); expect(requests[0]).toMatchObject({ mode: "filtered", ids: filtered });
  fireEvent.change(screen.getByRole("combobox", { name: "Contacts" }), { target: { value: "all" } });
  await screen.findByText("700 contacts à imprimer"); expect(requests.at(-1)).toMatchObject({ mode: "all", ids: [] });
  expect(selected).toEqual([]); expect(filtered).toHaveLength(2);
  await waitFor(() => expect(requests.every(r => r.action === "prepare")).toBe(true));
});
