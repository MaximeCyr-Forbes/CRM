import { resolveEmailTemplate, emailContactValues, type EmailTemplateContact } from "./email/template";
import { validateGmailMessage } from "./email/validation";
import type { WorkingBroker } from "./workspace";

export type ReviewTemplate = { subject: string; message: string; url: string; version: string | null };
export type ReviewHistory = { contact_id: string; sender_broker: WorkingBroker; created_at: string; sent_at: string | null; status: "pending" | "sent" | "failed" | "uncertain" };
export type ReviewPreview = { from: string; to: string; name: string; subject: string; message: string; html: string; url: string; recent: boolean; attempt: string; expires: number; proof: string };
export const emptyTemplate: ReviewTemplate = { subject: "", message: "", url: "", version: null };
export class ReviewError extends Error {}

export function checkTemplate({subject,message,url}: Omit<ReviewTemplate,"version">) {
  if (!subject.trim() || !message.trim() || !url) throw new ReviewError("Configurez votre message pour commencer.");
  if (!/^https:\/\/(?:g\.page\/r\/[\w-]+\/review|search\.google\.com\/local\/writereview\?placeid=[\w-]+)$/.test(url))
    throw new ReviewError("Utilisez le lien direct de dépôt d’avis Google de l’équipe.");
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
