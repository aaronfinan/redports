import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SvelteKit throws on every form post to a page whose `actions` has a
 * `default` action next to named ones (action_default_with_named), which
 * unit tests calling the actions directly never see. This reads the route
 * files instead.
 */
const ROUTES = join(__dirname, "../../routes");

function serverFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return serverFiles(path);
    return entry.name === "+page.server.ts" ? [path] : [];
  });
}

function actionNames(source: string): string[] {
  const start = source.indexOf("export const actions");
  if (start === -1) return [];
  return [...source.slice(start).matchAll(/^ {2}([A-Za-z_$][\w$]*): async\b/gm)].map((match) => match[1]);
}

describe("route actions", () => {
  const files = serverFiles(ROUTES);

  it("finds the pages with actions", () => {
    expect(files.some((file) => file.includes("two-factor"))).toBe(true);
  });

  it.each(files.map((file) => [file.slice(ROUTES.length + 1), file]))(
    "%s doesn't mix a default action with named ones",
    (_name, file) => {
      const names = actionNames(readFileSync(file, "utf8"));
      if (names.includes("default")) expect(names).toEqual(["default"]);
    },
  );
});
