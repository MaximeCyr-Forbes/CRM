import { resolveEmailTemplate, emailContactValues, type EmailTemplateContact } from "./email/template";
import { validateGmailMessage } from "./email/validation";
import type { WorkingBroker } from "./workspace";

export type ReviewTemplate = { subject: string; message: string; url: string; version: string | null };
export type ReviewHistory = { contact_id: string; sender_broker: WorkingBroker; created_at: string; sent_at: string | null; status: "pending" | "sent" | "failed" | "uncertain" };
export type ReviewPreview = { from: string; displayName?: string; to: string; name: string; subject: string; message: string; html: string; url: string; recent: boolean; attempt: string; expires: number; proof: string };
export const emptyTemplate: ReviewTemplate = { subject: "", message: "", url: "", version: null };
export class ReviewError extends Error {}

// Inspect Gmail's links without ever rewriting the signature.
export function reviewMessage(message:string, url:string, links:{href:string;label:string}[]) {
  let found = false;
  for (const {href,label} of links) {
    if (isGoogleReviewUrl(href)) {
      if (found) throw new ReviewError("Plusieurs liens d’avis dans la signature Gmail. Vérifiez la signature.");
      found = true;
    } else if (/g\.page\/|writereview|lrd=|maps\.app\.goo\.gl|[/?#]reviews?\b/i.test(href) ||
        /\b(avis|reviews?|évaluation)\b|[⭐★]/i.test(label)) {
      throw new ReviewError("Impossible de confirmer la destination du lien d’avis dans la signature Gmail.");
    }
  }
  if (!found) return message.replace("le lien dans notre signature ci-dessous.", "le lien ci-dessous.");
  const [before,after] = message.split(url);
  return (before.trimEnd().replace(/ *:$/, "") + (after || "")).trim()
    .replace(/le lien ci-dessous[.:]?$/im, "le lien dans notre signature ci-dessous.");
}

/** Allow only Google review destinations, including legacy Google search review deep links. */
export function isGoogleReviewUrl(value: string): boolean {
  try {
    const link = new URL(value);
    if (/[\s\\<>"']/.test(value) || !value.startsWith("https://") ||
        new Set(link.searchParams.keys()).size !== link.searchParams.size) return false;
    if (link.protocol !== "https:" || link.username || link.password || link.port) return false;
    if (link.hostname === "search.google.com")
      return link.pathname === "/local/writereview" && link.searchParams.get("placeid") === "ChIJX19CbPgvyUwRN19eNoVfpMw" &&
        [...link.searchParams.keys()].every(key => key === "placeid") && !link.hash;
    // Google Business review links can also open the review composer through #lrd.
    if (link.hostname === "www.google.com" || link.hostname === "google.com") {
      const allowed = new Set(["hl", "gl", "q", "ludocid", "lsig", "utm_source", "sec_src"]);
      return link.pathname === "/search" && link.hash === "#lrd=0x4cc92ff86c425f5f:0xcca45f85365e5f37,3" &&
        link.searchParams.get("ludocid") === "14746016105665290039" && Boolean(link.searchParams.get("q")?.trim()) &&
        [...link.searchParams.keys()].every(key => allowed.has(key));
    }
    return false;
  } catch {
    return false;
  }
}

export function checkTemplate({subject,message,url}: Omit<ReviewTemplate,"version">) {
  if (!subject.trim() || !message.trim() || !url) throw new ReviewError("Configurez votre message pour commencer.");
  if (!isGoogleReviewUrl(url))
    throw new ReviewError("Utilisez le lien Google Avis de l’équipe.");
  if (/\{\{\s*googleReviewUrl\s*\}\}/.test(subject) ||
      (message.match(/\{\{\s*googleReviewUrl\s*\}\}/g)?.length ?? 0) > 1)
    throw new ReviewError("Insérez le lien une seule fois dans le message.");
  if (/[\r\n]/.test(subject) || subject.length > 250 || message.length > 10000)
    throw new ReviewError("Vérifiez la longueur du message et l’objet sur une seule ligne.");
  const rest = (subject + "\n" + message).replace(/\{\{\s*(firstName|lastName|fullName|googleReviewUrl)\s*\}\}/g,"");
  if (/[{}]/.test(rest)) throw new ReviewError("Variable inconnue ou incomplète.");
  if (/https?:\/\/|www\./i.test(rest)) throw new ReviewError("Utilisez le champ Lien Google Avis pour le lien.");
}

export function renderReview(template: ReviewTemplate, contact: EmailTemplateContact) {
  checkTemplate(template);
  const {firstName,lastName,fullName,email} = emailContactValues(contact);
  const values = {firstName,lastName,fullName,googleReviewUrl:template.url};
  const subject = resolveEmailTemplate(template.subject,values);
  let message = resolveEmailTemplate(template.message,values);
  if (/\{\{\s*firstName\s*\}\}/.test(subject + message)) throw new ReviewError("Prénom manquant.");
  if (!message.includes(template.url)) message += "\n\n" + template.url;
  if (message.split(template.url).length !== 2) throw new ReviewError("Lien Google Avis en double.");
  try { return validateGmailMessage({to:email,subject,message}); }
  catch (error) { throw new ReviewError((error as Error).message); }
}
