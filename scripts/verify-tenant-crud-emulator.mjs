import { createRequire } from "node:module";

const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp } = requireFromFunctions("firebase-admin");
const { getAuth } = requireFromFunctions("firebase-admin/auth");
const { getFirestore } = requireFromFunctions("firebase-admin/firestore");

const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || "demo-alquileres-la-casona";
const functionHost = process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

process.env.FUNCTIONS_EMULATOR_HOST ||= functionHost;
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= authHost;
process.env.FIRESTORE_EMULATOR_HOST ||= firestoreHost;

assertLocalEmulatorsOnly();

initializeApp({ projectId, storageBucket: `${projectId}.appspot.com` });
const auth = getAuth();
const db = getFirestore();
const checks = [];
const state = {};

const users = {
  adminEnzo: { uid: "crud-admin-enzo", email: "crud-admin-enzo@example.test", password: "Local123!" },
  adminIvo: { uid: "crud-admin-ivo", email: "crud-admin-ivo@example.test", password: "Local123!" },
  tenantUser: { uid: "crud-tenant-user", email: "crud-linked@example.test", password: "Local123!" }
};

await seed();
await verifyCreate();
await verifyUpdate();
await verifyUpdateWithLinkedUser();
await verifyDeactivateThenReassign();
await verifyDelete();

console.table(checks);
const failed = checks.filter((check) => !check.ok);
if (failed.length) {
  throw new Error(`Tenant CRUD verification failed: ${failed.map((check) => check.name).join(", ")}`);
}

console.log("Tenant CRUD emulator verification passed.");

function assertLocalEmulatorsOnly() {
  const required = [
    ["FIRESTORE_EMULATOR_HOST", process.env.FIRESTORE_EMULATOR_HOST],
    ["FIREBASE_AUTH_EMULATOR_HOST", process.env.FIREBASE_AUTH_EMULATOR_HOST],
    ["FUNCTIONS_EMULATOR_HOST", process.env.FUNCTIONS_EMULATOR_HOST]
  ];
  const missing = required.filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    throw new Error(`Run through Firebase emulators only. Missing: ${missing.join(", ")}`);
  }
}

async function seed() {
  for (const user of Object.values(users)) {
    await auth.deleteUser(user.uid).catch(() => null);
    await auth.createUser({ uid: user.uid, email: user.email, password: user.password, emailVerified: true });
  }

  await db.recursiveDelete(db.collection("tenants"));
  await db.recursiveDelete(db.collection("tenantInvitations"));
  await db.recursiveDelete(db.collection("properties"));
  await db.recursiveDelete(db.collection("auditLogs"));

  for (const id of ["a", "b", "c", "d"]) {
    await db.doc(`properties/crud-property-${id}`).set({ ownerScope: "enzo", status: "active", unitType: "Departamento", unitCode: id.toUpperCase(), currentTenantId: null });
  }
  await db.doc("properties/crud-property-ivo").set({ ownerScope: "ivo", status: "active", unitType: "Departamento", unitCode: "I", currentTenantId: null });

  await setAuthority(users.adminEnzo, { role: "admin", ownerScope: "enzo", displayName: "Admin Enzo" });
  await setAuthority(users.adminIvo, { role: "admin", ownerScope: "ivo", displayName: "Admin Ivo" });
  await setAuthority(users.tenantUser, { role: "tenant", tenantId: "crud-linked-tenant", displayName: "Linked Tenant" });
}

async function setAuthority(user, profile) {
  const stored = { ...profile, email: user.email, status: "active", updatedAt: new Date().toISOString() };
  await db.doc(`users/${user.uid}`).set(stored);
  await auth.setCustomUserClaims(user.uid, stored);
}

function validTenant(overrides = {}) {
  return {
    fullName: "Ana Prueba",
    dni: "30111222",
    phone: "3624000000",
    email: "ana.prueba@example.test",
    propertyId: "crud-property-a",
    baseRent: 150000,
    dueDayOfMonth: 10,
    rentUpdateFrequency: "quarterly",
    nextAdjustmentPeriod: "2027-03",
    contractStartDate: "2026-12-01",
    contractEndDate: "2027-12-01",
    ...overrides
  };
}

async function verifyCreate() {
  const created = await call("admin creates tenant", users.adminEnzo, "createTenantAdminProfile", validTenant(), true);
  const tenantId = created?.result?.tenantId;
  state.anaId = tenantId;
  const tenant = tenantId ? (await db.doc(`tenants/${tenantId}`).get()).data() : null;
  const property = (await db.doc("properties/crud-property-a").get()).data();
  const invitation = (await db.doc("tenantInvitations/ana.prueba@example.test").get()).data();
  record("create stores the tenant data", Boolean(tenant)
    && tenant.fullName === "Ana Prueba" && tenant.dni === "30111222" && tenant.baseRent === 150000
    && tenant.status === "active" && tenant.dueDayOfMonth === 10 && tenant.propertyId === "crud-property-a");
  record("create marks the property as occupied", property?.currentTenantId === tenantId);
  record("create leaves a pending invitation for the email", invitation?.tenantId === tenantId && invitation?.status === "pending");

  await call("create in an occupied property is rejected", users.adminEnzo, "createTenantAdminProfile", validTenant({ fullName: "Otro", email: "otro@example.test" }), false);
  await call("create without phone is rejected", users.adminEnzo, "createTenantAdminProfile", validTenant({ phone: "", propertyId: "crud-property-b", email: "b1@example.test" }), false);
  await call("create with negative rent is rejected", users.adminEnzo, "createTenantAdminProfile", validTenant({ baseRent: -5, propertyId: "crud-property-b", email: "b2@example.test" }), false);
  await call("create with an unknown property is rejected", users.adminEnzo, "createTenantAdminProfile", validTenant({ propertyId: "no-existe", email: "b3@example.test" }), false);
  await call("create with an email already in use is rejected", users.adminEnzo, "createTenantAdminProfile", validTenant({ propertyId: "crud-property-b", fullName: "Dup" }), false);
  await call("admin of another owner cannot create in this property", users.adminIvo, "createTenantAdminProfile", validTenant({ propertyId: "crud-property-b", email: "ivo@example.test" }), false);
  await call("tenant role cannot create tenants", users.tenantUser, "createTenantAdminProfile", validTenant({ propertyId: "crud-property-b", email: "t@example.test" }), false);

  const noEmail = await call("create without email is allowed", users.adminEnzo, "createTenantAdminProfile", validTenant({ fullName: "Sin Mail", email: "", propertyId: "crud-property-b" }), true);
  state.noEmailId = noEmail?.result?.tenantId;
  const noEmailDoc = state.noEmailId ? (await db.doc(`tenants/${state.noEmailId}`).get()).data() : null;
  record("create without email leaves invitation not_sent", noEmailDoc?.invitationStatus === "not_sent" && noEmailDoc?.email === "");
}

async function verifyUpdate() {
  await call("update rejects missing tenant id", users.adminEnzo, "updateTenantAdminProfile", validTenant({ tenantId: "" }), false);
  await call("update rejects an unknown tenant", users.adminEnzo, "updateTenantAdminProfile", validTenant({ tenantId: "no-existe" }), false);
  await call("update into an occupied property is rejected", users.adminEnzo, "updateTenantAdminProfile", validTenant({ tenantId: state.noEmailId, propertyId: "crud-property-a", email: "" }), false);
  await call("admin of another owner cannot update", users.adminIvo, "updateTenantAdminProfile", validTenant({ tenantId: state.anaId }), false);

  await call("admin updates tenant data and moves it to another property", users.adminEnzo, "updateTenantAdminProfile", validTenant({
    tenantId: state.anaId,
    fullName: "Ana Editada",
    baseRent: 175000,
    dueDayOfMonth: 15,
    propertyId: "crud-property-c",
    email: "ana.nueva@example.test"
  }), true);
  const tenant = (await db.doc(`tenants/${state.anaId}`).get()).data();
  const oldProperty = (await db.doc("properties/crud-property-a").get()).data();
  const newProperty = (await db.doc("properties/crud-property-c").get()).data();
  const oldInvitation = await db.doc("tenantInvitations/ana.prueba@example.test").get();
  const newInvitation = (await db.doc("tenantInvitations/ana.nueva@example.test").get()).data();
  record("update stores the new values", tenant?.fullName === "Ana Editada" && tenant?.baseRent === 175000 && tenant?.dueDayOfMonth === 15 && tenant?.email === "ana.nueva@example.test");
  record("update frees the old property and occupies the new one", oldProperty?.currentTenantId === null && newProperty?.currentTenantId === state.anaId);
  record("update moves the invitation to the new email", !oldInvitation.exists && newInvitation?.tenantId === state.anaId && newInvitation?.status === "pending");

  await call("update keeps working when only the rent changes", users.adminEnzo, "updateTenantAdminProfile", validTenant({
    tenantId: state.anaId,
    fullName: "Ana Editada",
    baseRent: 180000,
    propertyId: "crud-property-c",
    email: "ana.nueva@example.test"
  }), true);
  const again = (await db.doc(`tenants/${state.anaId}`).get()).data();
  record("update with the same property and email stays consistent", again?.baseRent === 180000
    && (await db.doc("properties/crud-property-c").get()).get("currentTenantId") === state.anaId);
}

async function verifyUpdateWithLinkedUser() {
  await db.doc("tenants/crud-linked-tenant").set({
    fullName: "Linked Tenant",
    dni: "28999111",
    phone: "3624111111",
    email: users.tenantUser.email,
    propertyId: "crud-property-d",
    baseRent: 100000,
    status: "active",
    invitationStatus: "claimed"
  });
  await db.doc("properties/crud-property-d").set({ currentTenantId: "crud-linked-tenant" }, { merge: true });
  await db.doc(`tenantInvitations/${users.tenantUser.email}`).set({ tenantId: "crud-linked-tenant", email: users.tenantUser.email, status: "claimed", userId: users.tenantUser.uid });

  await call("update on a linked tenant succeeds", users.adminEnzo, "updateTenantAdminProfile", validTenant({
    tenantId: "crud-linked-tenant",
    fullName: "Linked Renamed",
    propertyId: "crud-property-d",
    email: users.tenantUser.email
  }), true);
  const userDoc = (await db.doc(`users/${users.tenantUser.uid}`).get()).data();
  const authUser = await auth.getUser(users.tenantUser.uid);
  const invitation = (await db.doc(`tenantInvitations/${users.tenantUser.email}`).get()).data();
  record("update syncs the linked user name", userDoc?.displayName === "Linked Renamed" && authUser.displayName === "Linked Renamed");
  record("update keeps the invitation claimed for a linked user", invitation?.status === "claimed");

  await call("update clearing the email of a linked tenant succeeds", users.adminEnzo, "updateTenantAdminProfile", validTenant({
    tenantId: "crud-linked-tenant",
    fullName: "Linked Renamed",
    propertyId: "crud-property-d",
    email: ""
  }), true);
  const afterClear = (await db.doc(`users/${users.tenantUser.uid}`).get()).data();
  record("clearing the tenant email does not blank the linked login email", afterClear?.email === users.tenantUser.email);
}

async function verifyDeactivateThenReassign() {
  await call("admin deactivates a tenant", users.adminEnzo, "deactivateTenant", { tenantId: state.anaId }, true);
  const tenant = (await db.doc(`tenants/${state.anaId}`).get()).data();
  const property = (await db.doc("properties/crud-property-c").get()).data();
  record("deactivate leaves the tenant inactive and the property free", tenant?.status === "inactive" && property?.currentTenantId === null);

  const reused = await call("a deactivated tenant's property can be rented again", users.adminEnzo, "createTenantAdminProfile", validTenant({
    fullName: "Nuevo Inquilino",
    email: "nuevo@example.test",
    propertyId: "crud-property-c"
  }), true);
  state.newcomerId = reused?.result?.tenantId;
  await call("update on a deactivated tenant keeps the property free for the new one", users.adminEnzo, "deactivateTenant", { tenantId: state.anaId }, true);
  const afterSecondDeactivate = (await db.doc("properties/crud-property-c").get()).data();
  record("deactivating an old tenant again does not free the new tenant's property", afterSecondDeactivate?.currentTenantId === state.newcomerId);
}

async function verifyDelete() {
  await call("deleting an old inactive tenant succeeds", users.adminEnzo, "deleteTenantProfile", { tenantId: state.anaId }, true);
  const property = (await db.doc("properties/crud-property-c").get()).data();
  record("deleting an old tenant does not free the property of the current tenant", property?.currentTenantId === state.newcomerId);

  await call("admin of another owner cannot delete", users.adminIvo, "deleteTenantProfile", { tenantId: state.newcomerId }, false);
  await call("delete rejects an unknown tenant", users.adminEnzo, "deleteTenantProfile", { tenantId: "no-existe" }, false);
  await call("delete rejects a missing id", users.adminEnzo, "deleteTenantProfile", {}, false);

  await call("admin deletes the current tenant", users.adminEnzo, "deleteTenantProfile", { tenantId: state.newcomerId }, true);
  const tenantGone = await db.doc(`tenants/${state.newcomerId}`).get();
  const propertyFree = (await db.doc("properties/crud-property-c").get()).data();
  const invitationGone = await db.doc("tenantInvitations/nuevo@example.test").get();
  record("delete removes the tenant and its invitation and frees the property", !tenantGone.exists && !invitationGone.exists && propertyFree?.currentTenantId === null);

  const audit = await db.collection("auditLogs").get();
  const actions = new Set(audit.docs.map((doc) => doc.get("action")));
  record("every operation left an audit entry", ["tenant_created", "tenant_updated", "tenant_deactivated", "tenant_deleted"].every((action) => actions.has(action)));
}

async function call(name, user, functionName, data, shouldAllow) {
  const token = await signIn(user);
  const response = await fetch(`http://${functionHost}/${projectId}/us-central1/${functionName}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data })
  });
  const payload = await response.json().catch(() => ({}));
  const allowed = response.ok && !payload.error;
  record(name, shouldAllow ? allowed : !allowed, JSON.stringify(payload.error?.message || payload.result || {}).slice(0, 120));
  return payload;
}

async function signIn(user) {
  const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: user.password, returnSecureToken: true })
  });
  const payload = await response.json();
  if (!response.ok || !payload.idToken) {
    throw new Error(`Could not sign in ${user.email}: ${JSON.stringify(payload)}`);
  }
  return payload.idToken;
}

function record(name, ok, detail = "") {
  checks.push({ name, ok, detail });
}
