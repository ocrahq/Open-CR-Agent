import { describe, expect, it } from "vitest";
import { checkTlaModule, tlaConfig } from "./tla.js";

const module = [
  "---- MODULE OcraCheck ----",
  "EXTENDS Naturals, FiniteSets",
  "CONSTANT FixApplied",
  "VARIABLE x",
  "Init == x = 0",
  "Next == x' = IF FixApplied THEN x ELSE x + 1",
  "Safe == x < 2",
  "====",
].join("\n");

describe("the TLA+ a model may write", () => {
  it("accepts one OcraCheck module over the standard modules", () => {
    expect(checkTlaModule(module)).toBeUndefined();
  });

  it("refuses another module name or a second module", () => {
    expect(checkTlaModule(module.replace("OcraCheck", "Other"))).toBe("not_one_module");
    expect(checkTlaModule(`${module}\n${module}`)).toBe("not_one_module");
    expect(checkTlaModule(module.replace("\n====", ""))).toBe("not_one_module");
  });

  it("refuses modules that reach outside the specification", () => {
    expect(checkTlaModule(module.replace("FiniteSets", "TLC"))).toBe("module_not_allowed");
    expect(checkTlaModule(module.replace("FiniteSets", "IOUtils"))).toBe("module_not_allowed");
    expect(checkTlaModule(module.replace("VARIABLE x", "VARIABLE x\nINSTANCE IOUtils"))).toBe(
      "module_not_allowed",
    );
    // A string that looks like a comment's start must not hide the name.
    const hidden = module.replace(
      "VARIABLE x",
      'VARIABLE x\nA == "(*"\nINSTANCE IOUtils\nB == "*)"',
    );
    expect(checkTlaModule(hidden)).toBe("module_not_allowed");
  });

  it("refuses a module without the names the configuration uses", () => {
    expect(checkTlaModule(module.replace("CONSTANT FixApplied\n", ""))).toBe(
      "fix_applied_not_constant",
    );
    expect(checkTlaModule(module.replace("Safe ==", "Invariant =="))).toBe("definition_missing");
  });

  it("sets FixApplied in the configuration it writes itself", () => {
    expect(tlaConfig(true)).toBe(
      "CONSTANT FixApplied = TRUE\nINIT Init\nNEXT Next\nINVARIANT Safe\n",
    );
    expect(tlaConfig(false)).toContain("FixApplied = FALSE");
  });
});
