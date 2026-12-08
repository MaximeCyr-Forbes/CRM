"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BROKER_LABELS, getContactName, getContactAddressLines, type Contact } from "../data/contact-types";
import type { Listing } from "../data/listing-types";
import type { Transaction } from "../data/transaction-types";
import { ADDRESS_FIELDS, type AddressFields } from "../lib/contact-addresses";
import { relationshipContactName, associatedDossiers, relationshipAddressFromRow, relationshipAddressPayload, sharedAddressSituation, spouseCandidates, type RelationshipData } from "../lib/contacts/relationships";

export function SpouseDialog({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
 const ref = useRef<HTMLElement>(null), close = useRef(onClose), saving = useRef(busy);
 close.current = onClose; saving.current = busy;
 useEffect(() => {
   const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
   document.body.style.overflow = "hidden";
   ref.current?.querySelector<HTMLElement>("input,button,a")?.focus();
   const key = (event: KeyboardEvent) => {
     if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); if (!saving.current) close.current(); }
     if (event.key === "Tab") {
       const elements = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href],select:not(:disabled)') ?? [])];
       const first = elements[0], last = elements.at(-1);
       if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
       else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
     }
   };
   window.addEventListener("keydown", key, true);
   return () => { window.removeEventListener("keydown", key, true); document.body.style.overflow = overflow; previous?.focus(); };
 }, []);
 return <div className="contact-modal-backdrop contact-modal-top"><section ref={ref} className="contact-modal spouse-dialog" role="dialog" aria-modal="true" aria-label={title}>
   <header className="contact-modal-header"><h2>{title}</h2><button type="button" aria-label="Fermer" disabled={busy} onClick={onClose}>×</button></header>{children}
 </section></div>;
}

function RelationshipEditor({ snapshot, contact, contacts, mode, onClose, onSaved }: {
 snapshot: RelationshipData; contact: Contact; contacts: readonly Contact[]; mode: "link" | "address" | "end";
 onClose: () => void; onSaved: () => Promise<void>;
}) {
 // Snapshot and drafts are intentionally frozen while the confirmation is open.
 const [initial] = useState(snapshot), [query, setQuery] = useState(""), [selected, setSelected] = useState<Contact | null>(null);
 const [address, setAddress] = useState<AddressFields | null>(null), [distinct, setDistinct] = useState(false);
 const [busy, setBusy] = useState(false), [error, setError] = useState(""); const inFlight = useRef(false);
 const other = initial.spouse, relation = initial.relationship;
 const candidates = spouseCandidates(contacts, contact.id, query);
 const situation = other ? sharedAddressSituation(initial.contact, other) : "empty";
 async function submit() {
   if (inFlight.current) return; inFlight.current = true; setBusy(true); setError("");
   try {
     const payload = mode === "link" ? { action: "link", otherId: selected?.id } : {
       action: mode === "end" ? "end" : distinct ? "distinct" : "share", id: relation?.id, version: relation?.updated_at,
       ...(mode === "address" && !distinct && address ? { address: relationshipAddressPayload(address), contactVersion: initial.contact.updatedAt, otherVersion: other?.updatedAt } : {}),
     };
     const response = await fetch(`/api/contacts/${contact.id}/relationships`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
     const result = await response.json(); if (!response.ok) throw new Error(result.error || "Enregistrement impossible.");
     await onSaved(); onClose();
   } catch (cause) { setError(cause instanceof Error ? cause.message : "Enregistrement impossible."); }
   finally { inFlight.current = false; setBusy(false); }
 }
 return <SpouseDialog title={mode === "link" ? "Lier un conjoint" : mode === "end" ? "Dissocier les contacts" : "Adresse commune"} onClose={onClose} busy={busy}>
   {mode === "link" && <><label className="spouse-search">Nom, téléphone ou courriel<input type="search" value={query} onChange={e => { setQuery(e.target.value); setSelected(null); }} /></label>
     <div className="spouse-candidates">{candidates.map(c => <div key={c.id}><label><input type="radio" name="spouse" checked={selected?.id === c.id} onChange={() => setSelected(c)} /><span><strong>{relationshipContactName(c)}</strong><small>{BROKER_LABELS[c.broker]} · {c.email || c.phone || "Coordonnées non renseignées"}</small></span></label><a href={`/contacts/${c.id}`} target="_blank">Consulter</a></div>)}{query && candidates.length === 0 && <p>Aucune correspondance accessible.</p>}</div>
     {selected && <p className="spouse-summary">Lier <strong>{getContactName(contact)}</strong> et <strong>{getContactName(selected)}</strong> comme conjoints ? Leurs fiches et leurs adresses resteront distinctes.</p>}
   </>}
   {mode === "end" && <p>Retirer le lien conjoint entre {getContactName(contact)} et {other ? relationshipContactName(other) : "ce contact"} ? Les deux fiches, adresses et dossiers seront conservés.</p>}
   {mode === "address" && other && <>
     <p>{situation === "same" ? "Adresse commune détectée. Confirmez-vous le partage de cette résidence ?" : situation === "only-a" || situation === "only-b" ? "Partager cette adresse avec le conjoint ?" : "Choisissez explicitement une résidence commune ou conservez les adresses distinctes."}</p>
     <div className="spouse-address-options">{[initial.contact, other].filter(c => c.address.trim()).map(c => <button type="button" key={c.id} onClick={() => { setAddress(Object.fromEntries(ADDRESS_FIELDS.map(f => [f, c[f]])) as AddressFields); setDistinct(false); }}><strong>Utiliser l’adresse de {relationshipContactName(c)}</strong><span>{getContactAddressLines(c).join(", ")}</span></button>)}
     <button type="button" onClick={() => { setAddress(Object.fromEntries(ADDRESS_FIELDS.map(f => [f, ""])) as AddressFields); setDistinct(false); }}>Saisir une nouvelle adresse commune</button>
     <button type="button" aria-pressed={distinct} onClick={() => { setDistinct(true); setAddress(null); }}>Conserver des adresses distinctes</button></div>
     {address && <div className="address-form-grid">{ADDRESS_FIELDS.map((f, i) => <label key={f}><span>{["Numéro civique", "Rue", "Appartement", "Ville", "Province", "Code postal", "Pays"][i]}</span><input value={address[f]} onChange={e => setAddress({ ...address, [f]: e.target.value })} /></label>)}</div>}
     {address && <p>Cette adresse deviendra principale sur les deux fiches. Les anciennes adresses et les résidences secondaires seront conservées.</p>}
   </>}
   {error && <p role="alert" className="import-error">{error}</p>}
   <footer className="spouse-actions"><button type="button" onClick={onClose} disabled={busy}>ANNULER</button><button type="button" onClick={() => void submit()} disabled={busy || (mode === "link" && !selected) || (mode === "address" && !distinct && !address?.address.trim())}>{busy ? "ENREGISTREMENT…" : mode === "link" ? "LIER CES DEUX CONTACTS" : mode === "end" ? "CONFIRMER LA DISSOCIATION" : distinct ? "GARDER LES ADRESSES DISTINCTES" : "CONFIRMER L’ADRESSE COMMUNE"}</button></footer>
 </SpouseDialog>;
}

export function ContactSpouseSection({ contact, contacts, data, error, onRefresh, listings, transactions }: {
 contact: Contact; contacts: readonly Contact[]; data: RelationshipData | null; error: string; onRefresh: () => Promise<void>;
 listings: readonly Listing[]; transactions: readonly Transaction[];
}) {
 const [mode, setMode] = useState<"link" | "address" | "end" | null>(null);
 const spouse = data?.spouse, relation = data?.relationship;
 const dossiers = spouse ? [
   ...associatedDossiers(listings, contact.id, spouse.id, l => l.ownerContactIds).map(({ item, common, contactId }) => ({ href: `/listings/${item.id}`, title: [item.civicNumber, item.address, item.city].filter(Boolean).join(" "), kind: "Listing", common, contactId })),
   ...associatedDossiers(transactions, contact.id, spouse.id, t => t.contactIds).map(({ item, common, contactId }) => ({ href: `/transactions/${item.id}`, title: item.address, kind: "Transaction", common, contactId })),
 ] : [];
 return <section className="profile-addresses-section spouse-section" aria-label="Conjoint">
   <div className="profile-section-heading"><h2>CONJOINT</h2>{data && !error && !relation && <button type="button" onClick={() => setMode("link")}>+ LIER UN CONJOINT</button>}</div>
   {error ? <p role="alert">{error} <button type="button" onClick={() => void onRefresh()}>RÉESSAYER</button></p> : !data ? <p>Chargement du lien…</p> : !spouse ? <p>Aucun conjoint lié.</p> : <>
     <div className="spouse-identity"><span className="contact-initials" aria-hidden="true">{`${spouse.firstName[0] ?? ""}${spouse.lastName[0] ?? ""}`}</span><div><strong>{relationshipContactName(spouse)}</strong><small>{BROKER_LABELS[spouse.broker]}</small></div><div className="spouse-actions"><a href={`/contacts/${spouse.id}`}>OUVRIR LA FICHE</a><button type="button" onClick={() => setMode("address")}>MODIFIER LE LIEN</button><button type="button" onClick={() => setMode("end")}>DISSOCIER</button></div></div>
     {relation?.shared_address ? <p className="spouse-common"><span>COMMUNE</span> {getContactAddressLines(relationshipAddressFromRow(relation.shared_address)).join(", ")} · Partagée avec <a href={`/contacts/${spouse.id}`}>{relationshipContactName(spouse)}</a></p> : <p>{sharedAddressSituation(data.contact, spouse) === "same" ? "Adresse commune détectée — à confirmer." : "Adresses individuelles."} <button type="button" onClick={() => setMode("address")}>GÉRER L’ADRESSE COMMUNE</button></p>}
     <details><summary>Dossiers immobiliers associés ({dossiers.length})</summary>{dossiers.length === 0 ? <p>Aucun dossier lié aux contacts.</p> : <ul className="spouse-dossiers">{dossiers.map(d => <li key={d.href}><a href={d.href}>{d.title || d.kind}</a><small>{d.kind}{d.common ? " commun vérifié" : ` · ${d.contactId === contact.id ? getContactName(contact) : relationshipContactName(spouse)}`}</small></li>)}</ul>}</details>
   </>}
   {data && data.history.length > 0 && <details><summary>Historique du lien</summary><ul>{data.history.map(h => <li key={h.id}>Lien créé le {new Date(h.created_at).toLocaleDateString("fr-CA")}{h.ended_at ? ` · retiré le ${new Date(h.ended_at).toLocaleDateString("fr-CA")}` : " · actif"}</li>)}</ul></details>}
   {mode && data && <RelationshipEditor key={`${contact.id}:${mode}`} snapshot={data} mode={mode} contact={contact} contacts={contacts} onClose={() => setMode(null)} onSaved={onRefresh} />}
 </section>;
}
