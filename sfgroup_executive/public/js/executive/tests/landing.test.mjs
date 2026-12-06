import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRedirect } from "../landing_rule.js";

const R = ["Executive Dashboard", "Employee"];

test("redirects role holder from home", () => {
  assert.equal(shouldRedirect([], R, false), true);
  assert.equal(shouldRedirect(["Workspaces"], R, false), true);
  assert.equal(shouldRedirect(["Workspaces", ""], R, false), true);
});
test("does not redirect from any other page", () => {
  assert.equal(shouldRedirect(["Workspaces", "Accounting"], R, false), false);
  assert.equal(shouldRedirect(["List", "Sales Invoice"], R, false), false);
  assert.equal(shouldRedirect(["executive-dashboard"], R, false), false);
});
test("does not redirect users without the role", () => {
  assert.equal(shouldRedirect([], ["Employee", "System Manager"], false), false);
  assert.equal(shouldRedirect([], [], false), false);
});
test("does not redirect twice in a session", () => {
  assert.equal(shouldRedirect([], R, true), false);
});
test("the Executive module always opens the dashboard, every time", () => {
  assert.equal(shouldRedirect(["Workspaces", "Executive"], R, true), true);
  assert.equal(shouldRedirect(["Workspaces", "executive"], R, true), true);  // Frappe 16 routes use the lower-case name
  assert.equal(shouldRedirect(["Workspaces", "Executive"], ["System Manager"], false), false);
});
test("Frappe 16: opening the SFGroup Executive app itself opens the dashboard, every time", () => {
  // /desk/sfgroup-executive (app switcher, sidebar header) routes as ["sfgroup-executive"]
  assert.equal(shouldRedirect(["sfgroup-executive"], R, true), true);
  assert.equal(shouldRedirect(["sfgroup-executive"], R, false), true);
  assert.equal(shouldRedirect(["sfgroup-executive"], ["System Manager"], false), false);
  assert.equal(shouldRedirect(["accounting"], R, true), false);  // another app's front page is left alone
});
