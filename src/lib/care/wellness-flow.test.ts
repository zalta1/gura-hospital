// Run: node --test src/lib/care/wellness-flow.test.ts   (Node >= 22.18 strips types natively)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FALLBACK_QUESTIONS,
  answer,
  answerLabel,
  back,
  currentQuestion,
  isComplete,
  optionsFor,
  progress,
  startFlow,
} from "./wellness-flow.ts";

describe("care wellness flow", () => {
  it("walks every question in order and completes", () => {
    let s = startFlow(FALLBACK_QUESTIONS);
    assert.equal(currentQuestion(s)?.id, "feeling");
    s = answer(s, "worse");
    assert.equal(currentQuestion(s)?.id, "pain");
    s = answer(s, 7);
    for (const v of ["no", "no", "no", "no", "yes"]) s = answer(s, v);
    assert.ok(isComplete(s));
    assert.equal(currentQuestion(s), null);
    assert.deepEqual(s.answers, {
      feeling: "worse",
      pain: 7,
      fever: "no",
      breathing: "no",
      chest_pain: "no",
      fainting: "no",
      medicines: "yes",
    });
  });

  it("ignores invalid answers", () => {
    let s = startFlow(FALLBACK_QUESTIONS);
    s = answer(s, "terrible");
    assert.equal(s.index, 0);
    s = answer(s, "same");
    assert.equal(answer(s, 11), s);
    assert.equal(answer(s, "5"), s);
  });

  it("back() drops the previous answer", () => {
    let s = answer(startFlow(FALLBACK_QUESTIONS), "better");
    s = back(s);
    assert.equal(s.index, 0);
    assert.deepEqual(s.answers, {});
    assert.equal(back(s), s);
  });

  it("normalizes options and labels", () => {
    const scale = FALLBACK_QUESTIONS.find((q) => q.id === "pain")!;
    assert.equal(optionsFor(scale).length, 11);
    assert.equal(answerLabel(scale, 3), "3 / 10");
    const choice = { id: "feeling", text: "", text_sw: "", type: "choice" as const, options: ["better", "worse"] };
    assert.deepEqual(optionsFor(choice).map((o) => o.label), ["Better", "Worse"]);
    const yn = FALLBACK_QUESTIONS.find((q) => q.id === "fever")!;
    assert.equal(answerLabel(yn, "yes"), "Yes");
    assert.deepEqual(progress(startFlow(FALLBACK_QUESTIONS)), { step: 1, total: 7 });
  });
});
