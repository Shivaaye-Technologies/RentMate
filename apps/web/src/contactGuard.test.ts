import { describe, expect, it } from "vitest";
import { CONTACT_EXAMPLES, findContactInfo } from "./contactGuard";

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

describe("contact guard database test", () => {
  it("uses exactly these examples (regenerate with node scripts/gen-contact-guard-test.mjs)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/tests/contact_info_guard.sql", import.meta.url),
      "utf8",
    );
    for (const [text] of CONTACT_EXAMPLES) expect(sql).toContain(`'${text.replace(/'/g, "''")}'`);
  });
});
