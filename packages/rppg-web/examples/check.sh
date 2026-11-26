#!/usr/bin/env bash
# Checks the three examples against the package as npm would ship it: packs the built dist and pkg into a tarball,
# installs it with the example dependencies in a temp folder, type-checks every example strictly (skipLibCheck off),
# and runs `vite build` on plain-esm and vite-react. Needs the npm registry. Leaves nothing behind.
set -euo pipefail

PKG="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/rppg-examples.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

if [ ! -f "$PKG/dist/index.js" ]; then
	echo "dist missing: building the package"
	(cd "$PKG" && pnpm run build)
fi
[ -f "$PKG/pkg/rppg_wasm.js" ] || { echo "pkg/rppg_wasm.js missing: run pnpm run build:wasm first" >&2; exit 1; }

# Pack what is on disk, never rebuild it: npm pack runs the package's "prepare" (a build) even with --ignore-scripts,
# so the shipped files (package.json "files") are staged with a script-free package.json and packed from there.
STAGE="$WORK/stage"
mkdir -p "$STAGE"
node -e '
const fs = require("fs"), path = require("path");
const [pkgDir, stage] = process.argv.slice(1);
const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
for (const f of pkg.files) fs.cpSync(path.join(pkgDir, f), path.join(stage, f), { recursive: true });
delete pkg.scripts;
delete pkg.devDependencies;
fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify(pkg, null, 2));
' "$PKG" "$STAGE"
TARBALL="$(cd "$STAGE" && npm pack --silent --pack-destination "$WORK" | tail -n 1)"
echo "packed $TARBALL from the files package.json ships"
LIST="$(tar -tzf "$WORK/$TARBALL")"
for f in package/api.json package/SKILL.md package/llms.txt package/dist/index.d.ts package/pkg/rppg_wasm_bg.wasm; do
	grep -qx "$f" <<<"$LIST" || { echo "tarball lacks $f" >&2; exit 1; }
done
if grep -qE '^package/(examples/|AGENTS\.md$)' <<<"$LIST"; then echo "tarball ships examples or AGENTS.md" >&2; exit 1; fi
echo "tarball: $(wc -l <<<"$LIST") files, api.json and SKILL.md in, examples and AGENTS.md out"

cp -R "$PKG/examples" "$WORK/examples"
cat > "$WORK/package.json" <<JSON
{ "name": "rppg-web-examples-check", "private": true, "type": "module" }
JSON
(cd "$WORK" && npm install --no-audit --no-fund --loglevel=error \
	"./$TARBALL" \
	typescript@5.9.3 vite@8.3.8 @vitejs/plugin-react@6.2.1 \
	react@19.2.9 react-dom@19.2.9 @types/react@19.2.18 @types/react-dom@19.2.7)

echo "== tsc --noEmit --strict (plain-esm, vite-react, client-host)"
(cd "$WORK" && npx --no-install tsc -p examples/tsconfig.json)
echo "tsc: 0 errors"

for ex in plain-esm vite-react; do
	echo "== vite build $ex"
	(cd "$WORK" && npx --no-install vite build "examples/$ex" --outDir "$WORK/out/$ex" --emptyOutDir --logLevel warn)
	[ -f "$WORK/out/$ex/index.html" ] || { echo "vite build $ex wrote no index.html" >&2; exit 1; }
	echo "vite build $ex: ok"
done

echo "examples check: PASS"
