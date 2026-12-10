#!/usr/bin/env node
/**
 * Push branded auth email templates from supabase/templates/ to a hosted Supabase project.
 * Edit them in packages/core/src/email.ts, not here: the files are generated.
 *
 * Requires:
 *   SUPABASE_ACCESS_TOKEN — personal access token from https://supabase.com/dashboard/account/tokens
 *   SUPABASE_PROJECT_REF — the project's ref (the bit before .supabase.co)
 *
 * Usage:
 *   node scripts/sync-supabase-email-templates.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const templatesDir = join(root, "supabase", "templates");

const accessToken = process.env.SUPABASE_ACCESS_TOKEN;
const projectRef = process.env.SUPABASE_PROJECT_REF;

// Written by packages/core/test/email-templates.test.ts from packages/core/src/email.ts.
const templates = JSON.parse(readFileSync(join(templatesDir, "manifest.json"), "utf8"));

if (!accessToken) {
  console.error("Missing SUPABASE_ACCESS_TOKEN.");
  console.error("Create one at https://supabase.com/dashboard/account/tokens, then rerun:");
  console.error("  SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/sync-supabase-email-templates.mjs");
  process.exit(1);
}

if (!projectRef) {
  console.error("Missing SUPABASE_PROJECT_REF (the bit before .supabase.co in your project URL).");
  process.exit(1);
}

const payload = {};
for (const config of templates) {
  const html = readFileSync(join(templatesDir, config.file), "utf8").trim();
  payload[config.subjectKey] = config.subject;
  payload[config.contentKey] = html;
}

const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/config/auth`, {
  method: "PATCH",
  headers: {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(payload),
});

if (!response.ok) {
  const body = await response.text();
  console.error(`Failed to sync templates (${response.status}): ${body}`);
  process.exit(1);
}

console.log(`Synced ${templates.length} email templates to project ${projectRef}.`);
