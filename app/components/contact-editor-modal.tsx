"use client";

import { useState, type FormEvent } from "react";
import {
  BROKER_LABELS,
  CLIENT_PROVENANCES,
  CLIENT_PROVENANCE_LABELS,
  CONTACT_ASSIGNMENTS,
  type Contact,
  type ContactUpdate,
} from "../data/contact-types";
import { hasMinimumContactIdentity } from "../lib/contact-normalization";
import { useDialogLifecycle } from "../lib/use-dialog-lifecycle";
import { normalizeAddressKey } from "../lib/contact-addresses";
import { SharedAddressChoice, type SharedAddressContext } from "./shared-address-choice";
import type { SharedAddressDecision } from "../lib/contacts/relationships";

export type ContactEditorMode = "full" | "coordinates" | "responsibility";

export function ContactEditorModal({
  contact,
  isSaving,
  mode = "full",
  onCancel,
  onSave,
  sharedAddress,
}: {
  contact: Contact;
  isSaving: boolean;
  mode?: ContactEditorMode;
  onCancel: () => void;
  onSave: (values: ContactUpdate, decision?: SharedAddressDecision) => Promise<void>;
  sharedAddress?: SharedAddressContext;
}) {
  const [values, setValues] = useState<ContactUpdate>({
    firstName: contact.firstName,
    lastName: contact.lastName,
    phone: contact.phone,
    email: contact.email,
    birthDate: contact.birthDate,
    mortgageRenewalDate: contact.mortgageRenewalDate,
    civicNumber: contact.civicNumber,
    address: contact.address,
    apartment: contact.apartment,
    city: contact.city,
    province: contact.province,
    postalCode: contact.postalCode,
    country: contact.country,
    broker: contact.broker,
    clientType: contact.clientType,
    clientProvenance: contact.clientProvenance,
    priority: contact.priority,
    status: contact.status,
  });
  const [error, setError] = useState<string | null>(null);
  const [initialShared] = useState(sharedAddress);
  const [initialAddress] = useState(() => normalizeAddressKey(contact));
  const [scope, setScope] = useState<"one" | "both" | null>(null);
  const sharedChanged = Boolean(initialShared && normalizeAddressKey(values) !== initialAddress);
  useDialogLifecycle(true, onCancel);
  const showCoordinates = mode === "full" || mode === "coordinates";
  const showResponsibility = mode === "full" || mode === "responsibility";
  const title = mode === "coordinates"
    ? "MODIFIER LES COORDONNÉES"
    : mode === "responsibility"
      ? "MODIFIER LA RESPONSABILITÉ"
      : "MODIFIER LE CONTACT";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hasMinimumContactIdentity(values)) {
      setError("Le contact doit conserver au minimum un nom, un téléphone ou un email.");
      return;
    }
    setError(null);
    if (sharedChanged && !scope) { setError("Choisissez à qui appliquer le changement d’adresse."); return; }
    try { await onSave(values, sharedChanged && initialShared && scope ? { ...initialShared, scope } : undefined); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Enregistrement impossible."); }
  }

  return (
    <div className="contact-modal-backdrop contact-modal-top" onMouseDown={(event) => event.target === event.currentTarget && onCancel()} role="presentation">
      <section aria-labelledby="contact-editor-title" aria-modal="true" className={`contact-modal contact-editor-modal${mode === "full" ? "" : " contact-editor-modal-targeted"}`} role="dialog">
        <header className="contact-modal-header">
          <div><h2 id="contact-editor-title">{title}</h2></div>
          <button aria-label="Fermer" onClick={onCancel} type="button">×</button>
        </header>
        <form className="contact-editor-form" onSubmit={submit}>
          {mode === "full" && <><label><span>Prénom</span><input onChange={(event) => setValues((current) => ({ ...current, firstName: event.target.value }))} value={values.firstName} /></label><label><span>Nom</span><input onChange={(event) => setValues((current) => ({ ...current, lastName: event.target.value }))} value={values.lastName} /></label></>}
          {showCoordinates && <>
            <label><span>Téléphone</span><input onChange={(event) => setValues((current) => ({ ...current, phone: event.target.value }))} type="tel" value={values.phone} /></label>
            <label><span>Courriel</span><input onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))} type="email" value={values.email} /></label>
            <label><span>Date de naissance / anniversaire</span><input max={new Date().toISOString().slice(0, 10)} onChange={(event) => setValues((current) => ({ ...current, birthDate: event.target.value }))} type="date" value={values.birthDate} /></label>
            <label><span>Date de renouvellement hypothécaire</span><input onChange={(event) => setValues((current) => ({ ...current, mortgageRenewalDate: event.target.value }))} type="date" value={values.mortgageRenewalDate} /></label>
            <label><span>Numéro civique</span><input onChange={(event) => setValues((current) => ({ ...current, civicNumber: event.target.value }))} value={values.civicNumber} /></label>
            <label><span>Rue</span><input onChange={(event) => setValues((current) => ({ ...current, address: event.target.value }))} value={values.address} /></label>
            <label><span>Appartement / unité</span><input onChange={(event) => setValues((current) => ({ ...current, apartment: event.target.value }))} value={values.apartment} /></label>
            <label><span>Ville</span><input onChange={(event) => setValues((current) => ({ ...current, city: event.target.value }))} value={values.city} /></label>
            <label><span>Province</span><input onChange={(event) => setValues((current) => ({ ...current, province: event.target.value }))} value={values.province} /></label>
            <label><span>Code postal</span><input onChange={(event) => setValues((current) => ({ ...current, postalCode: event.target.value }))} value={values.postalCode} /></label>
            <label><span>Pays</span><input onChange={(event) => setValues((current) => ({ ...current, country: event.target.value }))} value={values.country} /></label>
          </>}
          {showResponsibility && <>
            <label><span>Courtier responsable</span><select onChange={(event) => setValues((current) => ({ ...current, broker: event.target.value as ContactUpdate["broker"] }))} value={values.broker}>{CONTACT_ASSIGNMENTS.map((broker) => <option key={broker} value={broker}>{BROKER_LABELS[broker]}</option>)}</select></label>
            <label><span>Type de client</span><select onChange={(event) => setValues((current) => ({ ...current, clientType: event.target.value === "" ? null : event.target.value as ContactUpdate["clientType"] }))} value={values.clientType ?? ""}><option value="">Non renseigné</option><option value="buyer">Acheteur</option><option value="seller">Vendeur</option><option value="buyer_seller">Acheteur + vendeur</option></select></label>
            <label><span>Provenance du client</span><select onChange={(event) => setValues((current) => ({ ...current, clientProvenance: event.target.value === "" ? null : event.target.value as ContactUpdate["clientProvenance"] }))} value={values.clientProvenance ?? ""}><option value="">Non renseignée</option>{CLIENT_PROVENANCES.map((provenance) => <option key={provenance} value={provenance}>{CLIENT_PROVENANCE_LABELS[provenance]}</option>)}</select></label>
            <label><span>Priorité</span><select onChange={(event) => setValues((current) => ({ ...current, priority: event.target.value === "" ? null : event.target.value as ContactUpdate["priority"] }))} value={values.priority ?? ""}><option value="">Non renseignée</option><option value="hot">Chaud</option><option value="warm">Tiède</option><option value="cold">Froid</option></select></label>
            <label><span>Statut</span><select onChange={(event) => setValues((current) => ({ ...current, status: event.target.value as ContactUpdate["status"] }))} value={values.status}><option value="active">Actif</option><option value="inactive">Inactif</option></select></label>
          </>}
          {sharedChanged && initialShared && <SharedAddressChoice name={initialShared.name} scope={scope} onChange={setScope} />}
          {error && <p className="import-error" role="alert">{error}</p>}
          <div className="contact-editor-actions"><button onClick={onCancel} type="button">ANNULER</button><button disabled={isSaving} type="submit">{isSaving ? "ENREGISTREMENT…" : "ENREGISTRER"}</button></div>
        </form>
      </section>
    </div>
  );
}
