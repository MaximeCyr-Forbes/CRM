"use client";

import { useRef, useState } from "react";
import { BROKER_LABELS, CLIENT_PROVENANCE_LABELS, CONTACT_BROKERS, getContactName, getContactFullAddress, type Contact, type ContactUpdate, type ContactAddressInput } from "../data/contact-types";
import { ADDRESS_FIELDS, addressInputFromDraft, fallbackAddresses, mergeAddressCollections, normalizeAddressKey, setPrimaryAddress } from "../lib/contact-addresses";
import { useDialogLifecycle } from "../lib/use-dialog-lifecycle";

export type ExistingMergeSelection = { targetId: string; sourceId: string; values: ContactUpdate; addresses: ContactAddressInput[]; nextFollowUpDate: string | null; versions: Record<string, string> };
type Props = { existing: Contact; incoming: Contact; isSaving: boolean; onCancel: () => void; onMerge: (selection: ExistingMergeSelection) => Promise<void> };
const fields = [
  ["firstName", "Prénom"], ["lastName", "Nom"], ["phone", "Téléphone"], ["email", "Courriel"],
  ["birthDate", "Date de naissance"], ["mortgageRenewalDate", "Renouvellement hypothécaire"],
  ["civicNumber", "Numéro civique"], ["address", "Rue"], ["apartment", "Appartement"],
  ["city", "Ville"], ["province", "Province"], ["postalCode", "Code postal"], ["country", "Pays"],
] as const;

export function ExistingContactMergeModal({ existing, incoming, isSaving, onCancel, onMerge }: Props) {
  const preferred = fields.reduce((sum, [key]) => sum + Number(Boolean(existing[key])), 0) >= fields.reduce((sum, [key]) => sum + Number(Boolean(incoming[key])), 0) ? existing : incoming;
  const [principal, setPrincipal] = useState(preferred.id);
  const target = principal === existing.id ? existing : incoming;
  const source = principal === existing.id ? incoming : existing;
  const [values, setValues] = useState<ContactUpdate>(() => ({ ...preferred }));
  const [date, setDate] = useState(preferred.nextFollowUpDate ?? "");
  const [failure, setFailure] = useState<string | null>(null);
  const versions = useRef({ [existing.id]: existing.updatedAt, [incoming.id]: incoming.updatedAt });
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const busy = isSaving || pending;
  useDialogLifecycle(true, () => { if (!submitting.current) onCancel(); });
  const historical = mergeAddressCollections(fallbackAddresses(existing), fallbackAddresses(incoming));
  function choosePrincipal(contact: Contact) { setPrincipal(contact.id); setValues({ ...contact }); setDate(contact.nextFollowUpDate ?? ""); }
  async function confirm() {
    if (submitting.current) return;
    submitting.current = true; setPending(true); setFailure(null);
    const primary = addressInputFromDraft(values);
    const addresses = primary ? setPrimaryAddress(mergeAddressCollections([primary], historical), normalizeAddressKey(primary)) : historical;
    try { await onMerge({ targetId: target.id, sourceId: source.id, values, addresses, nextFollowUpDate: date || null, versions: versions.current }); }
    catch (error) { setFailure(error instanceof Error ? error.message : "Fusion impossible. Aucune nouvelle tentative automatique."); }
    finally { submitting.current = false; setPending(false); }
  }
  return <div className="contact-modal-backdrop contact-modal-top">
    <section role="dialog" aria-modal="true" aria-labelledby="existing-merge-title" className="contact-modal duplicate-modal existing-contact-merge">
      <header className="contact-modal-header"><div><p className="section-kicker">DOUBLON DÉTECTÉ</p><h2 id="existing-merge-title">Comparer avant de fusionner</h2></div>
        <button type="button" autoFocus aria-label="Fermer" disabled={busy} onClick={onCancel}>×</button></header>
      <div className="duplicate-comparison">
        {[existing, incoming].map((contact) => <article key={contact.id} className="duplicate-card">
          <label><input type="radio" name="merge-principal" checked={principal === contact.id} disabled={busy} onChange={() => choosePrincipal(contact)} /> {principal === contact.id ? "CONTACT PRINCIPAL" : "DOUBLON"}</label>
          <h3>{getContactName(contact)}</h3><p>{contact.email}</p><p>{contact.phone}</p><p>{getContactFullAddress(contact)}</p><small>{BROKER_LABELS[contact.broker]}</small>
        </article>)}
      </div>
      <fieldset disabled={busy} className="merge-fields"><legend>Informations finales — modifiables avant confirmation</legend>
        {fields.map(([key, label]) => <div className="merge-field-row" key={key}>
          <label htmlFor={`merge-${key}`}>{label}<input id={`merge-${key}`} type={key === "birthDate" || key === "mortgageRenewalDate" ? "date" : "text"} value={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} /></label>
          <button type="button" onClick={() => setValues((current) => ({ ...current, [key]: target[key] }))}><span>Principal</span>{target[key] || "Vide"}</button>
          <button type="button" onClick={() => setValues((current) => ({ ...current, [key]: source[key] }))}><span>Doublon</span>{source[key] || "Vide"}</button>
        </div>)}
        <div className="merge-field-row"><label>Courtier<select value={values.broker} onChange={(e) => setValues({ ...values, broker: e.target.value as ContactUpdate["broker"] })}>{[...CONTACT_BROKERS, "unassigned" as const].map((b) => <option key={b} value={b}>{BROKER_LABELS[b]}</option>)}</select></label>
          <label>Statut<select value={values.status} onChange={(e) => setValues({ ...values, status: e.target.value as ContactUpdate["status"] })}><option value="active">Actif</option><option value="inactive">Inactif</option></select></label>
          <label>Provenance<select value={values.clientProvenance ?? ""} onChange={(e) => setValues({ ...values, clientProvenance: (e.target.value || null) as ContactUpdate["clientProvenance"] })}><option value="">Non renseignée</option>{Object.entries(CLIENT_PROVENANCE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>
        <div className="merge-field-row"><label>Prochaine relance<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <button type="button" onClick={() => setDate(target.nextFollowUpDate ?? "")}>Principal · {target.nextFollowUpDate ?? "Aucune"}</button>
          <button type="button" onClick={() => setDate(source.nextFollowUpDate ?? "")}>Doublon · {source.nextFollowUpDate ?? "Aucune"}</button></div>
        <section className="merge-addresses"><strong>Adresses conservées</strong><p>Toutes les adresses existantes restent dans l’historique, y compris après une correction.</p>
          {historical.map((address) => <div key={normalizeAddressKey(address)}><span>{getContactFullAddress(address)}</span> <button type="button" onClick={() => setValues((current) => ({ ...current, ...Object.fromEntries(ADDRESS_FIELDS.map((key) => [key, address[key]])) }))}>Utiliser comme adresse principale</button></div>)}
        </section>
      </fieldset>
      <p>Le contact principal conserve sa fiche. Le doublon sera retiré après transfert de ses notes, adresses et relations. Les valeurs antérieures restent dans l’audit. Aucun courriel n’est envoyé. Google sera réconcilié séparément.</p>
      {failure && <p role="alert">{failure}</p>}
      <footer className="merge-footer"><button type="button" disabled={busy} onClick={onCancel}>ANNULER</button><button type="button" className="duplicate-merge-primary" disabled={busy} onClick={() => void confirm()}>{busy ? "FUSION…" : "CONFIRMER LA FUSION"}</button></footer>
    </section>
  </div>;
}
