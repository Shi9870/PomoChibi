import assert from "node:assert/strict";
import test from "node:test";
import { createIdleMonitor, hasActivityWakeConsent, initializeWakeConsent } from "../src/idleMonitor.ts";

const consent = "pomo-chibi.activity-wake-consent.v2";
const threshold = "pomo-chibi.idle-threshold-minutes.v1";

function fixture(t) {
  const values = new Map([[consent, "true"], [threshold, "15"]]);
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  let polls = 0;
  globalThis.window = { clearInterval() {}, setInterval() { return ++polls; } };
  t.after(() => { delete globalThis.window; delete globalThis.localStorage; });
  const monitor = createIdleMonitor({ away: { isTransitioning: () => false } });
  monitor.loadThreshold();
  return { values, monitor, polls: () => polls };
}

test("upgrading or repairing an existing installation preserves explicit consent", t => {
  const { monitor, polls } = fixture(t);
  initializeWakeConsent(0);
  monitor.start();
  assert.equal(hasActivityWakeConsent(), true);
  assert.equal(polls(), 1);
});

test("reinstall keeps preferences but requires fresh consent after each removal", t => {
  const { values, monitor, polls } = fixture(t);
  initializeWakeConsent(1);
  monitor.start();
  assert.equal(polls(), 0);
  assert.equal(values.has(consent), false);
  assert.equal(monitor.thresholdMinutes(), 15);
  monitor.saveSettings(true, 12);
  assert.equal(polls(), 1);
  initializeWakeConsent(1);
  assert.equal(hasActivityWakeConsent(), true);
  initializeWakeConsent(2);
  assert.equal(hasActivityWakeConsent(), false);
  assert.equal(values.get(threshold), "12");
  monitor.saveSettings(true, 8);
  monitor.saveSettings(false, 8);
  initializeWakeConsent(2);
  assert.equal(hasActivityWakeConsent(), false);
});

test("unreadable generation never restores or persists consent", t => {
  const { values, monitor } = fixture(t);
  initializeWakeConsent(null);
  assert.equal(hasActivityWakeConsent(), false);
  monitor.saveSettings(true, 10);
  assert.equal(hasActivityWakeConsent(), true);
  assert.equal(values.has(consent), false);
  initializeWakeConsent(null);
  assert.equal(hasActivityWakeConsent(), false);
});
