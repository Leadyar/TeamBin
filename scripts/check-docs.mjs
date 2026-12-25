// Checks relative links and heading anchors in the repository's Markdown.
// External links are left out: they fail at random.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const files = execFileSync("git", ["ls-files", "*.md"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => file && !file.startsWith(".claude/"));

const withoutCode = (text) => text.replace(/^```.*?^```/gms, "").replace(/<!--.*?-->/gs, "");

/** The anchors GitHub gives to the headings of a file. */
function anchors(file) {
  const seen = new Map();
  const result = new Set();
  for (const [, heading] of withoutCode(readFileSync(file, "utf8")).matchAll(/^#{1,6}\s+(.*)$/gm)) {
    const slug = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*]/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, "")
      .replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    result.add(count ? `${slug}-${count}` : slug);
  }
  return result;
}

const problems = [];
let checked = 0;
for (const file of files) {
  const text = withoutCode(readFileSync(file, "utf8")).replace(/`[^`\n]*`/g, "");
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:src|href)="([^"]+)"/g)];
  for (const [, link] of links) {
    if (/^[a-z]+:/i.test(link)) continue;
    checked += 1;
    const [target, anchor] = link.split("#");
    const resolved = target ? path.join(path.dirname(file), decodeURIComponent(target)) : file;
    if (!existsSync(resolved)) problems.push(`${file}: ${link} (no such file)`);
    else if (anchor && resolved.endsWith(".md") && !anchors(resolved).has(anchor)) {
      problems.push(`${file}: ${link} (no such heading)`);
    }
  }
}

for (const problem of problems) console.error(problem);
console.log(`${files.length} files, ${checked} links, ${problems.length} broken`);
process.exitCode = problems.length ? 1 : 0;
