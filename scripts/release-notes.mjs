// Prints the notes of a release: its section of CHANGELOG.md, then the links.
// TeamBin shows the part above the `---` line before it updates.
import { readFileSync } from "node:fs";

const tag = process.argv[2] ?? "";
const version = tag.replace(/^v/, "");
const { version: packageVersion } = JSON.parse(readFileSync("package.json", "utf8"));
if (version !== packageVersion) {
  console.error(`The tag ${tag} does not match version ${packageVersion} in package.json.`);
  process.exit(1);
}

const sections = readFileSync("CHANGELOG.md", "utf8").replace(/\r\n/g, "\n").split(/^## /m);
const section = sections.find((text) => text.startsWith(`[${version}]`));
const notes = section?.slice(section.indexOf("\n") + 1).trim();
if (!notes) {
  console.error(`CHANGELOG.md has no entries under "## [${version}]".`);
  process.exit(1);
}

const files = `https://github.com/Leadyar/TeamBin/blob/${tag}`;
console.log(`${notes.replace(/\]\((?!https?:|#)([^)]+)\)/g, `](${files}/$1)`)}

---

How to install, and what to know before you start: [Installing a release](${files}/docs/development/releasing.md#installing-a-release).`);
