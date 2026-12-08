"use client";
import { useEffect, useRef, useState } from "react";
import "./contact-labels.css";

export function ContactWorksheetModal({ selectedIds, filteredIds, onClose }: { selectedIds: string[]; filteredIds: string[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"selected" | "filtered" | "all">(() => selectedIds.length ? "selected" : "filtered");
  const activeMode = mode;
  const key = JSON.stringify({ mode: activeMode, ids: activeMode === "all" ? [] : activeMode === "selected" ? selectedIds : filteredIds });
  const [plan, setPlan] = useState<{ key: string; count: number; token: string } | null>(null);
  const [confirmed, setConfirmed] = useState("");
  const [pdf, setPdf] = useState<{ key: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const current = plan?.key === key ? plan : null;
  const documentKey = JSON.stringify([key, current?.token]);
  const currentPDF = pdf?.key === documentKey ? pdf.url : null;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); previous?.focus(); };
  }, []);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);
  useEffect(() => {
    const controller = new AbortController(); setPlan(null); setConfirmed(""); setError("");
    fetch("/api/contacts/worksheet", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: controller.signal, body: JSON.stringify({ ...JSON.parse(key), action: "prepare" }) })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); return data; })
      .then(data => { if (!controller.signal.aborted) setPlan({ ...data, key }); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Préparation indisponible."); });
    return () => controller.abort();
  }, [key, revision]);
  async function preview() {
    if (!current?.count || confirmed !== documentKey || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/contacts/worksheet", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ ...JSON.parse(key), action: "generate", token: current.token, confirmedCount: current.count }) });
      if (!response.ok) { const data = await response.json(); setPdf(null); setRevision(value => value + 1); throw new Error(data.error); }
      setPdf({ key: documentKey, url: URL.createObjectURL(await response.blob()) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Génération impossible."); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="postal-dialog" aria-labelledby="worksheet-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="postal-header"><h2 id="worksheet-title">Feuille de sélection</h2><button type="button" aria-label="Fermer" disabled={busy} onClick={onClose}>×</button></header>
    <div className="postal-options"><label>Contacts<select disabled={busy} value={activeMode} onChange={event => setMode(event.target.value as typeof mode)}>
      <option value="selected" disabled={!selectedIds.length}>Contacts sélectionnés</option><option value="filtered">Tous les résultats filtrés</option><option value="all">Tous les contacts accessibles</option>
    </select></label><p>Tri : alphabétique, nom puis prénom<br />Mise en page : compacte · deux colonnes · Lettre</p></div>
    <p aria-live="polite">{current ? `${current.count} contacts à imprimer` : "Vérification des contacts accessibles…"}</p>
    <p>Une case vide par personne. Adresses principales uniquement ; les adresses incomplètes sont signalées sur la feuille.</p>
    {current && current.count > 0 && <label className="postal-confirm"><input type="checkbox" disabled={busy} checked={confirmed === documentKey} onChange={event => setConfirmed(event.target.checked ? documentKey : "")} />Je confirme les {current.count} contacts à imprimer.</label>}
    {error && <p role="alert" className="postal-error">{error}</p>}
    {currentPDF && <><iframe title="Aperçu de la feuille de sélection" src={currentPDF} style={{ width: "100%", height: "55vh", border: "1px solid #ddd" }} /><p><a href={currentPDF} target="_blank" rel="noopener noreferrer">Ouvrir l’aperçu PDF</a></p></>}
    <footer className="postal-footer"><button type="button" disabled={busy} onClick={onClose}>Annuler</button><button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>Actualiser</button><button type="button" disabled={busy || !current?.count || confirmed !== documentKey} onClick={() => void preview()}>{busy ? "Préparation…" : "Prévisualiser"}</button>{currentPDF && <a href={currentPDF} download="selection-postale-contacts.pdf">Télécharger PDF</a>}</footer>
  </dialog>;
}
