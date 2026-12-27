import test from "node:test";
import assert from "node:assert/strict";
import { getBucketForRuns, calculatePoints } from "../src/routes/predictions.js";
import { formatOvers } from "../src/services/scoreboard.js";
import { fallbackModerate } from "../src/services/ai.js";

test("Unit: Cricket overs formatting (legal balls only)", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(1), "0.1");
  assert.equal(formatOvers(5), "0.5");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(19), "3.1");
  assert.equal(formatOvers(120), "20.0");
});

test("Unit: Prediction bucket classification", () => {
  assert.equal(getBucketForRuns(0), "0-5");
  assert.equal(getBucketForRuns(5), "0-5");
  assert.equal(getBucketForRuns(6), "6-10");
  assert.equal(getBucketForRuns(10), "6-10");
  assert.equal(getBucketForRuns(11), "11+");
  assert.equal(getBucketForRuns(24), "11+");
});

test("Unit: Prediction scoring (10 exact, 3 adjacent, 0 miss)", () => {
  assert.equal(calculatePoints("0-5", "0-5"), 10);
  assert.equal(calculatePoints("6-10", "6-10"), 10);
  assert.equal(calculatePoints("11+", "11+"), 10);

  assert.equal(calculatePoints("0-5", "6-10"), 3);
  assert.equal(calculatePoints("6-10", "0-5"), 3);
  assert.equal(calculatePoints("6-10", "11+"), 3);
  assert.equal(calculatePoints("11+", "6-10"), 3);

  assert.equal(calculatePoints("0-5", "11+"), 0);
  assert.equal(calculatePoints("11+", "0-5"), 0);
});

test("Unit: Chat moderation fallback filter", () => {
  assert.equal(fallbackModerate("What a six by Kohli!").allowed, true);
  assert.equal(fallbackModerate("Great bowling spell!").allowed, true);
  assert.equal(fallbackModerate("you are an idiot").allowed, true); // non-severe
  assert.equal(fallbackModerate("fuck this umpire").allowed, false);
  assert.equal(fallbackModerate("total bullshit").allowed, true); // word boundary check
  assert.equal(fallbackModerate("what a shit shot").allowed, false);
});
