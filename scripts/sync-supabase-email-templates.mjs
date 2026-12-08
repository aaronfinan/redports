#!/usr/bin/env node
/**
 * Push branded auth email templates from supabase/templates/ to a hosted Supabase project.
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

const templates = {
  confirmation: {
    subjectKey: "mailer_subjects_confirmation",
    contentKey: "mailer_templates_confirmation_content",
    subject: "Confirm your Redports account",
    file: "confirmation.html",
  },
  recovery: {
    subjectKey: "mailer_subjects_recovery",
    contentKey: "mailer_templates_recovery_content",
    subject: "Reset your Redports password",
    file: "recovery.html",
  },
  magic_link: {
    subjectKey: "mailer_subjects_magic_link",
    contentKey: "mailer_templates_magic_link_content",
    subject: "Sign in to Redports",
    file: "magic_link.html",
  },
  invite: {
    subjectKey: "mailer_subjects_invite",
    contentKey: "mailer_templates_invite_content",
    subject: "You're invited to Redports",
    file: "invite.html",
  },
  email_change: {
    subjectKey: "mailer_subjects_email_change",
    contentKey: "mailer_templates_email_change_content",
    subject: "Confirm your new Redports email",
    file: "email_change.html",
  },
};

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
for (const config of Object.values(templates)) {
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

console.log(`Synced ${Object.keys(templates).length} email templates to project ${projectRef}.`);
