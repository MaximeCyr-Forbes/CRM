import { resolveEmailTemplate, emailContactValues, type EmailTemplateContact } from "./email/template";
import { validateGmailMessage } from "./email/validation";
import type { WorkingBroker } from "./workspace";

export type ReviewTemplate = { subject: string; message: string; url: string; version: string | null };
export type ReviewHistory = { contact_id: string; sender_broker: WorkingBroker; created_at: string; sent_at: string | null; status: "pending" | "sent" | "failed" | "uncertain" };
export type ReviewPreview = { from: string; to: string; name: string; subject: string; message: string; html: string; url: string; recent: boolean; attempt: string; expires: number; proof: string };
export const emptyTemplate: ReviewTemplate = { subject: "", message: "", url: "", version: null };
export class ReviewError extends Error {}

/** Allow only Google review destinations, including legacy Google search review deep links. */
export function isGoogleReviewUrl(value: string): boolean {
  try {
    const link = new URL(value);
    if (link.protocol !== "https:" || link.username || link.password || link.port) return false;
    if (link.hostname === "g.page")
      return /^\/r\/[\w-]+\/review$/.test(link.pathname) && !link.search && !link.hash;
    if (link.hostname === "search.google.com")
      return link.pathname === "/local/writereview" && /^[\w-]+$/.test(link.searchParams.get("placeid") ?? "") &&
        [...link.searchParams.keys()].every(key => key === "placeid") && !link.hash;
    // Google Business review links can also open the review composer through #lrd.
    if (link.hostname === "www.google.com" || link.hostname === "google.com") {
      const allowed = new Set(["hl", "gl", "q", "ludocid", "lsig", "utm_source", "sec_src"]);
      return link.pathname === "/search" && /^#lrd=0x[0-9a-f]+:0x[0-9a-f]+,3$/i.test(link.hash) &&
        /^\d{6,25}$/.test(link.searchParams.get("ludocid") ?? "") && Boolean(link.searchParams.get("q")?.trim()) &&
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
  try { return validateGmailMessage({to:email,subject,message}); }
  catch (error) { throw new ReviewError((error as Error).message); }
}
