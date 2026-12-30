import { HttpsError, onCall } from "firebase-functions/https";
import { db } from "../firebase.js";
import { assertOwnerScopeAccess, requireRole } from "../lib/auth.js";
import { nowIso } from "../lib/utils.js";

// Internal administrative notes live in their own collection: tenants can read
// their own tenant document, so a note stored there would be visible to them.
export const TENANT_NOTE_MAX_LENGTH = 2000;

export function normalizeTenantAdminNote(value: unknown) {
  const note = String(value ?? "").trim();
  if (note.length > TENANT_NOTE_MAX_LENGTH) {
    throw new HttpsError(
      "invalid-argument",
      `La nota no puede superar ${TENANT_NOTE_MAX_LENGTH} caracteres.`,
    );
  }
  return note;
}

type SaveTenantAdminNoteInput = {
  tenantId: string;
  note: unknown;
  actor: { uid: string; email: string };
};

type SaveTenantAdminNoteDependencies = {
  db: typeof db;
  nowIso: () => string;
  assertScope: (propertyId: string) => Promise<unknown>;
};

export async function saveTenantAdminNoteRecord(
  input: SaveTenantAdminNoteInput,
  dependencies: SaveTenantAdminNoteDependencies,
) {
  const tenantId = String(input.tenantId ?? "").trim();
  if (!tenantId) {
    throw new HttpsError("invalid-argument", "tenantId es obligatorio.");
  }
  const note = normalizeTenantAdminNote(input.note);

  const tenantDoc = await dependencies.db.collection("tenants").doc(tenantId).get();
  if (!tenantDoc.exists) {
    throw new HttpsError("not-found", "No existe el inquilino indicado.");
  }
  const propertyId = String(tenantDoc.data()?.propertyId ?? "").trim();
  if (propertyId) {
    await dependencies.assertScope(propertyId);
  }

  await dependencies.db.collection("tenantNotes").doc(tenantId).set({
    note,
    updatedAt: dependencies.nowIso(),
    updatedBy: input.actor.uid,
    updatedByEmail: input.actor.email,
  });
  return { ok: true, tenantId };
}

export function attachAdminNotes<T extends { id: string }>(
  tenants: T[],
  noteDocs: Array<{ id: string; note?: unknown }>,
) {
  const notes = new Map(noteDocs.map((doc) => [doc.id, String(doc.note ?? "")]));
  return tenants.map((tenant) => ({ ...tenant, adminNote: notes.get(tenant.id) ?? "" }));
}

export const saveTenantAdminNote = onCall(async (request) => {
  const actor = await requireRole(request, ["admin", "superadmin"]);
  const data = request.data as { tenantId?: unknown; note?: unknown };
  return saveTenantAdminNoteRecord(
    {
      tenantId: String(data.tenantId ?? ""),
      note: data.note,
      actor: {
        uid: request.auth?.uid ?? actor.uid,
        email: String(request.auth?.token.email ?? actor.profile.email ?? ""),
      },
    },
    {
      db,
      nowIso,
      assertScope: (propertyId) => assertOwnerScopeAccess(request, propertyId),
    },
  );
});
