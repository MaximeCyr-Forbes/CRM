import { withCRMIdentity } from '../../../lib/auth/route';
import {
  normalizeClientProvenance,
  type ContactAddressInput,
  type ContactBroker,
  type ContactUpdate,
  type DraftMergeSelection,
} from "../../../data/contact-types";
import { isSameOriginRequest } from "../../../lib/google-calendar/config";
import {
  mergeDraftIntoContact,
  mergeExistingContacts,
} from "../../../lib/contacts/server-service";
import { requireApiAccess } from "../../../lib/crm-access";
import { ADDRESS_FIELDS } from "../../../lib/contact-addresses";

export const dynamic = "force-dynamic";

function isBroker(value: unknown): value is ContactBroker {
  return value === "france" || value === "maxime" || value === "sandrine" || value === "unassigned";
}

function parseValues(value: unknown): ContactUpdate | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  let clientProvenance: ContactUpdate["clientProvenance"];
  try {
    clientProvenance = normalizeClientProvenance(data.clientProvenance);
  } catch {
    return null;
  }
  if (
    typeof data.firstName !== "string" ||
    typeof data.lastName !== "string" ||
    typeof data.phone !== "string" ||
    typeof data.email !== "string" ||
    typeof data.birthDate !== "string" ||
    typeof data.mortgageRenewalDate !== "string" ||
    typeof data.civicNumber !== "string" ||
    typeof data.address !== "string" ||
    typeof data.apartment !== "string" ||
    typeof data.city !== "string" ||
    typeof data.province !== "string" ||
    typeof data.postalCode !== "string" ||
    typeof data.country !== "string" ||
    !isBroker(data.broker) ||
    ![null, "buyer", "seller", "buyer_seller"].includes(data.clientType as null | string) ||
    ![null, "hot", "warm", "cold"].includes(data.priority as null | string) ||
    !["active", "inactive"].includes(data.status as string)
  ) return null;
  return { ...data, clientProvenance } as ContactUpdate;
}

async function POSTHandler(request: Request) {
  const access = await requireApiAccess();
  if (access.response) return access.response;
  if (!isSameOriginRequest(request)) {
    return Response.json({ error: "Origine refusée." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const mode = body?.mode;
  const targetId = typeof body?.targetId === "string" ? body.targetId : "";
  const values = parseValues(body?.values);
  if (!targetId || !values) {
    return Response.json({ error: "Fusion invalide." }, { status: 400 });
  }

  try {
    if (mode === "existing") {
      const sourceId = typeof body?.sourceId === "string" ? body.sourceId : "";
      const followUpSource =
        body?.followUpSource === "target" || body?.followUpSource === "source"
          ? body.followUpSource
          : null;
      if (!sourceId) return Response.json({ error: "Doublon invalide." }, { status: 400 });
      if (sourceId === targetId || typeof body?.targetVersion !== "string" || typeof body?.sourceVersion !== "string" ||
          !Array.isArray(body.addresses) || body.addresses.some((address) => !address || typeof address !== "object" ||
            ADDRESS_FIELDS.some((field) => typeof address[field] !== "string") || typeof address.isPrimary !== "boolean") ||
          (body.nextFollowUpDate !== null && (typeof body.nextFollowUpDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.nextFollowUpDate)))) {
        return Response.json({ error: "Rechargez les deux fiches avant de confirmer la fusion." }, { status: 400 });
      }
      const contact = await mergeExistingContacts({
        targetId,
        sourceId,
        values,
        followUpSource,
        mergedByUserId: null,
        targetVersion: body.targetVersion,
        sourceVersion: body.sourceVersion,
        nextFollowUpDate: body.nextFollowUpDate as string | null,
        addresses: Array.isArray(body?.addresses) ? body.addresses as ContactAddressInput[] : undefined,
      });
      return Response.json({ contact });
    }

    if (mode === "draft") {
      const incomingDraft =
        body?.incomingDraft && typeof body.incomingDraft === "object"
          ? (body.incomingDraft as Record<string, unknown>)
          : null;
      const nextFollowUpDate =
        typeof body?.nextFollowUpDate === "string" ? body.nextFollowUpDate : null;
      if (!incomingDraft) {
        return Response.json({ error: "Nouveau contact invalide." }, { status: 400 });
      }
      const contact = await mergeDraftIntoContact(
        targetId,
        { ...values, nextFollowUpDate } as DraftMergeSelection,
        incomingDraft,
        null,
        Array.isArray((body?.values as Record<string, unknown> | undefined)?.addresses)
          ? (body?.values as Record<string, unknown>).addresses as ContactAddressInput[]
          : undefined,
      );
      return Response.json({ contact });
    }

    return Response.json({ error: "Mode de fusion invalide." }, { status: 400 });
  } catch (error) {
    const code = error && typeof error === "object" && "message" in error ? String(error.message) : "";
    const explanations: Record<string, string> = {
      MERGE_STALE: "Une fiche a changé. Rechargez les contacts et vérifiez de nouveau la fusion.",
      RELATIONSHIP_CONFLICT: "Les fiches ont des liens conjoints incompatibles. Vérifiez-les avant de fusionner. Aucune donnée modifiée.",
      RELATIONSHIP_FORBIDDEN: "Un lien conjoint n’est pas accessible. Aucune fusion effectuée.",
      MERGE_FORBIDDEN: "Vous n’avez pas accès aux deux contacts.",
      MERGE_GOOGLE_PENDING: "Une fusion précédente attend sa réconciliation Google. Réessayez sa synchronisation avant une nouvelle fusion.",
      MERGE_FINALIZED_TRANSACTION: "Ce contact est lié à une transaction finalisée. Ses participants sont protégés : aucune fusion effectuée.",
      MERGE_HISTORY_CONFLICT: "Les deux fiches ont un historique pour la même occurrence. Un rapprochement est nécessaire ; aucune donnée n’a été modifiée.",
      MERGE_SOURCE_MISSING: "Le doublon n’existe plus. Rechargez les contacts.",
    };
    console.error("Fusion contact refusée:", Object.hasOwn(explanations, code) ? code : "MERGE_DATABASE_ERROR");
    return Response.json(
      { error: explanations[code] ?? "La fusion n’a pas pu être terminée sans risque de perte. Rechargez les fiches avant de réessayer." },
      { status: code === "MERGE_FORBIDDEN" ? 403 : 409 },
    );
  }
}

export const POST = withCRMIdentity(POSTHandler);
