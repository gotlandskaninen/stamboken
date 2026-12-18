#!/usr/bin/env bash
# Varje användarvänd route i Next.js-appen måste ha ett avsnitt i användar-
# manualen eller i handboken för genbanksansvariga och administratörer, och
# varje sida i medlemsregistret (/medlem) ett avsnitt i guiden för matrikeln. Avsnittet märks med en HTML-kommentar direkt under rubriken:
#   <!-- route: /stamboken/min-besattning -->
# Routen är page.tsx-sökvägen utan route-grupper "(…)", med [param] bevarat.
# Körs i CI (lint.yml) och av scripts/ci-local.sh; avslutar med 1 och listar
# routes som saknar avsnitt.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANUAL="$ROOT/next-app/public/stamboken/manual/USER_MANUAL.md"
HANDBOOK="$ROOT/next-app/content/handbok/HANDBOK.md"
GUIDE="$ROOT/next-app/content/matrikel-guide/GUIDE.md"
APP="$ROOT/next-app/src/app/(app)"

missing=0

# check <dokument[:dokument…]> <page.tsx-filer…>: avsnittet får stå i vilket
# som helst av dokumenten.
check() {
	local docs="$1" total=0 page route doc found list
	shift
	for page in "$@"; do
		route="${page#"$APP"}"
		route="${route%/page.tsx}"
		route="$(sed -E 's#/\([^/]*\)##g' <<<"$route")"
		total=$((total + 1))
		found=0
		IFS=: read -ra list <<<"$docs"
		for doc in "${list[@]}"; do
			grep -qF -- "<!-- route: $route -->" "$doc" && found=1
		done
		if [ "$found" -eq 0 ]; then
			echo "SAKNAS: $route (${page#"$ROOT"/})"
			missing=$((missing + 1))
		fi
	done
	echo "Täckning: $total routes kontrollerade mot ${docs//$ROOT\//}"
}

# Handbokens egen sida behöver inget avsnitt.
mapfile -t manual_pages < <(find "$APP/stamboken" "$APP/(auth)/auth" -name page.tsx -not -path "$APP/stamboken/(dashboard)/handbok/page.tsx" | sort)
check "$MANUAL:$HANDBOOK" "${manual_pages[@]}"
# The guide page itself needs no section.
mapfile -t guide_pages < <(find "$APP/medlem" -name page.tsx -not -path "*/medlem/guide/*" | sort)
check "$GUIDE" "${guide_pages[@]}"

if [ "$missing" -gt 0 ]; then
	echo "$missing routes saknar avsnitt. Lägg till '<!-- route: … -->' under rubriken för varje route ovan." >&2
	exit 1
fi
