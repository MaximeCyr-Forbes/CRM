import { validateGmailMessage, type GmailMessageInput } from "../email/validation";
export { validateGmailMessage, type GmailMessageInput } from "../email/validation";
import type { CalendarBroker } from "../../data/calendar-types";
import type { GoogleConnectionRow } from "../google/connection";
import { getGoogleConnection, googleAuthenticatedRequest } from "../google/connection";
import { GMAIL_SEND_SCOPE, GMAIL_SETTINGS_BASIC_SCOPE } from "./scopes";

export { GMAIL_SEND_SCOPE, GMAIL_SETTINGS_BASIC_SCOPE } from "./scopes";

const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const GMAIL_SEND_AS_URL = "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs";
const EMAIL_PATTERN = /^[^\s@<>,;:\"()[\]\\]+@[^\s@<>,;:\"()[\]\\]+\.[^\s@<>,;:\"()[\]\\]+$/;

export class GmailNotEnabledError extends Error {}
export class GmailAuthorizationRequiredError extends Error {}
export class GmailSignatureAuthorizationRequiredError extends Error {}
export class GmailSendError extends Error {}
export class GmailSendUncertainError extends Error {}


export type GmailSendAsIdentity = {
  sendAsEmail: string;
  displayName?: string;
  replyToAddress?: string;
  signature?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
  verificationStatus?: string;
};

function utf8ToBase64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function toBase64Url(value: string) {
  return utf8ToBase64(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function wrapBase64(value: string) {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'");
}

export function gmailSignatureHtmlToText(signature: string) {
  return decodeHtmlEntities(
    signature
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(?:div|p|li|tr|table|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function gmailSignatureLinks(signature: string) {
  const links = [];
  for (const [,attrs,content] of signature.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const match = attrs.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!match) continue;
    const href = decodeHtmlEntities(match[1] ?? match[2] ?? match[3]).trim();
    const alt = content.match(/\balt=["']([^"']*)/i)?.[1] ?? "";
    links.push({href,label:gmailSignatureHtmlToText(content) + " " + alt});
  }
  return links;
}

export function escapeGmailMessageHtml(message: string) {
  return message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\r\n|\r|\n/g, "<br>");
}

export function gmailMessageHtml(message: string, identity: GmailSendAsIdentity | null, reviewUrl?: string) {
  const signature = identity?.signature?.trim() ? identity.signature : "";
  let body = escapeGmailMessageHtml(message);
  if (reviewUrl?.startsWith("https://")) {
    const href = escapeGmailMessageHtml(reviewUrl);
    const link = (label: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    // The plain-text alternative keeps the URL on its own line.
    const suffix = "<br><br>" + href;
    if (body.includes("ci-dessous.") && body.endsWith(suffix)) {
      body = body.slice(0, -suffix.length).replace("ci-dessous.", () => "ci-" + link("dessous") + ".");
    } else if (!body.includes(href)) {
      // Gmail already supplies the URL in the signature and plain-text alternative.
      body = body.replace("dans notre signature ci-dessous.", () => "dans notre signature ci-" + link("dessous") + ".");
    } else {
      body = body.replace(href, () => link(href));
    }
  }
  return `<div dir="ltr">${body}${signature ? `<br><br>${signature}` : ""}</div>`;
}

function formatMailbox(identity: GmailSendAsIdentity) {
  const email = identity.sendAsEmail.trim();
  if (!EMAIL_PATTERN.test(email) || /[\r\n]/.test(email)) return null;
  const displayName = identity.displayName?.replace(/[\r\n]+/g, " ").trim();
  return displayName ? `=?UTF-8?B?${utf8ToBase64(displayName)}?= <${email}>` : email;
}

export function selectGmailSendAsIdentity(
  identities: GmailSendAsIdentity[],
  googleAccountEmail: string,
  preferDefault = true,
) {
  const accountEmail = googleAccountEmail.trim().toLocaleLowerCase("en");
  const account = identities.find(i => i.sendAsEmail.trim().toLowerCase() === accountEmail);
  const defaults = identities.filter(i => i.isDefault === true);
  if (defaults.length > 1) return null;
  const selected = (preferDefault ? defaults[0] ?? account : account ?? defaults[0])
    ?? identities.find(i => i.isPrimary === true);
  if (!selected || !formatMailbox(selected)) return null;
  // Gmail can omit verificationStatus on the authenticated mailbox itself.
  if (selected.verificationStatus === "accepted") return selected;
  return selected.verificationStatus === undefined && (selected === account || selected.isPrimary === true)
    ? selected : null;
}


export function buildGmailRawMessage(
  input: GmailMessageInput,
  identity: GmailSendAsIdentity | null = null,
  boundary = `=_Forbes_${crypto.randomUUID().replace(/-/g, "")}`,
  reviewUrl?: string,
) {
  const { to, subject, message } = validateGmailMessage(input);
  const signatureHtml = identity?.signature?.trim() ? identity.signature : "";
  let signatureText = signatureHtml ? gmailSignatureHtmlToText(signatureHtml) : "";
  if (reviewUrl) {
    for (const {href} of gmailSignatureLinks(signatureHtml)) {
      if (/^https?:\/\/\S+$/i.test(href) && !signatureText.includes(href) && !message.includes(href))
        signatureText += "\r\n" + href;
    }
  }
  const normalizedMessage = message.replace(/\r\n|\r|\n/g, "\r\n");
  const textBody = `${normalizedMessage}${signatureText ? `\r\n\r\n${signatureText}` : ""}`;
  const htmlBody = gmailMessageHtml(message, identity, reviewUrl);
  const mailbox = identity ? formatMailbox(identity) : null;
  const replyTo = identity?.replyToAddress?.trim();
  const headers = [
    ...(mailbox ? [`From: ${mailbox}`] : []),
    `To: ${to}`,
    ...(replyTo && EMAIL_PATTERN.test(replyTo) && !/[\r\n]/.test(replyTo) ? [`Reply-To: ${replyTo}`] : []),
    `Subject: =?UTF-8?B?${utf8ToBase64(subject)}?=`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const mime = [
    ...headers,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(utf8ToBase64(textBody)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(utf8ToBase64(htmlBody)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return toBase64Url(mime);
}

async function loadGmailSendAsIdentity(connection: GoogleConnectionRow, preferDefault: boolean) {
  const response = await googleAuthenticatedRequest(connection, GMAIL_SEND_AS_URL, {method:"GET",cache:"no-store"});
  const denied = response.status === 403 ? await response.json().catch(()=>null) : null;
  if (response.status === 401 || denied?.error?.errors?.some((e:{reason:string})=>e.reason==="insufficientPermissions")
      || denied?.error?.details?.some((e:{reason:string})=>e.reason==="ACCESS_TOKEN_SCOPE_INSUFFICIENT")) {
    throw new GmailSignatureAuthorizationRequiredError("La signature Gmail doit être autorisée pour ce courtier.");
  }
  if (!response.ok) throw new GmailSendError("La signature Gmail n’a pas pu être récupérée.");
  const result = (await response.json()) as { sendAs?: GmailSendAsIdentity[] };
  return selectGmailSendAsIdentity(result.sendAs ?? [], connection.google_account_email, preferDefault);
}

export async function prepareGmailSender(broker: CalendarBroker, preference: "account" | "default" = "account") {
  const connection = await getGoogleConnection(broker);
  if (!connection || !connection.scopes.includes(GMAIL_SEND_SCOPE)) {
    throw new GmailNotEnabledError("Gmail n’est pas activé pour ce courtier.");
  }
  if (!connection.scopes.includes(GMAIL_SETTINGS_BASIC_SCOPE)) {
    throw new GmailSignatureAuthorizationRequiredError("La signature Gmail doit être autorisée pour ce courtier.");
  }

  const identity = await loadGmailSendAsIdentity(connection, preference === "default");
  if (!identity || !formatMailbox(identity)) throw new GmailSendError("Identité Gmail indisponible.");
  return { connection, identity };
}

export async function sendPreparedGmailMessage(sender: Awaited<ReturnType<typeof prepareGmailSender>>, input: GmailMessageInput, reviewUrl?: string) {
  const { connection, identity } = sender;
  const raw = buildGmailRawMessage(input, identity, undefined, reviewUrl);
  let response: Response;
  try {
    response = await googleAuthenticatedRequest(connection, GMAIL_SEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
  } catch {
    throw new GmailSendUncertainError("Réponse Gmail inconnue. Vérifiez les messages envoyés avant toute nouvelle tentative.");
  }
  if (response.status >= 500) throw new GmailSendUncertainError("Réponse Gmail incertaine. Vérifiez les messages envoyés.");
  if (response.status === 403) {
    throw new GmailAuthorizationRequiredError("L’autorisation Gmail doit être renouvelée.");
  }
  if (!response.ok) throw new GmailSendError("Le courriel n’a pas pu être envoyé.");

  const result = (await response.json().catch(() => ({}))) as { id?: string; threadId?: string };
  if (!result.id) throw new GmailSendUncertainError("Confirmation Gmail incomplète. Vérifiez les messages envoyés.");
  return {
    id: result.id ?? null,
    threadId: result.threadId ?? null,
    senderEmail: identity?.sendAsEmail ?? connection.google_account_email,
  };
}

export async function sendGmailMessage(broker: CalendarBroker, input: GmailMessageInput) {
  return sendPreparedGmailMessage(await prepareGmailSender(broker), input);
}
