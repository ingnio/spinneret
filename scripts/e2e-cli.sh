#!/usr/bin/env bash
# End-to-end check of the command-line tool against the fixture site.
#
#   scripts/e2e-cli.sh <command that runs spinneret> <path to site.mjs> [work dir]
#
# Captures the fixture site before and after its "release" on two different
# ports, compares the runs, and checks the result. Used by CI and for trying
# the npm package on a clean machine.
set -euo pipefail

SPINNERET=${1:?"the command that runs spinneret"}
SITE=${2:?"path to tests/fixtures/site.mjs"}
WORK=${3:-$(mktemp -d)}
mkdir -p "$WORK"
cd "$WORK"

node "$SITE" 8791 & BEFORE_PID=$!
node "$SITE" 8792 v2 & AFTER_PID=$!
trap 'kill $BEFORE_PID $AFTER_PID 2>/dev/null || true' EXIT
sleep 1

echo "--- version"
$SPINNERET --version

echo "--- capture: before"
$SPINNERET http://127.0.0.1:8791/ -o before --viewport 1280,375 --screenshot-delay 0 --no-config
echo "--- capture: after (options from a settings file)"
cat > ci.json <<'JSON'
{ "url": "http://127.0.0.1:8792/", "out": "after", "viewport": [1280, 375], "screenshotDelay": 0,
  "diff": { "summary": "summary.md", "junit": "results.xml" } }
JSON
$SPINNERET --config ci.json

echo "--- diff"
set +e
$SPINNERET diff before after --config ci.json --json > diff.json
CODE=$?
set -e

cat summary.md
echo "--- checks"
[ "$CODE" = "1" ] || { echo "FAIL: diff exit code was $CODE, expected 1 (differences found)"; exit 1; }
node -e '
  const r = JSON.parse(require("fs").readFileSync("diff.json", "utf8"));
  const pages = {};
  for (const p of r.pages) (pages[p.status] ??= new Set()).add(new URL(p.url).pathname);
  const got = Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, [...v].sort().join(",")]));
  const want = { changed: "/pricing", added: "/changelog", removed: "/legacy", unchanged: "/,/about" };
  const bad = Object.keys(want).filter((k) => got[k] !== want[k]);
  if (r.matchedBy !== "path") bad.push("matchedBy=" + r.matchedBy);
  if (bad.length) { console.error("FAIL:", bad, "got", got); process.exit(1); }
  console.log("pages classified as expected, matched by", r.matchedBy);
'
# Three pages differ, each at two widths
grep -q 'tests="10" failures="6"' results.xml || { echo "FAIL: results.xml should report 6 failing cases of 10"; exit 1; }
grep -q '3 of 5 pages differ' summary.md || { echo "FAIL: summary.md headline is wrong"; exit 1; }
[ -f after/diff-report/index.html ] || { echo "FAIL: no HTML report"; exit 1; }

echo "--- sections and style in the manifest"
node -e '
  const m = JSON.parse(require("fs").readFileSync("after/manifest.json", "utf8"));
  const home = m.entries.find((e) => new URL(e.url).pathname === "/");
  const tags = (home.sections ?? []).map((s) => s.tag).join(",");
  if (tags !== "header,main") { console.error("FAIL: expected sections header,main, got " + tags); process.exit(1); }
  if (home.sections[1].heading?.text !== "Fixture Co.") { console.error("FAIL: the main section has no heading"); process.exit(1); }
  if (home.style?.background !== "rgb(246, 244, 238)" || home.style.dark !== false) { console.error("FAIL: wrong style signals"); process.exit(1); }
'

echo "--- fail conditions"
# The release breaks nothing, so these pass and the exit code stays "pages differ"
set +e
$SPINNERET diff before after --no-config -q -o checks-pass --fail-on errors,status,noindex,empty
PASSING=$?
# It does drop a page, which "removed" is there to catch
$SPINNERET diff before after --no-config -q -o checks-fail --fail-on removed 2> checks.txt
FAILING=$?
set -e
cat checks.txt
[ "$PASSING" = "1" ] || { echo "FAIL: passing checks should leave exit code 1, got $PASSING"; exit 1; }
[ "$FAILING" = "4" ] || { echo "FAIL: a failed check should exit 4, got $FAILING"; exit 1; }
grep -q 'FAIL removed .*/legacy: Page is gone' checks.txt || { echo "FAIL: the removed page was not named"; exit 1; }
echo "PASS"
