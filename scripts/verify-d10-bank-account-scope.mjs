import assert from "node:assert/strict";

const projectId = "demo-alquileres-la-casona";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(authHost || "", /^(127\.0\.0\.1|localhost):\d+$/);
assert.match(firestoreHost || "", /^(127\.0\.0\.1|localhost):\d+$/);
const authBase = `http://${authHost}`;
const firestoreBase = `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents`;

const token = await signIn("d9-tenant@example.test", "D9Demo123!");
assert.equal(await readDoc("tenantBankAccounts/enzo", token), 200, "authorized tenant can read own scope");
assert.equal(await readDoc("tenantBankAccounts/ivo", token), 403, "authorized tenant cannot read another scope");
assert.equal(await readDoc("tenantBankAccounts/enzo", null), 403, "unauthenticated user cannot read bank account scope");
console.log("D10 tenantBankAccounts scope checks passed: own=200, other=403, unauthenticated=403");

async function signIn(email, password) {
  const response = await fetch(`${authBase}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = await response.json();
  assert.ok(response.ok && data.idToken, JSON.stringify(data));
  return data.idToken;
}

async function readDoc(path, idToken) {
  const response = await fetch(`${firestoreBase}/${path}`, {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
  });
  return response.status;
}
