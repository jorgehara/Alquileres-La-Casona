import assert from "node:assert/strict";
import { rentalPeriod } from "../functions/lib/lib/utils.js";

assert.equal(rentalPeriod(new Date(2026, 11, 1)), "2026-12");
assert.equal(rentalPeriod(new Date(2027, 0, 1)), "2027-01");
console.log("current-month rental periods verified");
