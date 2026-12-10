/**
 * supabase/templates/ is generated from `authEmailTemplates`. This test
 * fails when the files fall behind; regenerate them with
 *   UPDATE_EMAIL_TEMPLATES=1 pnpm --filter @redports/core test email-templates
 * then push them to the hosted project with
 *   node scripts/sync-supabase-email-templates.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authEmailTemplates } from "../src/email.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const templatesDir = join(root, "supabase", "templates");
const update = process.env.UPDATE_EMAIL_TEMPLATES === "1";

const manifest = `${JSON.stringify(
  authEmailTemplates.map(({ file, section, name, subjectKey, contentKey, subject }) => ({
    file,
    section,
    name,
    subjectKey,
    contentKey,
    subject,
  })),
  null,
  2,
)}\n`;

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

describe("Supabase Auth email templates", () => {
  for (const template of authEmailTemplates) {
    it(`${template.file} is up to date`, () => {
      const path = join(templatesDir, template.file);
      if (update) writeFileSync(path, template.html);
      expect(read(path)).toBe(template.html);
    });
  }

  it("manifest.json is up to date", () => {
    const path = join(templatesDir, "manifest.json");
    if (update) writeFileSync(path, manifest);
    expect(read(path)).toBe(manifest);
  });

  it("config.toml points at every template with the same subject", () => {
    const config = read(join(root, "supabase", "config.toml"));
    for (const template of authEmailTemplates) {
      const block = [
        `[auth.email.${template.section}.${template.name}]`,
        ...(template.section === "notification" ? ["enabled = true"] : []),
        `subject = ${JSON.stringify(template.subject)}`,
        `content_path = "./supabase/templates/${template.file}"`,
      ].join("\n");
      expect(config).toContain(block);
    }
  });

  it("follows the house style", () => {
    for (const template of authEmailTemplates) {
      const words = `${template.subject} ${template.html.replace(/<[^>]+>/g, " ")}`;
      expect(words, template.file).not.toMatch(/\b([Ww]e|[Ww]e'll|[Ww]e've|[Oo]ur|us)\b/);
      expect(words, template.file).not.toMatch(/\b[Yy]our\b(?! phone)/);
      expect(words, template.file).not.toContain("24 hours");
      expect(template.html, template.file).toContain("Live Red61 reports on your phone");
      expect(template.html, template.file).toContain("studio project");
    }
  });
});
