// Run with: node --test scripts/verify-collection-month.mjs
// Transpiles only the pure helper and the receipt period formatter: no Firebase, no network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const require = createRequire(new URL("functions/package.json", root));
const ts = require("typescript");
const compile = (source) =>
  ts.transpileModule(source.replace(/^export /gm, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;

const utils = compile(read("functions/src/lib/utils.ts"));
const receipts = read("functions/src/modules/receipts.ts");
const formatPeriodSource = compile(
  receipts.slice(
    receipts.indexOf("function formatPeriod("),
    receipts.indexOf("function formatDni("),
  ),
);

const context = vm.createContext({ Intl, Date, Number, String, Math, require: () => ({}) });
vm.runInContext(`${utils}\n${formatPeriodSource}`, context);
const { collectionMonthOf, formatPeriod } = context;

test("the due month is the month after the stored period", () => {
  assert.equal(collectionMonthOf("2026-11"), "2026-12");
  assert.equal(collectionMonthOf("2026-12"), "2027-01");
});

test("an invalid period is returned unchanged", () => {
  assert.equal(collectionMonthOf(""), "");
  assert.equal(collectionMonthOf("sin-periodo"), "sin-periodo");
});

test("receipts show the month the payment belongs to", () => {
  assert.match(formatPeriod("2026-11"), /diciembre/i);
  assert.match(formatPeriod("2026-12"), /enero/i);
  assert.match(formatPeriod("2026-12"), /2027/);
});
