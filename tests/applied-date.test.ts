import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { loadSource } from "./helpers.ts";

const appliedDateLib = loadSource<typeof import("../src/lib/applied-date.ts")>(
  "src/lib/applied-date.ts",
  {}
);

describe("Applied Date utilities", () => {
  test("toAppliedDateInputValue formats dates in Europe/Warsaw", () => {
    const now = Date.UTC(2026, 11, 11, 10, 0, 0);
    // 23:30 UTC on Dec 10 is already Dec 11 00:30 in Europe/Warsaw (UTC+1)
    assert.equal(
      appliedDateLib.toAppliedDateInputValue("2026-12-10T23:30:00Z", now),
      "2026-12-11"
    );
    assert.equal(appliedDateLib.toAppliedDateInputValue(null, now), "2026-12-11");
  });

  test("parseAppliedDateInput stores valid YYYY-MM-DD as UTC noon and rejects invalid or future dates", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0, 0);

    const valid = appliedDateLib.parseAppliedDateInput("2026-12-03", now);
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.date.toISOString(), "2026-12-03T12:00:00.000Z");
      assert.equal(appliedDateLib.formatAppliedDateLabel(valid.date), "3 Dec");
    }

    assert.equal(appliedDateLib.parseAppliedDateInput("2026-02-30", now).ok, false);
    assert.equal(appliedDateLib.parseAppliedDateInput("12-03-2026", now).ok, false);
    assert.equal(appliedDateLib.parseAppliedDateInput("1999-12-31", now).ok, false);
    assert.equal(appliedDateLib.parseAppliedDateInput("2026-12-12", now).ok, false);
  });
});
