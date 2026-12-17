import assert from "node:assert/strict";
import { test } from "node:test";
import { greeting } from "./example.js";

test("greeting は名前を含む", () => {
  assert.equal(greeting("x"), "x installed");
});
