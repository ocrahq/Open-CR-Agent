import { describe, expect, it } from "vitest";
import { MAX_CHECK_MODEL_CHARS } from "./limits.js";
import { checkSmtModel, smtScripts } from "./smt.js";

const model = [
  "(declare-const fix_applied Bool)",
  "(declare-const n Int) ; the length",
  "(assert (>= n 0))",
  "(define-fun last () Int (ite fix_applied (- n 1) n))",
].join("\n");
const violation = "(>= last n)";

describe("the SMT-LIB a model may write", () => {
  it("accepts declarations, definitions and assertions over fix_applied", () => {
    expect(checkSmtModel({ model, violation })).toBeUndefined();
  });

  it.each([
    "(check-sat)",
    "(get-model)",
    '(set-option :trace-file-name "/tmp/x")',
    "(set-logic ALL)",
    '(echo "hello")',
    "(push 1)",
    '(include "/etc/passwd")',
    "(define-fun-rec loop ((x Int)) Int (loop x))",
    "(eval n)",
  ])("refuses the command %s", (command) => {
    expect(checkSmtModel({ model: `${model}\n${command}`, violation })).toBe("command_not_allowed");
  });

  it("refuses a model that does not declare fix_applied exactly once", () => {
    const without = model.replace("(declare-const fix_applied Bool)\n", "");
    expect(checkSmtModel({ model: without, violation })).toBe("fix_applied_not_declared_once");
    expect(checkSmtModel({ model: `${model}\n(declare-const fix_applied Bool)`, violation })).toBe(
      "fix_applied_not_declared_once",
    );
    expect(
      checkSmtModel({ model: `${model}\n(define-fun fix_applied () Bool true)`, violation }),
    ).toBe("fix_applied_not_declared_once");
    expect(
      checkSmtModel({ model: `${model}\n(declare-fun |fix_applied| () Bool)`, violation }),
    ).toBe("fix_applied_not_declared_once");
  });

  it("refuses text that could end or follow the engine's own assertions", () => {
    expect(checkSmtModel({ model: `${model})`, violation })).toBe("unbalanced");
    expect(checkSmtModel({ model: `${model}\n(assert (> n 1)`, violation })).toBe("unbalanced");
    expect(checkSmtModel({ model, violation: "true) (check-sat" })).toBe("unbalanced");
    expect(checkSmtModel({ model, violation: "(> n 1) (< n 0)" })).toBe("violation_not_one_term");
    expect(checkSmtModel({ model: `${model}\ncheck-sat`, violation })).toBe("unbalanced");
  });

  it("reads parentheses in comments, strings and quoted symbols as text", () => {
    const quoted = [
      model,
      "; a comment with ) in it",
      '(declare-const s String) (assert (= s "a ) "" b"))',
      "(declare-const |odd ) name| Int)",
    ].join("\n");
    expect(checkSmtModel({ model: quoted, violation })).toBeUndefined();
  });

  it("refuses a model past the size a finding keeps", () => {
    const long = `${model}\n; ${"x".repeat(MAX_CHECK_MODEL_CHARS)}`;
    expect(checkSmtModel({ model: long, violation })).toBe("too_long");
  });

  it("asks about the code as changed and as fixed, with and without the violation", () => {
    const scripts = smtScripts({ model, violation });
    expect(scripts.changed).toBe(`${model}\n(assert (not fix_applied))\n(assert ${violation})`);
    expect(scripts.fixed).toBe(`${model}\n(assert fix_applied)\n(assert ${violation})`);
    expect(scripts.changedBehaves).toBe(`${model}\n(assert (not fix_applied))`);
    expect(scripts.fixedBehaves).toBe(`${model}\n(assert fix_applied)`);
  });
});
