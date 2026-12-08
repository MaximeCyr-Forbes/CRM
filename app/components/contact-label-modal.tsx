"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BROKER_LABELS, getContactName, type Contact } from "../data/contact-types";
import { distributeLabels, formatPostalLabel, MAX_LABELS, postalAddressChoices } from "../lib/postal-labels";
import type { LabelLayout } from "../lib/postal-labels-pdf";
import type { PostalDecision, PostalPlan } from "../lib/postal-households";
import "./contact-labels.css";

export function PrinterIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6z" /></svg>;
}

export function ContactLabelModal({ contacts, filterIds = [], onClose, onExclude, returnTo = "/contacts?labels=1" }: {
  contacts: Contact[]; filterIds?: string[]; onClose: () => void; onExclude?: (id: string) => void; returnTo?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copies, setCopies] = useState(1);
  const [start, setStart] = useState(1);
  const [order, setOrder] = useState("name");
  const [addressIds, setAddressIds] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [layouts, setLayouts] = useState<{ key: string; values: Record<string, { layout: LabelLayout | null; error: string }> } | null>(null);
  const [pdf, setPdf] = useState<{ key: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [decisions, setDecisions] = useState<Record<string, PostalDecision>>({});
  const [revision, setRevision] = useState(0);
  const [serverPlan, setServerPlan] = useState<{ key: string; plan: PostalPlan & { token: string; relationshipsAvailable: boolean } } | null>(null);
  const [planError, setPlanError] = useState("");
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); previous?.focus(); };
  }, []);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);
  const selected = useMemo(() => {
    const values = contacts.filter(contact => !excluded.has(contact.id));
    const filterOrder = new Map(filterIds.map((id, i) => [id, i]));
    if (order === "name") values.sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, "fr-CA"));
    if (order === "broker") values.sort((a, b) => BROKER_LABELS[a.broker].localeCompare(BROKER_LABELS[b.broker], "fr-CA") || getContactName(a).localeCompare(getContactName(b), "fr-CA"));
    if (order === "filter") values.sort((a, b) => (filterOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (filterOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER));
    return values;
  }, [contacts, excluded, order, filterIds]);
  const requestKey = JSON.stringify({ ids: selected.map(contact => contact.id), addresses: addressIds, decisions });
  useEffect(() => {
    const controller = new AbortController();
    setServerPlan(null); setPlanError("");
    const timer = setTimeout(() => {
      fetch("/api/contacts/postal-labels", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: controller.signal,
        body: JSON.stringify({ ...JSON.parse(requestKey), action: "prepare" }) })
        .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Préparation indisponible."); return data; })
        .then(plan => { if (!controller.signal.aborted) setServerPlan({ key: requestKey, plan }); })
        .catch(cause => { if (!controller.signal.aborted) setPlanError(cause instanceof Error ? cause.message : "Préparation indisponible."); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [requestKey, revision]);
  const plan = serverPlan?.key === requestKey ? serverPlan.plan : null;
  const labels = plan?.recipients ?? [];
  const contentKey = JSON.stringify(labels);
  const documentKey = JSON.stringify([requestKey, plan?.token, contentKey, copies, start]);
  useEffect(() => {
    let cancelled = false;
    const snapshot = JSON.parse(contentKey) as ReturnType<typeof formatPostalLabel>[];
    import("../lib/postal-labels-pdf").then(module => module.prepareLabelLayouts(snapshot)).then(results => {
      if (!cancelled) setLayouts({ key: contentKey, values: Object.fromEntries(results.map(result => [result.label.contactId, { layout: result.layout, error: result.error }])) });
    }).catch(() => { if (!cancelled) setError("Impossible de préparer l’aperçu. Réessayez en rouvrant la fenêtre."); });
    return () => { cancelled = true; };
  }, [contentKey]);
  const ready = Boolean(plan) && layouts?.key === contentKey;
  const valid = labels.filter(label => label.status === "complete" && ready && layouts.values[label.contactId]?.layout);
  const invalid = labels.length - valid.length;
  let pages: (typeof labels[number] | null)[][] = [];
  let limitError = "";
  try { pages = distributeLabels(valid, copies, start); } catch (cause) { limitError = (cause as Error).message; }
  const currentPage = Math.min(page, Math.max(0, pages.length - 1));
  const requiresConfirmation = selected.length >= 200 || valid.length * copies >= 200;
  const canGenerate = ready && !plan?.pending && !invalid && valid.length > 0 && !limitError && (!requiresConfirmation || confirmed === documentKey);
  const currentPDF = pdf?.key === documentKey ? pdf.url : null;
  async function generate(alignment = false) {
    if (busy || (!alignment && !canGenerate)) return;
    setBusy(true); setError("");
    try {
      let blob: Blob;
      if (alignment) {
        const module = await import("../lib/postal-labels-pdf");
        const bytes = await module.generateLabelsPDF(module.alignmentLabels(), 1, 1, true);
        blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      } else {
        const response = await fetch("/api/contacts/postal-labels", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          body: JSON.stringify({ ...JSON.parse(requestKey), action: "generate", copies, start, token: plan?.token, ...(confirmed === documentKey ? { confirmedCount: valid.length * copies } : {}) }) });
        if (!response.ok) { const data = await response.json(); setPdf(null); setRevision(value => value + 1); throw new Error(data.error || "Génération impossible."); }
        blob = await response.blob();
      }
      const url = URL.createObjectURL(blob);
      if (alignment) {
        const link = document.createElement("a"); link.href = url; link.download = "test-alignement-basics-31341.pdf"; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else setPdf({ key: documentKey, url });
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function exclude(id: string) { setExcluded(current => new Set([...current, id])); onExclude?.(id); }
  return <dialog className="postal-dialog" ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} aria-labelledby="postal-title">
    <header className="postal-header"><div><p className="section-kicker">BASICS 31341-00 · Lettre · 30 étiquettes</p><h2 id="postal-title">Imprimer des étiquettes</h2></div><button type="button" disabled={busy} onClick={onClose} aria-label="Fermer">×</button></header>
    <p aria-live="polite">Contacts sélectionnés : <strong>{selected.length}</strong> · Couples regroupés : <strong>{plan?.groupedCount ?? "…"}</strong> · Étiquettes à imprimer : <strong>{ready ? valid.length * copies : "…"}</strong> · Feuilles nécessaires : <strong>{pages.length}</strong></p>
    <p>Adresses à corriger : {ready ? invalid : "…"} · Couples à confirmer : {plan?.pending ?? "…"}</p>
    {planError && <p className="postal-error" role="alert">{planError}</p>}
    <button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>Actualiser les destinataires</button>
    {plan && !plan.relationshipsAvailable && <p>Les liens Conjoint ne sont pas disponibles. Seules les étiquettes individuelles peuvent être préparées.</p>}
    {!selected.length && <p>Sélectionnez les contacts avec les cases d’imprimante dans la liste, puis ouvrez « Imprimer la sélection ».</p>}
    <div className="postal-options">
      <label>Exemplaires par contact<input type="number" min="1" max="30" value={copies} onChange={event => setCopies(Number(event.target.value))} /></label>
      <label>Ordre des étiquettes<select value={order} onChange={event => setOrder(event.target.value)}><option value="name">Nom du contact, A à Z</option><option value="selection">Ordre de sélection</option><option value="filter">Ordre actuel du filtre</option><option value="broker">Courtier</option></select></label>
      <fieldset><legend>Commencer à l’étiquette nº {start}</legend><div className="postal-start-grid">{Array.from({ length: 30 }, (_, index) => <button type="button" key={index} aria-pressed={start === index + 1} aria-label={`Commencer à l’étiquette ${index + 1}`} onClick={() => setStart(index + 1)}>{index + 1}</button>)}</div><small>Gauche → droite, haut → bas.</small></fieldset>
    </div>
    {!!plan?.couples.length && <section aria-label="Adresses des conjoints"><h3>Conjoints et adresse commune</h3><div className="postal-recipients">{plan.couples.map(couple => <article key={couple.id}>
      <strong>{couple.names.join(" ET ")}</strong>
      <p>{couple.situation === "confirmed" ? "Adresse commune confirmée dans le CRM." : couple.situation === "same" ? "Les adresses principales concordent. Confirmez cette adresse avant génération." : "Ces conjoints possèdent des adresses différentes. Quelle adresse utiliser ?"}</p>
      {couple.sharedLines.length > 0 && <pre>{couple.sharedLines.join("\n")}</pre>}
      <p>{couple.names[0]}</p><pre>{couple.firstLines.join("\n") || "Adresse absente"}</pre>
      <p>{couple.names[1]}</p><pre>{couple.secondLines.join("\n") || "Adresse absente"}</pre>
      <label>Choix pour cette impression<select value={couple.mode} onChange={event => setDecisions(current => ({ ...current, [couple.id]: { mode: event.target.value as PostalDecision["mode"], version: couple.version } }))}>
        <option value="pending" disabled>Choisir une option</option>
        {couple.situation === "confirmed" && <option value="shared" disabled>Adresse commune officielle</option>}
        {couple.situation === "same" && <option value="confirm">Confirmer l’adresse commune</option>}
        <option value="first">Adresse du premier contact</option><option value="second">Adresse du deuxième contact</option>
        <option value="separate">Imprimer séparément — deux étiquettes distinctes</option><option value="exclude">Exclure ce couple pour le moment</option>
      </select></label>
      {couple.situation === "confirmed" && couple.mode !== "shared" && <button type="button" onClick={() => setDecisions(current => { const next = { ...current }; delete next[couple.id]; return next; })}>Utiliser l’adresse commune officielle</button>}
    </article>)}</div></section>}
    <details open={invalid > 0}><summary>Choisir une autre adresse individuelle ({selected.length})</summary>
      {ready && invalid > 0 && <p role="status">{invalid} contact(s) nécessitent une correction ou une exclusion avant génération.</p>}
      <div className="postal-recipients">{selected.map((contact) => {
        const label = formatPostalLabel(contact, addressIds[contact.id]);
        const choices = postalAddressChoices(contact);
        const layoutError = ready ? layouts?.values[contact.id]?.error : "";
        return <article key={contact.id}><strong>{getContactName(contact)}</strong><label>Adresse à imprimer<select value={addressIds[contact.id] ?? choices.find(item => item.isPrimary)?.id ?? ""} onChange={event => setAddressIds(current => ({ ...current, [contact.id]: event.target.value }))}><option value="" disabled>Choisir une adresse</option>{choices.map(address => <option key={address.id} value={address.id}>{address.isPrimary ? "Adresse principale" : address.label} — {[address.apartment, address.civicNumber, address.address, address.city].filter(Boolean).join(" ")}</option>)}</select></label><pre>{label.lines.join("\n")}</pre><p className="postal-error">{[...label.issues, layoutError].filter(Boolean).join(" ")}</p><a href={`/contacts/${encodeURIComponent(contact.id)}?returnTo=${encodeURIComponent(returnTo)}`}>Ouvrir la fiche</a><button type="button" onClick={() => exclude(contact.id)}>Exclure de l’impression</button></article>;
      })}</div>
    </details>
    <details open><summary>Destinataires postaux finaux ({labels.length})</summary><div className="postal-recipients">{labels.map(label => <article key={label.contactId}>
      <strong>{label.grouped ? "Conjoints regroupés" : "Destinataire individuel"}</strong><pre>{label.lines.join("\n")}</pre>
      <p className="postal-error">{[...label.issues, ready ? layouts?.values[label.contactId]?.error : ""].filter(Boolean).join(" ")}</p>
      {label.memberIds.map(id => <a key={id} href={`/contacts/${encodeURIComponent(id)}?returnTo=${encodeURIComponent(returnTo)}`}>Ouvrir la fiche · {label.names[label.memberIds.indexOf(id)]} </a>)}
    </article>)}</div></details>
    <section aria-label="Aperçu avant impression"><div className="postal-preview-nav"><h3>Aperçu avant impression</h3><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Précédente</button><span>Feuille {pages.length ? currentPage + 1 : 0} / {pages.length}</span><button type="button" disabled={currentPage >= pages.length - 1} onClick={() => setPage(currentPage + 1)}>Suivante</button></div>
      <p>Les cadres servent uniquement à l’aperçu. Les adresses signalées sont exclues de cet aperçu.</p>
      <div className="postal-preview-scroll"><svg className="postal-sheet" viewBox="0 0 612 792" role="img" aria-label={`Aperçu de la feuille ${currentPage + 1}`}>
        <rect width="612" height="792" fill="white" />
        {Array.from({ length: 30 }, (_, slot) => {
          const x = 13.5 + slot % 3 * 198; const y = 36 + Math.floor(slot / 3) * 72;
          const label = pages[currentPage]?.[slot]; const layout = label && ready ? layouts.values[label.contactId]?.layout : null;
          return <g key={slot}><rect x={x} y={y} width="189" height="72" fill="none" stroke="#ddd" strokeWidth="0.5" />{layout ? layout.lines.map((line, i) => <text key={i} x={x + 8} y={y + 8 + layout.size + i * layout.lineHeight} fontFamily="Helvetica, Arial, sans-serif" fontSize={layout.size} fill="black" xmlSpace="preserve">{line}</text>) : <text x={x + 8} y={y + 15} fill="#aaa" fontSize="8">{slot + 1} · vide</text>}</g>;
        })}
      </svg></div>
    </section>
    {requiresConfirmation && <label className="postal-confirm"><input type="checkbox" checked={confirmed === documentKey} onChange={event => setConfirmed(event.target.checked ? documentKey : "")} />Je confirme {selected.length} contacts et {valid.length * copies} étiquettes sur {pages.length} feuilles.</label>}
    <p className="postal-error" role="alert">{error || limitError}</p>
    <p>Choisir Papier Lettre et Taille réelle 100 %. Désactiver Ajuster à la page.</p>
    <p>Première utilisation : imprimer le test sur papier ordinaire et le superposer à une feuille BASICS pour vérifier l’alignement.</p>
    <footer className="postal-footer"><button type="button" disabled={busy} onClick={onClose}>Annuler</button><button type="button" disabled={busy} onClick={() => void generate(true)}>Test d’alignement</button><button type="button" disabled={busy || !canGenerate} onClick={() => void generate()}>{busy ? "Préparation…" : "Générer le PDF"}</button>{currentPDF && <><a href={currentPDF} download="etiquettes-basics-31341.pdf">Télécharger le PDF</a><a href={currentPDF} target="_blank" rel="noopener noreferrer">Imprimer (ouvrir le PDF)</a></>}</footer>
    <small>Maximum {MAX_LABELS} étiquettes par document. Aucun contact n’est modifié.</small>
  </dialog>;
}
