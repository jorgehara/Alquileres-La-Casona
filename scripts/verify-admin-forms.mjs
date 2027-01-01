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

class FakeSelect {
  #values = [];
  value = "";
  set innerHTML(html) {
    this.html = html;
    this.#values = [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
    this.value = this.#values[0] ?? "";
  }
  get innerHTML() {
    return this.html ?? "";
  }
  get options() {
    return this.#values.map((value) => ({ value }));
  }
}

const tenants = [
  { id: "t1", fullName: "Ana", status: "active", propertyId: "p1" },
  { id: "t2", fullName: "Bruno", status: "active", propertyId: "p2" },
];
const charges = [
  { id: "c2", tenantId: "t2", period: "2026-11", status: "pending", total: 100, dueDate: "2026-12-10" },
];

function loadAdmin(extraCharges = []) {
  const selects = {
    contingency: new FakeSelect(),
    manual: new FakeSelect(),
    cashTenant: new FakeSelect(),
    cashCharge: new FakeSelect(),
    deposit: new FakeSelect(),
  };
  const noop = () => {};
  const context = {
    console,
    state: { tenants: [], charges: [], properties: [] },
    elements: {
      contingencyTenantSelect: selects.contingency,
      manualChargeTenantSelect: selects.manual,
      cashPaymentTenantSelect: selects.cashTenant,
      cashPaymentChargeSelect: selects.cashCharge,
    },
    document: {
      querySelector: (query) => (query === "#security-deposit-tenant-select" ? selects.deposit : null),
    },
    callWithClaimsRefreshRetry: async () => ({
      data: { tenants, charges: [...charges, ...extraCharges].map((c) => ({ ...c })), properties: [] },
    }),
    getScopedTenants: () => context.state.tenants,
    resolveDateSortValue: () => 0,
    sortByCreatedAtDesc: () => 0,
    formatCurrency: String,
    chargeMonthKey: (period) => period,
    normalizeOwnerLabel: String,
    syncCashPaymentAmount: noop,
    renderPropertySelect: noop,
    renderProperties: noop,
    renderTenants: noop,
    renderMessageTenantOptions: noop,
    renderSummary: noop,
    renderSecurityDepositReceipts: noop,
    renderCharges: noop,
    renderChargeRentUpdateSuite: noop,
    renderAdminPaymentReview: noop,
    renderMessages: noop,
    renderAuditLogs: noop,
    renderUserAccessList: noop,
    setMessage: noop,
  };
  const names = [
    "buildAdminTenantUnitOptions",
    "fillSelectKeepingValue",
    "renderAdminContingencyOptions",
    "renderManualChargeOptions",
    "getOpenCashPaymentCharges",
    "renderCashPaymentOptions",
    "renderCashPaymentCharges",
    "renderSecurityDepositOptions",
    "loadScopedAdminDataset",
  ];
  const load = vm.runInNewContext(`${names.map(extract).join("\n")}\nloadScopedAdminDataset`, context);
  return { load, selects };
}

test("loading the admin data fills the cash and deposit tenant lists", async () => {
  const { load, selects } = loadAdmin();
  await load("enzo");
  assert.deepEqual(selects.cashTenant.options.map((o) => o.value), ["t1", "t2"]);
  assert.deepEqual(selects.deposit.options.map((o) => o.value), ["t1", "t2"]);
  assert.deepEqual(selects.manual.options.map((o) => o.value), ["t1", "t2"]);
});

test("an automatic refresh keeps the tenant already chosen", async () => {
  const { load, selects } = loadAdmin();
  await load("enzo");
  for (const select of [selects.cashTenant, selects.deposit, selects.manual, selects.contingency]) {
    select.value = "t2";
  }
  await load("enzo");
  for (const [name, select] of Object.entries(selects)) {
    if (name !== "cashCharge") assert.equal(select.value, "t2", name);
  }
  assert.equal(selects.cashCharge.value, "c2");
});

test("the cash confirmation names the same month as the charge list", () => {
  const body = extract("handleCashPaymentSubmit");
  assert.match(body, /chargeMonthKey\(selectedCharge\?\.period/);
  assert.doesNotMatch(body, /\$\{selectedCharge\?\.period/);
});

test("the default payment date is the local day, not the UTC day", () => {
  const source = extract("todayLocalDate");
  assert.notEqual(source, "", "todayLocalDate must exist");
  const today = vm.runInNewContext(`${source}\ntodayLocalDate`, {});
  assert.equal(today(new Date(2026, 11, 9, 23, 30)), "2026-12-09");
  assert.equal(today(new Date(2026, 0, 5, 0, 15)), "2026-01-05");
  for (const name of ["ensureCashPaymentSection", "handleCashPaymentSubmit", "ensureSecurityDepositSection", "handleSecurityDepositSubmit", "syncCashPaymentAmount"]) {
    assert.doesNotMatch(extract(name), /toISOString\(\)/, name);
  }
});

async function submitCash(data, { channel, calls, confirms } = {}) {
  const messages = [];
  const field = (value) => ({ value, setAttribute() {}, removeAttribute() {}, reset() {} });
  const context = {
    console,
    state: { charges: [{ id: "c2", period: "2026-11" }] },
    elements: {
      cashPaymentTenantSelect: field("t2"),
      cashPaymentChargeSelect: field("c2"),
      cashPaymentAmount: field("100"),
      cashPaymentDate: field("2026-12-08"),
      cashPaymentReason: field(""),
      cashPaymentChannel: channel === undefined ? undefined : field(channel),
      cashPaymentForm: field(""),
      cashPaymentSubmitButton: field(""),
    },
    window: { confirm: (m) => { confirms?.push(m); return true; } },
    crypto: { randomUUID: () => "id" },
    isAdminRole: () => true,
    formatCurrency: String,
    chargeMonthKey: (period) => period,
    todayLocalDate: () => "2026-12-14",
    callWithClaimsRefreshRetry: async (name, payload) => { calls?.push({ name, payload }); return { data }; },
    reloadScopedAdminOperation: async () => {},
    renderCashPaymentOptions: () => {},
    setMessage: (text, type) => messages.push({ text, type }),
  };
  const submit = vm.runInNewContext(`${extract("describeCashPaymentResult")}\n${extract("handleCashPaymentSubmit")}\nhandleCashPaymentSubmit`, context);
  await submit({ preventDefault() {} });
  return messages.at(-1);
}

test("a cash payment without receipt says why", async () => {
  const last = await submitCash({ receiptStatus: "pending", receiptError: "Falta el DNI del inquilino." });
  assert.equal(last.type, "warning");
  assert.match(last.text, /no se generó el recibo: Falta el DNI del inquilino\./);
});

test("a receipt that was generated but not emailed is reported as such", async () => {
  const last = await submitCash({
    receiptStatus: "pending",
    receipt: { ok: false, pdfUrl: "https://example.test/r.pdf", error: "Falta configurar SMTP." },
  });
  assert.equal(last.type, "warning");
  assert.match(last.text, /recibo se generó.*no se pudo enviar por email: Falta configurar SMTP\./);
});

test("a complete cash payment reports success", async () => {
  const last = await submitCash({ receiptStatus: "generated" });
  assert.deepEqual(last, { text: "Pago en efectivo registrado y recibo generado correctamente.", type: "success" });
});

test("the cash form sends the chosen payment channel to the backend", async () => {
  const calls = [];
  await submitCash({ receiptStatus: "generated" }, { channel: "transfer", calls });
  assert.equal(calls[0].name, "registerCashPayment");
  assert.equal(calls[0].payload.paymentChannel, "transfer");
});

test("the cash form defaults the channel to cash when the field is missing", async () => {
  const calls = [];
  await submitCash({ receiptStatus: "generated" }, { calls });
  assert.equal(calls[0].payload.paymentChannel, "cash");
});

test("the cash form markup offers cash, transfer and other", () => {
  const body = extract("ensureCashPaymentSection");
  assert.match(body, /id="cash-payment-channel"/);
  for (const value of ["cash", "transfer", "other"]) assert.match(body, new RegExp(`<option value="${value}"`));
});

function receiptErrors(sendEmail, tenantEmail) {
  const source = readFileSync(new URL("../functions/src/modules/receipts.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf("const validationErrors = [");
  const block = source.slice(start, source.indexOf(".filter(Boolean)", start)).replace("const validationErrors = ", "");
  return [...vm.runInNewContext(`${block}.filter(Boolean)`, {
    mode: { sendEmail },
    tenantEmail,
    tenantName: "Ana",
    tenantDni: "1",
    owner: { fullName: "Owner", dni: "2" },
    apartmentLabel: "Depto 1",
    period: "2026-11",
    amount: 100,
  })];
}

test("a receipt that is not emailed does not require the tenant email", () => {
  assert.deepEqual(receiptErrors(false, "ana@example.test"), []);
  assert.deepEqual(receiptErrors(false, ""), []);
});

test("a receipt that is emailed still requires the tenant email", () => {
  assert.deepEqual(receiptErrors(true, ""), ["Falta el email del inquilino."]);
  assert.deepEqual(receiptErrors(true, "ana@example.test"), []);
});

function tenantCrud({ failOn = "" } = {}) {
  const calls = [];
  const messages = [];
  let reloads = 0;
  let resets = 0;
  let event;
  const values = {
    tenantId: "t1", fullName: "Ana", dni: "30111222", phone: "362", email: "ANA@EXAMPLE.TEST",
    propertyId: "p1", baseRent: "100", dueDayOfMonth: "10", rentUpdateFrequency: "quarterly",
    nextAdjustmentPeriod: "", contractStartDate: "", contractEndDate: "",
  };
  const form = { reset: () => { resets += 1; } };
  event = { preventDefault() {}, currentTarget: form };
  const context = {
    console,
    state: { tenants: [{ id: "t1", fullName: "Ana" }] },
    functions: {},
    isAdminRole: () => true,
    FormData: class { get(name) { return values[name] ?? null; } },
    httpsCallable: (_functions, name) => async (payload) => {
      event.currentTarget = null; // the browser clears currentTarget once the handler yields
      calls.push({ name, payload });
      if (name === failOn) throw new Error("boom");
      return { data: {} };
    },
    window: { confirm: () => true, prompt: () => "Ana" },
    normalizeTenantDueDayValue: Number,
    normalizeTenantRentFrequencyValue: String,
    normalizeTenantPeriodValue: (v) => v || null,
    closeTenantEditModal: () => {},
    renderPropertySelect: () => {},
    humanizeFunctionError: () => "",
    reloadScopedAdminOperation: async () => { reloads += 1; },
    setMessage: (text, type) => messages.push({ text, type }),
  };
  const names = ["handleTenantSubmit", "handleTenantEditSubmit", "handleTenantRemoval", "handleTenantPermanentDeletion"];
  const fns = vm.runInNewContext(`${names.map(extract).join("\n")}\n({ ${names.join(", ")} })`, context);
  return { fns, event, calls, messages, counts: () => ({ reloads, resets }) };
}

test("creating a tenant reloads the list, clears the form and confirms", async () => {
  const { fns, event, calls, messages, counts } = tenantCrud();
  await fns.handleTenantSubmit(event);
  assert.equal(calls[0].name, "createTenantAdminProfile");
  assert.equal(counts().resets, 1, "the form must be cleared");
  assert.equal(counts().reloads, 1, "the tenant list must be reloaded");
  assert.match(messages.at(-1).text, /Inquilino guardado/);
});

test("editing a tenant reloads the list", async () => {
  const { fns, event, counts, messages } = tenantCrud();
  await fns.handleTenantEditSubmit(event);
  assert.equal(counts().reloads, 1);
  assert.match(messages.at(-1).text, /actualizada/);
});

test("deactivating a tenant reloads the list", async () => {
  const { fns, calls, counts, messages } = tenantCrud();
  await fns.handleTenantRemoval("t1");
  assert.equal(calls[0].name, "deactivateTenant");
  assert.equal(counts().reloads, 1);
  assert.match(messages.at(-1).text, /dado de baja/);
});

test("deleting a tenant for good reloads the list", async () => {
  const { fns, calls, counts } = tenantCrud();
  await fns.handleTenantPermanentDeletion("t1");
  assert.equal(calls[0].name, "deleteTenantProfile");
  assert.equal(counts().reloads, 1);
});

test("a failed deactivation says so and does not claim success", async () => {
  const { fns, counts, messages } = tenantCrud({ failOn: "deactivateTenant" });
  await fns.handleTenantRemoval("t1");
  assert.equal(messages.at(-1).type, "error");
  assert.match(messages.at(-1).text, /dar de baja/);
  assert.equal(counts().reloads, 0);
});

test("only deposit receipts are listed for regeneration, newest first, with their deposit id", () => {
  const source = extract("securityDepositReceiptRows");
  assert.notEqual(source, "", "securityDepositReceiptRows must exist");
  const rows = vm.runInNewContext(`${source}\nsecurityDepositReceiptRows`, {
    sortByCreatedAtDesc: (a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)),
  });
  const result = rows([
    { receiptType: "security_deposit", depositId: "d1", receiptNumber: "DG-1", tenantName: "Ana", apartmentLabel: "Depto 1", amount: 100, pdfUrl: "u1", issuedAt: "2026-12-01" },
    { receiptNumber: "REC-1", paymentId: "p1", issuedAt: "2026-12-05" },
    { receiptType: "security_deposit", depositId: "d2", receiptNumber: "DG-2", tenantName: "Bruno", apartmentLabel: "Depto 2", amount: 200, pdfUrl: "u2", issuedAt: "2026-12-09" },
  ]);
  assert.equal(JSON.stringify(result.map((row) => row.depositId)), JSON.stringify(["d2", "d1"]));
  assert.equal(result[0].receiptNumber, "DG-2");
});

async function regenerateDepositReceipt({ failOn = false, admin = true } = {}) {
  const calls = [];
  const messages = [];
  let reloads = 0;
  const button = { disabled: false, dataset: { regenerateDepositReceipt: "d1" } };
  const context = {
    console,
    isAdminRole: () => admin,
    window: { confirm: () => true },
    callWithClaimsRefreshRetry: async (name, payload) => {
      calls.push({ name, payload });
      if (failOn) throw new Error("boom");
      return { data: { ok: true } };
    },
    reloadScopedAdminOperation: async () => { reloads += 1; },
    setMessage: (text, type) => messages.push({ text, type }),
  };
  const handler = vm.runInNewContext(`${extract("handleSecurityDepositReceiptAction")}\nhandleSecurityDepositReceiptAction`, context);
  await handler({ target: { closest: (selector) => (selector === "[data-regenerate-deposit-receipt]" ? button : null) } });
  return { calls, messages, reloads, button };
}

test("regenerating a deposit receipt calls the backend, reloads and confirms", async () => {
  const { calls, messages, reloads, button } = await regenerateDepositReceipt();
  assert.equal(JSON.stringify(calls), JSON.stringify([{ name: "regenerateSecurityDepositReceipt", payload: { depositId: "d1" } }]));
  assert.equal(reloads, 1);
  assert.match(messages.at(-1).text, /Recibo regenerado/);
  assert.equal(button.disabled, false);
});

test("a failed regeneration says so and re-enables the button", async () => {
  const { messages, reloads, button } = await regenerateDepositReceipt({ failOn: true });
  assert.equal(messages.at(-1).type, "error");
  assert.match(messages.at(-1).text, /No se pudo regenerar/);
  assert.equal(reloads, 0);
  assert.equal(button.disabled, false);
});

test("only administrators can regenerate a deposit receipt", async () => {
  const { calls, messages } = await regenerateDepositReceipt({ admin: false });
  assert.equal(calls.length, 0);
  assert.equal(messages.at(-1).type, "error");
});

class FakeEl {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.parent = null;
    this.attrs = {};
    this.handlers = {};
    this.classes = new Set();
    this.classList = {
      add: (c) => this.classes.add(c),
      contains: (c) => this.classes.has(c),
      toggle: (c, on) => (on === undefined ? !this.classes.has(c) : on) ? this.classes.add(c) : this.classes.delete(c),
    };
  }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(" "); }
  append(...nodes) { nodes.forEach((n) => { n.parent?.children.splice(n.parent.children.indexOf(n), 1); n.parent = this; this.children.push(n); }); }
  insertAdjacentElement(where, node) {
    node.parent?.children.splice(node.parent.children.indexOf(node), 1);
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this) + (where === "afterend" ? 1 : 0), 0, node);
    node.parent = this.parent;
  }
  querySelector(q) {
    const cls = /^\.([\w-]+)/.exec(q)?.[1];
    const walk = (n) => n.children.flatMap((c) => [c, ...walk(c)]);
    return walk(this).find((e) => e.classes.has(cls)) ?? null;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  click() { this.handlers.click?.(); }
}

function loadNavGroup() {
  const nav = new FakeEl("nav");
  const targets = ["comprobantes", "contingencia", "cargo-manual", "pago-efectivo", "deposito-garantia", "unidades"];
  const buttons = Object.fromEntries(targets.map((t) => {
    const b = new FakeEl("button");
    b.className = "nav-item";
    b.dataset.navTarget = t;
    nav.append(b);
    return [t, b];
  }));
  const all = () => {
    const out = [];
    const walk = (n) => { out.push(n); n.children.forEach(walk); };
    walk(nav);
    return out;
  };
  const document = {
    createElement: (tag) => new FakeEl(tag),
    querySelector: (q) => {
      const nt = /data-nav-target="([^"]+)"/.exec(q);
      if (nt) return all().find((e) => e.dataset.navTarget === nt[1] && e.classes.has("nav-item")) ?? null;
      if (q.includes("nav-group")) return all().find((e) => e.classes.has("nav-group")) ?? null;
      return null;
    },
  };
  const context = { document };
  vm.createContext(context);
  vm.runInContext(`${extract("registerNavTargets")}\n${extract("ensureRegisterNavGroup")}\n${extract("syncRegisterNavGroup")}\nthis.ensureRegisterNavGroup = ensureRegisterNavGroup; this.syncRegisterNavGroup = syncRegisterNavGroup;`, context);
  return { nav, buttons, context, all };
}

test("the four register entries live in one collapsible Registrar group", () => {
  const { nav, buttons, context, all } = loadNavGroup();
  context.ensureRegisterNavGroup();
  context.ensureRegisterNavGroup();
  const groups = all().filter((e) => e.classes.has("nav-group"));
  assert.equal(groups.length, 1, "created once even when called twice");
  const toggle = all().find((e) => e.classes.has("nav-group-toggle"));
  assert.match(toggle.textContent, /Registrar/);
  assert.equal(groups[0].parent, nav);
  const items = all().find((e) => e.classes.has("nav-group-items"));
  assert.equal(
    JSON.stringify(items.children.map((c) => c.dataset.navTarget)),
    JSON.stringify(["cargo-manual", "deposito-garantia", "pago-efectivo", "contingencia"]),
  );
  assert.equal(JSON.stringify(nav.children.map((c) => c.dataset.navTarget ?? "group")), JSON.stringify(["comprobantes", "group", "unidades"]));
  assert.equal(toggle.attrs["aria-expanded"], "false");
  toggle.click();
  assert.equal(toggle.attrs["aria-expanded"], "true");
  assert.ok(buttons["cargo-manual"]);
});

test("the Registrar group opens by itself when one of its entries is the active section", () => {
  const { buttons, context, all } = loadNavGroup();
  context.ensureRegisterNavGroup();
  const toggle = all().find((e) => e.classes.has("nav-group-toggle"));
  buttons["pago-efectivo"].classList.add("active");
  context.syncRegisterNavGroup();
  assert.equal(toggle.attrs["aria-expanded"], "true");
});

test("the group is not built until every register entry exists", () => {
  const { buttons, context, all } = loadNavGroup();
  buttons["contingencia"].parent.children.splice(buttons["contingencia"].parent.children.indexOf(buttons["contingencia"]), 1);
  context.ensureRegisterNavGroup();
  assert.equal(all().filter((e) => e.classes.has("nav-group")).length, 0);
});

async function submitManualCharge({ month = "2026-12", failCode = "" } = {}) {
  const calls = [];
  const messages = [];
  const form = {
    tenantId: { value: "t1" },
    period: { value: month },
    dueDate: { value: "2027-01-10" },
    amount: { value: "380000" },
    reason: { value: "cuota faltante" },
    reset: () => {},
  };
  const context = {
    console,
    isAdminRole: () => true,
    callWithClaimsRefreshRetry: async (name, payload) => {
      calls.push({ name, payload });
      if (failCode) throw Object.assign(new Error("x"), { code: failCode, message: "La fecha de vencimiento ya pasó: detalle" });
      return { data: { ok: true } };
    },
    reloadScopedAdminOperation: async () => {},
    setMessage: (text, type) => messages.push({ text, type }),
  };
  const src = `${extract("addMonthsToPeriod")}\n${extract("handleManualChargeSubmit")}\nhandleManualChargeSubmit`;
  await vm.runInNewContext(src, context)({ preventDefault() {}, currentTarget: form });
  return { calls, messages };
}

test("the manual charge form takes the collection month and stores the accrual period before it", async () => {
  const { calls } = await submitManualCharge({ month: "2026-12" });
  assert.equal(calls[0].payload.period, "2026-11");
  const january = await submitManualCharge({ month: "2027-01" });
  assert.equal(january.calls[0].payload.period, "2026-12");
});

test("a rejected past due date shows the server explanation", async () => {
  const { messages } = await submitManualCharge({ failCode: "functions/invalid-argument" });
  assert.equal(messages.at(-1).type, "error");
  assert.match(messages.at(-1).text, /ya pasó/);
});

test("cash payment lists charges under review as disabled entries that point to the unblock button", async () => {
  const review = { id: "c9", tenantId: "t2", period: "2026-10", status: "in_review", total: 50, dueDate: "2026-11-10" };
  const { load, selects } = loadAdmin([review]);
  await load("enzo");
  selects.cashTenant.value = "t2";
  await load("enzo");
  const html = selects.cashCharge.innerHTML;
  assert.match(html, /<option value="c9"[^>]*disabled[^>]*>[^<]*en revisión[^<]*borrá el pago/);
  assert.equal(selects.cashCharge.value, "c2", "the open charge stays the default choice");
});

test("a tenant whose only charge is under review has nothing selectable for cash", async () => {
  const review = { id: "c9", tenantId: "t1", period: "2026-10", status: "in_review", total: 50, dueDate: "2026-11-10" };
  const { load, selects } = loadAdmin([review]);
  await load("enzo");
  assert.match(selects.cashCharge.innerHTML, /No hay obligaciones pendientes/);
  assert.match(selects.cashCharge.innerHTML, /en revisión/);
  assert.equal(selects.cashCharge.value, "");
});

// ---- guided unblock when a charge is stuck "in review" (cash form)
const stuckState = {
  tenants: [],
  properties: [],
  receipts: [],
  charges: [
    { id: "c-stuck", tenantId: "t1", period: "2026-11", total: 390000, status: "in_review" },
    { id: "c-ok", tenantId: "t1", period: "2026-12", total: 390000, status: "pending" },
    { id: "c-other", tenantId: "t2", period: "2026-11", total: 100, status: "in_review" },
  ],
  payments: [
    { id: "p-mp", chargeId: "c-stuck", tenantId: "t1", method: "mercado_pago", status: "reported", createdAt: "2026-12-29T20:24:15.612Z" },
    { id: "p-tr", chargeId: "c-stuck", tenantId: "t1", method: "transfer", status: "in_review", createdAt: "2026-12-29T21:00:00.000Z" },
    { id: "p-rej", chargeId: "c-stuck", tenantId: "t1", method: "transfer", status: "rejected", createdAt: "2026-12-01T00:00:00.000Z" },
  ],
};

function loadBlocker(extra = {}) {
  const calls = [];
  const messages = [];
  const context = {
    console,
    state: stuckState,
    elements: {},
    formatCurrency: (n) => `$${n}`,
    formatDateTime: (v) => String(v).slice(0, 10),
    chargeMonthKey: (p) => p,
    window: { confirm: () => true },
    functions: {},
    httpsCallable: (_f, name) => async (payload) => { calls.push({ name, payload }); return { data: {} }; },
    reloadScopedAdminOperation: async () => { calls.push({ name: "reload" }); },
    humanizeFunctionError: (e) => String(e),
    setMessage: (text, type) => messages.push({ text, type }),
    ...extra,
  };
  vm.createContext(context);
  vm.runInContext(
    ["buildCashBlockerNotice", "handleCashBlockerClick", "confirmAndDeletePayment"].map(extract).join("\n") +
      "\nthis.api = { buildCashBlockerNotice, handleCashBlockerClick, confirmAndDeletePayment };",
    context,
  );
  return { api: context.api, calls, messages, context };
}

test("a stuck charge explains itself and offers a button to delete the Mercado Pago payment", () => {
  const { api } = loadBlocker();
  const html = api.buildCashBlockerNotice("t1");
  assert.match(html, /2026-11/);
  assert.match(html, /\$390000/);
  assert.match(html, /data-cash-blocker-delete="p-mp"/);
  assert.match(html, />Borrar pago de Mercado Pago y cargar a mano</);
  assert.match(html, /descargá el comprobante/i);
});

test("a stuck transfer gets its own button and rejected payments are ignored", () => {
  const { api } = loadBlocker();
  const html = api.buildCashBlockerNotice("t1");
  assert.match(html, /data-cash-blocker-delete="p-tr"/);
  assert.match(html, />Borrar pago de transferencia y cargar a mano</);
  assert.doesNotMatch(html, /p-rej/);
});

test("no notice when the tenant has nothing stuck", () => {
  const { api } = loadBlocker();
  assert.equal(api.buildCashBlockerNotice("t3"), "");
  assert.equal(api.buildCashBlockerNotice(""), "");
});

test("the notice only lists the chosen tenant's charges", () => {
  const { api } = loadBlocker();
  assert.doesNotMatch(api.buildCashBlockerNotice("t1"), /c-other/);
});

test("clicking the guided button asks for confirmation and deletes only that payment", async () => {
  const { api, calls, messages } = loadBlocker();
  const button = { dataset: { cashBlockerDelete: "p-mp" }, disabled: false };
  await api.handleCashBlockerClick({ target: { closest: (sel) => (sel.includes("data-cash-blocker-delete") ? button : null) } });
  assert.deepEqual(calls.map((c) => c.name), ["deletePaymentSubmission", "reload"]);
  assert.equal(calls[0].payload.paymentId, "p-mp");
  assert.equal(messages.at(-1).type, "success");
});

test("cancelling the confirmation deletes nothing", async () => {
  const { api, calls } = loadBlocker({ window: { confirm: () => false } });
  await api.confirmAndDeletePayment("p-mp", { disabled: false });
  assert.equal(calls.length, 0);
});

test("a click outside the guided button does nothing", async () => {
  const { api, calls } = loadBlocker();
  await api.handleCashBlockerClick({ target: { closest: () => null } });
  assert.equal(calls.length, 0);
});

test("the cash form has a place for the notice and the disabled option points to it", () => {
  assert.match(extract("ensureCashPaymentSection"), /id="cash-payment-blocker"/);
  assert.match(extract("renderCashPaymentCharges"), /en revisión: borrá el pago/);
  assert.match(extract("renderCashPaymentCharges"), /cashPaymentBlocker/);
});

test("the Comprobantes delete button uses the same confirm-and-delete flow", () => {
  const handler = app.slice(app.indexOf("const deletePaymentButton = event.target.closest("));
  assert.match(handler.slice(0, 1200), /confirmAndDeletePayment\(/);
});

test("the cash confirmation names the chosen payment channel", async () => {
  for (const [channel, wording] of [["cash", /en efectivo/], ["transfer", /por transferencia bancaria/], ["other", /por otro medio/]]) {
    const confirms = [];
    await submitCash({ receiptStatus: "generated" }, { channel, confirms });
    assert.match(confirms[0], wording, channel);
  }
});

// ---- test receipt email (SMTP check)
async function submitTestReceipt({ email = "jorge@example.com", admin = true, result = { ok: true, message: "Recibo de prueba enviado a jorge@example.com." }, fail = false } = {}) {
  const calls = [];
  const messages = [];
  const button = { disabled: false, setAttribute() {}, removeAttribute() {} };
  const context = {
    console,
    elements: { testReceiptEmailInput: { value: email }, testReceiptEmailButton: button },
    isAdminRole: () => admin,
    callWithClaimsRefreshRetry: async (name, payload) => {
      calls.push({ name, payload });
      if (fail) throw new Error("boom");
      return { data: result };
    },
    humanizeFunctionError: () => "No se pudo enviar.",
    setMessage: (text, type) => messages.push({ text, type }),
  };
  const submit = vm.runInNewContext(`${extract("handleTestReceiptEmailSubmit")}\nhandleTestReceiptEmailSubmit`, context);
  await submit({ preventDefault() {} });
  return { calls, messages, button };
}

test("the test receipt form sends the typed address to the backend and reports success", async () => {
  const { calls, messages } = await submitTestReceipt();
  assert.equal(calls[0].name, "sendTestReceiptEmail");
  assert.equal(calls[0].payload.email, "jorge@example.com");
  assert.equal(messages.at(-1).type, "success");
  assert.match(messages.at(-1).text, /jorge@example\.com/);
});

test("a failed test receipt shows the reason as a warning", async () => {
  const { messages } = await submitTestReceipt({ result: { ok: false, message: "Falta configurar SMTP para el envio de comprobantes." } });
  assert.equal(messages.at(-1).type, "warning");
  assert.match(messages.at(-1).text, /Falta configurar SMTP/);
});

test("the test receipt form needs an address and an administrator", async () => {
  const empty = await submitTestReceipt({ email: "  " });
  assert.equal(empty.calls.length, 0);
  assert.equal(empty.messages.at(-1).type, "error");
  const notAdmin = await submitTestReceipt({ admin: false });
  assert.equal(notAdmin.calls.length, 0);
});

test("a backend error re-enables the button and shows an error", async () => {
  const { messages, button } = await submitTestReceipt({ fail: true });
  assert.equal(messages.at(-1).type, "error");
  assert.equal(button.disabled, false);
});

test("the cash section offers the test receipt form", () => {
  const body = extract("ensureCashPaymentSection");
  assert.match(body, /id="test-receipt-email-form"/);
  assert.match(body, /id="test-receipt-email"/);
  assert.match(body, /Enviar recibo de prueba/);
});
