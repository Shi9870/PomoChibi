import test from "node:test";
import assert from "node:assert/strict";
import { covers, coverPhase, parseCover } from "../src/cityCover.ts";

test("local city covers change at six boundaries including a night spanning midnight", () => {
  const hours = [4,4,4,5,5,5,0,0,0,0,0,1,1,1,1,1,2,2,2,3,3,3,4,4];
  for (let hour = 0; hour < 24; hour++) {
    assert.equal(coverPhase("auto", hour), hours[hour]);
    for (const [phase, id] of covers.entries()) {
      assert.equal(coverPhase(parseCover(id), hour), phase);
    }
  }
});

test("missing and unrecognized cover choices use local time", () => {
  for (const value of [null, "", "0", "unknown", "auto"]) assert.equal(parseCover(value), "auto");
});
