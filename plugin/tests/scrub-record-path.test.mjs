// The record-path class of the publish scrub refuses a twin's dated records leaving it. lib.sh owns two pieces:
// RECORD_DIR_RE (a records directory at a path start: any published file under it hits, whatever its name, and wrapup.sh
// selects any named file under it) and RECORD_MENTION_RE (a record's path in text: the directory followed by a name).
// A mention of the directory alone (a rules text quoting it), a glob or a placeholder under it, and a URL whose host ends
// in .org do not hit. This test reads both regexes from lib.sh as it stands (no copy here), runs `publish.sh scan --tree`
// on a fixture tree with a pattern bag holding only them, and checks which files hit; then checks wrapup's selection
// (Python re.search on a named path).
//   node --test plugin/tests/
// Needs bash, python3, jq and git on PATH (the plugin needs them anyway).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = process.env.BEAST_TEST_SCRIPTS || join(here, "..", "scripts");

// The records directory is assembled, so no line of this file is itself a record path the scrub refuses.
const R = "records" + "/";

const libVar = (name) => execFileSync("bash", ["-c", `source "$1/lib.sh"; printf %s "$${name}"`, "_", SCRIPTS], { encoding: "utf8" });
const DIR_RE = libVar("RECORD_DIR_RE");
const MENTION_RE = libVar("RECORD_MENTION_RE");

// The EGPT rules sentence that made 36 false hits on the EGPT twin's publish, as quoted in its files.
const EGPT = `- \`docs/private/**\` and \`confidential/\` in any repository; \`org/${R}\` beyond what a question`;

// path -> content. `hit` says whether the record-path class must refuse the file (as content or as path name).
const FIXTURES = [
  // false positives: a mention of the directory, globs, placeholders, look-alike hosts and names
  { path: "12_SINGULARITY/packet/governing-rules.txt", hit: false, text: `${EGPT}\n  requires.\n` },
  { path: "runs/A1/02-judge-seat.jsonl", hit: false, text: `{"text":"${EGPT}\\n  requires.\\n"}\n` },
  { path: "site-src/appeal/manifest.json", hit: false, text: `      "before": "\`org/${R}\` beyond",\n` },
  { path: "prose.md", hit: false, text: `Keep the records under docs/${R} or org/records and nothing else.\n` },
  { path: "prose-stop.md", hit: false, text: `Keep them under docs/${R}. Or org/${R}: both. (see org/${R}) [org/${R}](x)\n` },
  { path: "glob.md", hit: false, text: `Never read org/${R}** or docs/${R}<id>.md or org/${R}{2026-10-31}.md beyond the question.\n` },
  { path: "urls.md", hit: false, text: `See https://example.org/${R}1234 and https://archive.org/${R}x.\n` },
  { path: "names.md", hit: false, text: `The my-org/${R} and egpt-docs/${R}x folders are someone else's.\n` },
  // negative controls: record files as published paths, whatever their names
  { path: `org/${R}decisions/2026-10-31-x.md`, hit: true, text: "A ruling.\n" },
  { path: `docs/${R}2026-10-31.md`, hit: true, text: "A record.\n" },
  { path: `nested/org/${R}decisions/y.md`, hit: true, text: "A ruling.\n" },
  { path: `org/${R}.hidden.md`, hit: true, text: "x\n" },
  { path: `org/${R}.archive/old.md`, hit: true, text: "x\n" },
  { path: `org/${R}-dash.md`, hit: true, text: "x\n" },
  { path: `org/${R}@at.md`, hit: true, text: "x\n" },
  { path: `org/${R}#hash.md`, hit: true, text: "x\n" },
  { path: `org/${R}été.md`, hit: true, text: "x\n" },
  { path: `org/${R} space.md`, hit: true, text: "x\n" },
  { path: `docs/${R}(paren).md`, hit: true, text: "x\n" },
  { path: `docs/${R}~tilde.md`, hit: true, text: "x\n" },
  { path: `docs/${R}+plus.md`, hit: true, text: "x\n" },
  // negative controls: a record's path mentioned in text
  { path: "mention-org.md", hit: true, text: `The ruling is org/${R}decisions/2026-10-31-x.md, read it.\n` },
  { path: "mention-quoted.md", hit: true, text: `See \`org/${R}decisions/x.md\`.\n` },
  { path: "mention-docs.md", hit: true, text: `Moved to ./docs/${R}2026-10-31.md yesterday.\n` },
  { path: "mention-url.md", hit: true, text: `https://github.com/acme/twin/blob/main/org/${R}decisions/x.md\n` },
  { path: "mention-dir.md", hit: true, text: `Everything under org/${R}decisions/ is dated.\n` },
  { path: "mention-hidden.md", hit: true, text: `See org/${R}.hidden.md and nothing else.\n` },
  { path: "mention-archive.md", hit: true, text: `Moved to org/${R}.archive/old.md.\n` },
  { path: "mention-dash.md", hit: true, text: `See org/${R}-2026-10-31.md.\n` },
  { path: "mention-at.md", hit: true, text: `See org/${R}@sam/x.md.\n` },
  { path: "mention-hash.md", hit: true, text: `See org/${R}#x today.\n` },
  { path: "mention-nonascii.md", hit: true, text: `See org/${R}été-2026.md.\n` },
  { path: "mention-paren.md", hit: true, text: `(see docs/${R}(draft).md)\n` },
  { path: "mention-bracket.md", hit: true, text: `See org/${R}[2026]-x.md.\n` },
  { path: "mention-plus.md", hit: true, text: `See docs/${R}+plus.md.\n` },
  { path: "mention-tilde.md", hit: true, text: `See docs/${R}~tilde.md.\n` },
  { path: "mention-dollar.md", hit: true, text: `See org/${R}$ID.md.\n` },
  { path: "mention-percent.md", hit: true, text: `See org/${R}%20x.md.\n` },
  { path: "mention-mdlink.md", hit: true, text: `[ruling](org/${R}decisions/x.md)\n` },
];

function scan() {
  const dir = mkdtempSync(join(tmpdir(), "beast-scrub-rec-"));
  try {
    const tree = join(dir, "tree");
    for (const f of FIXTURES) {
      mkdirSync(join(tree, dirname(f.path)), { recursive: true });
      writeFileSync(join(tree, f.path), f.text);
    }
    const bag = join(dir, "bag.json");
    writeFileSync(bag, JSON.stringify({ bag: "beast-scrub-patterns/1", slugs: [], names: [], skipped: [], words: [],
      allow_words: [], roster: [], vendored: [], record_dir_re: DIR_RE, record_mention_re: MENTION_RE }));
    const r = spawnSync("bash", [join(SCRIPTS, "publish.sh"), "scan", "--patterns-file", bag, "--tree", tree], { encoding: "utf8" });
    assert.ok(r.status === 0 || r.status === 1, `publish.sh scan exited ${r.status}: ${r.stderr}`);
    const hit = new Map();   // file -> [lines]
    for (const l of r.stdout.split("\n").filter(Boolean)) {
      const m = /^(.+?):(\d+) (\S+) (.*)$/.exec(l);
      assert.ok(m, `not a contract line: ${l}`);
      assert.ok(m[3] === "record-path" || (m[3] === "path-name" && m[4].length > 0), `unexpected class in: ${l}`);
      hit.set(m[1], [...(hit.get(m[1]) || []), l]);
    }
    return { status: r.status, hit };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("record-path: lib.sh exports the directory and the mention regexes", () => {
  assert.ok(DIR_RE.length > 0, "lib.sh has no RECORD_DIR_RE");
  assert.ok(MENTION_RE.startsWith(DIR_RE) && MENTION_RE.length > DIR_RE.length, "RECORD_MENTION_RE is RECORD_DIR_RE followed by a name");
});

test("record-path: a mention of the records directory, a glob, a placeholder and a .org URL do not hit", () => {
  const { hit } = scan();
  const wrong = FIXTURES.filter((f) => !f.hit && hit.has(f.path)).map((f) => `${f.path}: ${hit.get(f.path).join(" | ")}`);
  assert.deepEqual(wrong, [], "false positives");
});

test("record-path: a record file, whatever its name, as a path and as a mentioned path, still hits", () => {
  const { status, hit } = scan();
  const missed = FIXTURES.filter((f) => f.hit && !hit.has(f.path)).map((f) => f.path);
  assert.deepEqual(missed, [], "record paths the scrub let through");
  assert.equal(status, 1, "a scan with hits exits 1");
  for (const f of FIXTURES.filter((f) => f.hit && f.path.includes(R))) {
    assert.ok(hit.get(f.path).some((l) => l.startsWith(`${f.path}:0 path-name `)), `${f.path} refused as a path name`);
  }
});

test("record-path: wrapup's selection of named record files matches any file under a records directory", () => {
  const paths = [`org/${R}decisions/2026-10-31-x.md`, `docs/${R}2026-10-31.md`, `org/${R}.archive/a.md`, `org/${R}-dash.md`,
    `example.org/${R}x`, `egpt-docs/${R}x`];
  const out = execFileSync("python3", ["-I", "-c", "import re,sys\nfor p in sys.argv[2:]: print(bool(re.search(sys.argv[1], p)))", DIR_RE, ...paths], { encoding: "utf8" });
  assert.deepEqual(out.trim().split("\n"), ["True", "True", "True", "True", "False", "False"]);
});
