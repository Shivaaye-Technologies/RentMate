import { describe, expect, it } from "vitest";
import {
  CONTACT_EXAMPLES,
  CONTACT_EXAMPLES_V2,
  CONTACT_EXAMPLES_V3,
  CONTACT_MESSAGES,
  contactErrorMessage,
  contactProblem,
  contactProblemIn,
  findContactInfo,
} from "./contactGuard";

describe("contact guard", () => {
  it.each(CONTACT_EXAMPLES)("%s -> %s", (text, kind) => {
    expect(findContactInfo(text)).toBe(kind);
  });

  it("lets job titles name employers but not contact details", () => {
    expect(findContactInfo("Engineer at Paytm", false)).toBeNull();
    expect(findContactInfo("Product at Facebook", false)).toBeNull();
    expect(findContactInfo("Recruiter, mail hr@acme.in", false)).toBe("email");
    expect(findContactInfo("Call 9876543210", false)).toBe("phone");
  });
});

// Regression (Round 5.1): evasions found in review are caught; ordinary text that v1 refused now passes.
describe("contact guard version 2", () => {
  it.each(CONTACT_EXAMPLES_V2)("%s -> %s", (text, kind) => {
    expect(findContactInfo(text)).toBe(kind);
  });

  it("explains what was found, per kind, and names the field", () => {
    expect(contactProblem("abc at gmail dot com")).toBe(CONTACT_MESSAGES.email);
    expect(contactProblem("Coffee at 5?")).toBeNull();
    expect(
      contactProblemIn([
        { label: "Name", text: "Asha" },
        { label: "Job", text: "Designer at Paytm", strict: false },
        { label: "Bio", text: "ping me on ९८७६५४३२१०" },
      ]),
    ).toBe(`Bio: ${CONTACT_MESSAGES.phone}`);
  });

  it("turns a database refusal into the same message", () => {
    expect(contactErrorMessage({ code: "23514", details: "contact:link", message: "x" })).toBe(
      CONTACT_MESSAGES.link,
    );
    expect(
      contactErrorMessage({ code: "23514", details: null, message: "new row violates check constraint" }),
    ).toBeNull();
    expect(contactErrorMessage({ code: "42501", details: "contact:phone" })).toBeNull();
    expect(contactErrorMessage(null)).toBeNull();
  });
});

// Regression (version 3): ordinary text that version 2 refused now sends; the evasions it targeted are still caught.
describe("contact guard version 3", () => {
  it.each(CONTACT_EXAMPLES_V3)("%s -> %s", (text, kind) => {
    expect(findContactInfo(text)).toBe(kind);
  });

  it("lets job titles name mail providers as employers, but not addresses", () => {
    expect(findContactInfo("Software engineer at Yahoo", false)).toBeNull();
    expect(findContactInfo("Intern at Outlook", false)).toBeNull();
    expect(findContactInfo("Engineer, asha92 at yahoo", false)).toBe("email");
    expect(findContactInfo("mail me at gmail", false)).toBe("email");
  });

  it("keeps every earlier example's result", () => {
    for (const [text, kind] of [...CONTACT_EXAMPLES, ...CONTACT_EXAMPLES_V2])
      expect(findContactInfo(text)).toBe(kind);
  });
});

describe("contact guard database test", () => {
  it("uses exactly these examples (regenerate with node scripts/gen-contact-guard-test.mjs)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/tests/contact_info_guard.sql", import.meta.url),
      "utf8",
    );
    for (const [text] of CONTACT_EXAMPLES) expect(sql).toContain(`'${text.replace(/'/g, "''")}'`);
  });

  it("version 2 uses every example and message (regenerate with node scripts/gen-contact-guard-test.mjs)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/tests/contact_guard_v2.sql", import.meta.url),
      "utf8",
    );
    for (const [text] of [...CONTACT_EXAMPLES, ...CONTACT_EXAMPLES_V2])
      expect(sql).toContain(`'${text.replace(/'/g, "''")}'`);
    for (const msg of Object.values(CONTACT_MESSAGES)) expect(sql).toContain(`'${msg.replace(/'/g, "''")}'`);
    const migration = readFileSync(
      new URL("../../../supabase/migrations/20261129180000_contact_guard_v2.sql", import.meta.url),
      "utf8",
    );
    for (const msg of Object.values(CONTACT_MESSAGES)) expect(migration).toContain(msg.replace(/'/g, "''"));
  });

  it("version 3 uses every example (regenerate from CONTACT_EXAMPLES, _V2 and _V3)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/tests/contact_guard_v3.sql", import.meta.url),
      "utf8",
    );
    for (const [text] of [...CONTACT_EXAMPLES, ...CONTACT_EXAMPLES_V2, ...CONTACT_EXAMPLES_V3])
      expect(sql).toContain(`'${text.replace(/'/g, "''")}'`);
  });
});
