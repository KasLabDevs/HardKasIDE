import { describe, expect, it } from "vitest";
import {
  STARTER_CONTRACTS,
  filterBlueprints,
  joinPath,
  lastErrorLine,
  nextWizardStep,
  prevWizardStep
} from "./newProjectWizard";

describe("newProjectWizard helpers", () => {
  it("filters blueprints case-insensitively across name, badge, class and description", () => {
    expect(filterBlueprints("")).toHaveLength(STARTER_CONTRACTS.length);
    expect(filterBlueprints("escrow").map((b) => b.id)).toEqual(["covenant-escrow"]);
    expect(filterBlueprints("1:N").map((b) => b.id)).toEqual(["covenant-1-n"]);
    expect(filterBlueprints("PaymentSplitter").map((b) => b.id)).toEqual(["covenant-1-n"]);
    expect(filterBlueprints("minimal").map((b) => b.id)).toEqual(["none"]);
  });

  it("navigates across steps 1 -> 2 -> 3 and skips step 2 in minimal mode", () => {
    expect(nextWizardStep(1, false)).toBe(2);
    expect(nextWizardStep(2, false)).toBe(3);
    expect(nextWizardStep(3, false)).toBe(3);

    expect(nextWizardStep(1, true)).toBe(3);
    expect(prevWizardStep(3, true)).toBe(1);
    expect(prevWizardStep(3, false)).toBe(2);
    expect(prevWizardStep(2, false)).toBe(1);
  });

  it("preserves Windows backslash or POSIX forward slash when joining paths", () => {
    expect(joinPath("C:\\Users\\jrodr\\hardkas-projects\\", "my-app")).toBe("C:\\Users\\jrodr\\hardkas-projects\\my-app");
    expect(joinPath("/home/user/projects/", "my-app")).toBe("/home/user/projects/my-app");
  });
});

describe("lastErrorLine", () => {
  it("picks the last error-looking line, without colours or the npm prefix", () => {
    const log = [
      "$ hardkas init --json",
      "[step 1/4] Scaffolding",
      "\u001b[31mError: EACCES: permission denied, mkdir 'C:\\Users\\moxy\\my-hardkas-project\\x'\u001b[39m",
      "    at Object.mkdirSync (node:fs:1372:26)"
    ];
    expect(lastErrorLine(log)).toBe("EACCES: permission denied, mkdir 'C:\\Users\\moxy\\my-hardkas-project\\x'");
    expect(lastErrorLine(["npm ERR! code ENOTFOUND", "npm ERR! network request failed"])).toBe("network request failed");
  });

  it("recognises cmd.exe's command-not-found line, in English and Spanish", () => {
    expect(lastErrorLine(["'npm' is not recognized as an internal or external command,"])).toContain("is not recognized");
    expect(lastErrorLine(["\"C:\\Users\\Ana\" no se reconoce como un comando interno o externo,"])).toContain("no se reconoce");
  });

  it("returns null when nothing reads like an error", () => {
    expect(lastErrorLine(["[step 1/4] Scaffolding", "done"])).toBeNull();
  });
});
