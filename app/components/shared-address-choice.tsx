"use client";
import type { SharedAddressDecision } from "../lib/contacts/relationships";
export type SharedAddressContext = Omit<SharedAddressDecision, "scope"> & { name: string };
export function SharedAddressChoice({ name, scope, onChange }: { name: string; scope: "one" | "both" | null; onChange: (value: "one" | "both") => void }) {
 return <fieldset className="shared-address-choice"><legend>Cette adresse est partagée avec {name}.</legend>
   <label><input type="radio" name="shared-address-scope" checked={scope === "both"} onChange={() => onChange("both")} /> Modifier pour les deux contacts</label>
   <label><input type="radio" name="shared-address-scope" checked={scope === "one"} onChange={() => onChange("one")} /> Modifier pour ce contact seulement</label>
   <small>Les anciennes adresses seront conservées. Vous pouvez aussi annuler la modification.</small>
 </fieldset>;
}
