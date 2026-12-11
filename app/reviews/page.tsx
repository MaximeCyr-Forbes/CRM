"use client";

import { useEffect, useRef, useState } from "react";
import { useContacts } from "../contacts-context";
import { useBroker } from "../broker-context";
import { useAuth } from "../auth-context";
import { BROKER_LABELS, getContactName } from "../data/contact-types";
import { normalizeEmail, normalizeName, normalizePhone } from "../lib/contact-normalization";
import { emptyTemplate, type ReviewHistory, type ReviewPreview, type ReviewTemplate } from "../lib/reviews";
import type { WorkingBroker } from "../lib/workspace";
import "./reviews.css";

class RenewalRequired extends Error {}
async function call<T>(input:Record<string,unknown>):Promise<T> {
  const response = await fetch("/api/reviews",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
  const result = await response.json();
  if (!response.ok && result.renew) throw new RenewalRequired(result.error);
  if (!response.ok) throw new Error(result.error || "Demande impossible.");
  return result;
}
const date = (value:string)=>new Date(value).toLocaleString("fr-CA",{dateStyle:"medium",timeStyle:"short"});
const labels = {sent:"Envoyée",pending:"À vérifier dans Gmail",uncertain:"Incertaine",failed:"Refusée"};

type Preview = (ReviewPreview & {sample?:false}) | (Pick<ReviewPreview,"from"|"displayName"|"subject"|"url"|"html"> & {sample:true});

export default function ReviewsPage() {
  const { member } = useAuth();
  const { workingBroker } = useBroker();
  if (!member) return <p>Connectez-vous avec votre compte individuel pour accéder aux avis.</p>;
  const initial = workingBroker && member.brokers.includes(workingBroker) ? workingBroker : member.broker;
  return <Workspace key={member.memberId+initial} initial={initial} brokers={member.brokers}/>;
}

function Workspace({initial,brokers}:{initial:WorkingBroker;brokers:WorkingBroker[]}) {
  const {member} = useAuth();
  const [renew,setRenew] = useState(false);
  const {contacts} = useContacts();
  const [broker,setBroker] = useState(initial);
  const [query,setQuery] = useState("");
  const [id,setId] = useState("");
  const [template,setTemplate] = useState(emptyTemplate);
  const [draft,setDraft] = useState(emptyTemplate);
  const [config,setConfig] = useState(emptyTemplate);
  const [history,setHistory] = useState<ReviewHistory[]>([]);
  const [last,setLast] = useState<string|null>(null);
  const [preview,setPreview] = useState<Preview|null>(null);
  const [busy,setBusy] = useState(true);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [configError,setConfigError] = useState("");
  const editor = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const contact = contacts.find(c=>c.id===id);
  const term = normalizeName(query);
  const phone = /^[\d\s()+.-]+$/.test(query) && normalizePhone(query);
  const matches = query.trim() ? contacts.filter(c=>
    (term && normalizeName(getContactName(c)).includes(term)) ||
    normalizeEmail(c.email || "").includes(normalizeEmail(query)) ||
    (phone && normalizePhone(c.phone || "").includes(phone))) : [];
  const target = {contactId:id,email:contact?.email,broker,version:draft.version,subject:draft.subject,message:draft.message};
  const ready = !!contact?.email && !!template.version && !busy;

  useEffect(()=>{
    let active = true;
    call<{template:ReviewTemplate|null;history:ReviewHistory[]}>({action:"load"}).then(result=>{
      if (!active) return;
      setTemplate(result.template ?? emptyTemplate);
      setDraft(result.template ?? emptyTemplate);
      setHistory(result.history);
    }).catch(()=>{if(active) setError("Impossible de charger les demandes. Rechargez la page.");})
      .finally(()=>{if(active) setBusy(false);});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{
    let active=true;
    setLast(null);
    setPreview(null);
    confirmation.current?.close();
    if (id) call<{date:string|null}>({action:"last",contactId:id}).then(r=>{if(active)setLast(r.date);})
      .catch(()=>{if(active)setError("Dernière demande indisponible.");});
    return ()=>{active=false;};
  },[id,contact?.email,contact?.firstName,contact?.lastName]);

  function resetPreview() { setPreview(null); setError(""); setNotice(""); setRenew(false); }
  async function save() {
    setBusy(true);
    try {
      const saved = await call<ReviewTemplate>({...config,action:"save"});
      setTemplate(saved); setDraft(saved); resetPreview(); editor.current?.close();
      setNotice("Modèle enregistré.");
    } catch(e) { setConfigError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function prepare(selected = broker) {
    resetPreview(); setBusy(true);
    try { setPreview(await call<Preview>(contact ? {...target,broker:selected,action:"preview"} : {action:"sample",broker:selected,version:template.version})); }
    catch(e) { setRenew(e instanceof RenewalRequired); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function send(form:HTMLFormElement) {
    if (sending.current || !preview || preview.sample || !ready) return;
    sending.current=true;
    setBusy(true);
    const fields = new FormData(form);
    const {attempt,expires,proof} = preview;
    try {
      await call({...target,action:"send",attempt,expires,proof,confirmed:true,consent:fields.has("consent"),repeat:fields.has("repeat")});
      setNotice("Demande envoyée.");
      setLast(new Date().toISOString());
    } catch(e) { setRenew(e instanceof RenewalRequired); setError(e instanceof TypeError ? "Envoi incertain. Vérifiez Gmail." : (e as Error).message); }
    finally {
      setPreview(null); confirmation.current?.close();
      try { setHistory((await call<{history:ReviewHistory[]}>({action:"load"})).history); }
      catch { setError("Vérifiez Gmail et rechargez l’historique."); }
      setBusy(false); sending.current=false;
    }
  }
  function fields(value:ReviewTemplate,update:(v:ReviewTemplate)=>void) {
    return <>
      <label>Objet<input required maxLength={250} value={value.subject} onChange={e=>update({...value,subject:e.target.value})}/></label>
      <label>Message<textarea required rows={6} maxLength={10000} value={value.message} onChange={e=>update({...value,message:e.target.value})}/></label>
    </>;
  }
  return <main className="reviews">
    <header><h1>Avis Google</h1><button disabled={busy} onClick={()=>{
      setConfig(template); setConfigError(""); editor.current?.showModal();
    }}>Modifier le message</button></header>
    <section>
      {!busy && !template.version && <p>Configurez votre message pour commencer.</p>}
      {!contact ? <>
        <label>Contact<input ref={search} type="search" placeholder="Rechercher un Contact…" value={query}
          onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Escape")setQuery("");}}/></label>
        {query.trim() && <div className="rv-list">{matches.length===0 && <p>Aucun contact trouvé.</p>}
          {matches.map(c=><button disabled={busy} key={c.id} onClick={()=>{resetPreview();setId(c.id);setQuery("");setDraft(template);}}>
            <strong>{getContactName(c)}</strong> · {BROKER_LABELS[c.broker]}<br/>{c.email || "Sans courriel"}
          </button>)}</div>}
      </> : <div className="rv-choice">
        <strong>{getContactName(contact)}</strong> · {BROKER_LABELS[contact.broker]}
        <p>{contact.email || "Ce Contact n'a pas d'adresse courriel."}</p>
        {last && <p>Dernière demande envoyée le {date(last)}.</p>}
        <footer><a href={"/contacts/"+id}>Ouvrir la fiche</a><button disabled={busy} onClick={()=>{
          setId("");resetPreview();requestAnimationFrame(()=>search.current?.focus());
        }}>Changer de contact</button></footer>
      </div>}
      <label>Expéditeur Gmail<select value={broker} disabled={busy} onChange={e=>{
        const selected = e.target.value as WorkingBroker;
        resetPreview(); setBroker(selected);
        if (preview) void prepare(selected);
      }}>
        {brokers.map(b=><option key={b} value={b}>{BROKER_LABELS[b]}</option>)}
      </select></label>
      {contact && template.version && !preview && <fieldset disabled={busy}>
        {fields(draft,v=>{resetPreview();setDraft(v);})}
        <small>Ajustements pour cette demande seulement. Gmail ajoute votre signature.</small>
      </fieldset>}
      {preview && <div className="rv-choice">
        <p>De · {preview.displayName || BROKER_LABELS[broker]} · {preview.from}</p>
        {preview.sample ? <p>Exemple fictif · Aucun destinataire</p> : <p>À · {preview.name} · {preview.to}</p>}
        <strong>{preview.subject}</strong>
        <iframe title="Message et signature Gmail" sandbox="" referrerPolicy="no-referrer"
          srcDoc={'<!doctype html><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'; img-src https: data:; style-src \'unsafe-inline\'"><style>body{font:small Arial,sans-serif;overflow-wrap:anywhere;color:#222}img{max-width:100%}img::after{content:"Image indisponible"}</style>'+preview.html}/>
        {/<img\b/i.test(preview.html) && <small>Certaines images peuvent être bloquées par le navigateur.</small>}
        {!preview.sample && preview.recent && <p>Une demande a déjà été envoyée dans les 30 derniers jours.</p>}
      </div>}
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {renew && error && member?.broker===broker && <a href={'/api/google-calendar/connect?broker='+broker+'&capability=gmail&mode=reauthorize'}>Réautoriser Google</a>}
      <footer>{preview?.sample ? <button onClick={resetPreview}>Fermer l’aperçu</button> : preview ? <>
        <button disabled={busy} onClick={resetPreview}>Ajuster</button>
        <button className="primary" disabled={!ready} onClick={()=>confirmation.current?.showModal()}>Envoyer la demande</button>
      </> : <button className="primary" disabled={contact ? !ready : busy || !template.version} onClick={()=>void prepare()}>{busy?"Chargement…":"Prévisualiser"}</button>}</footer>
    </section>
    <details><summary>Demandes récentes</summary>
      {!history.length && <p>Aucune demande récente.</p>}
      {history.map((r,i)=>{
        const c=contacts.find(item=>item.id===r.contact_id);
        return c && <p key={i}><a href={"/contacts/"+c.id}>{getContactName(c)}</a> · {labels[r.status]} · {date(r.sent_at || r.created_at)} · {BROKER_LABELS[r.sender_broker]}</p>;
      })}
    </details>
    <dialog ref={editor} aria-labelledby="rv-edit" onCancel={e=>{if(busy)e.preventDefault();}}>
      <form onSubmit={e=>{e.preventDefault();void save();}}>
        <h2 id="rv-edit">Modifier le message de l’équipe</h2>
        {fields(config,setConfig)}
        <small>{"{{firstName}} · {{lastName}} · {{fullName}} · {{googleReviewUrl}}"}</small>
        <label>Lien Google Avis<input required type="url" value={config.url} onChange={e=>setConfig({...config,url:e.target.value})}/></label>
        <small>Vérifiez que le lien ouvre les avis de l’équipe. Sans variable, il sera ajouté en fin de message.</small>
        {configError && <p role="alert">{configError}</p>}
        <footer><button type="button" disabled={busy} onClick={()=>editor.current?.close()}>Annuler</button>
          <button className="primary" disabled={busy}>Enregistrer</button></footer>
      </form>
    </dialog>
    <dialog ref={confirmation} aria-labelledby="rv-confirm" onCancel={e=>{if(busy)e.preventDefault();}} onClose={e=>e.currentTarget.querySelector("form")?.reset()}>
      {preview && !preview.sample && <form onSubmit={e=>{e.preventDefault();void send(e.currentTarget);}}>
        <h2 id="rv-confirm">Envoyer la demande d’avis Google ?</h2>
        <p>À · {preview.name} · {preview.to}</p><p>De · {preview.displayName || BROKER_LABELS[broker]} · {preview.from}</p>
        <label><input type="checkbox" required name="consent"/> J’ai vérifié le consentement du contact et l’absence d’opposition.</label>
        {preview.recent && <label><input type="checkbox" required name="repeat"/> Je confirme une nouvelle demande dans les 30 jours.</label>}
        <footer><button type="button" disabled={busy} onClick={()=>confirmation.current?.close()}>Annuler</button>
          <button className="primary" disabled={busy}>Confirmer l’envoi</button></footer>
      </form>}
    </dialog>
  </main>;
}
