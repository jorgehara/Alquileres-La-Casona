import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function extract(name) {
  const match = new RegExp(`^(?:async )?function ${name}\\(`, "m").exec(app);
  if (!match) return "";
  return app.slice(match.index, app.indexOf("\n}\n", match.index) + 3);
}

function load({ claimError = null, email = "ana@example.com" } = {}) {
  const shown = [];
  const context = {
    console: { error() {}, log() {} },
    state: { authUser: { email }, tokenPortalActive: false, authClaims: null },
    auth: { currentUser: { getIdToken: async () => "token" } },
    functions: {},
    httpsCallable: () => async () => {
      if (claimError) throw claimError;
      return { data: { ok: true } };
    },
    getIdTokenResult: async () => ({ claims: {} }),
    doc: () => ({}),
    db: {},
    getDoc: async () => ({ exists: () => false }),
    extractAuthorityClaims: () => null,
    getBootstrapEligibility: async () => ({ canBootstrap: false }),
    humanizeFunctionError: (error) => error?.message || "No se pudo completar la accion solicitada.",
    renderAccessDenied: (options) => shown.push(options),
    hidePublicPanels() {},
    setAuthMessage() {},
    elements: { paymentTokenPanel: { classList: { remove() {} } } },
  };
  const names = ["tryClaimTenantAccess", "renderPendingAccess", "loadUserProfile"];
  const run = vm.runInNewContext(`${names.map(extract).join("\n")}\nloadUserProfile`, context);
  return { run, shown };
}

test("the pending screen names the signed-in email and tells the person to ask administration", async () => {
  const { run, shown } = load({
    claimError: Object.assign(new Error("No se pudo identificar el perfil del inquilino."), {
      code: "functions/permission-denied",
    }),
  });
  await run("uid-1");
  assert.equal(shown.length, 1);
  assert.match(shown[0].copy, /ana@example\.com/);
  assert.match(shown[0].copy, /administraci[oó]n/i);
});

test("the pending screen shows why the access could not be linked", async () => {
  const { run, shown } = load({
    claimError: Object.assign(new Error("No se pudo identificar el perfil del inquilino."), {
      code: "functions/permission-denied",
    }),
  });
  await run("uid-1");
  assert.match(shown[0].message, /No se pudo identificar el perfil del inquilino\./);
});

test("the pending screen keeps the button that retries the link", async () => {
  const { run, shown } = load({ claimError: Object.assign(new Error("x"), { code: "functions/internal" }) });
  await run("uid-1");
  assert.equal(shown[0].primaryAction?.intent, "resume-tenant-onboarding");
});
