#!/usr/bin/env python3
"""
Automated multi-year catalog integrity & values policy verifier for Slate.
Runs locally and inside GitHub Actions before any automated catalog commit.
Exits non-zero if any safety, quality, profile, or schema invariant is violated.
"""

import json
import os
import re
import sys

# Import canonical policy definitions from build_universe.py
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_universe import (  # noqa: E402
    BLOCKED_PEOPLE,
    BLOCKED_SYNOPSIS_RE,
    BLOCKED_TITLES,
    HOLLYWOOD_IN_COFINANCE_ALLOW,
    INDIAN_HINDU_RE,
    INDIC_SCRIPT_RE,
    PARENTS_BLOCKED_SYNOPSIS_RE,
)

PARENTS_ROMANCE_RE = re.compile(
    r"\b(romance|rom-?com|romantic|love story|falls? in love|soulmate|dating|affair|holocaust|auschwitz|nazi)\b",
    re.I,
)


def fail(msg):
    print(f"[FAIL] {msg}", file=sys.stderr)
    return msg


def main():
    errors = []

    with open("data/catalog.json", "r", encoding="utf-8") as f:
        base_data = json.load(f)
    with open("data/catalog-extended.json", "r", encoding="utf-8") as f:
        ext_data = json.load(f)

    base_items = base_data.get("items") or []
    ext_items = ext_data.get("items") or []

    if len(base_items) < 120:
        errors.append(fail(f"Curated catalog too small: {len(base_items)} (< 120)"))
    if len(ext_items) < 2500:
        errors.append(fail(f"Extended catalog too small: {len(ext_items)} (< 2500)"))

    seen_ids = set()
    seen_imdbs = set()
    parents_movies = 0
    parents_tv = 0

    def check_item(item, source, is_compact=False):
        nonlocal parents_movies, parents_tv
        iid = item.get("id")
        title = item.get("ti") if is_compact else item.get("title")
        year = item.get("y") if is_compact else item.get("year")
        poster = item.get("po") if is_compact else item.get("poster")
        synopsis = item.get("s") if is_compact else item.get("synopsis")
        genres = item.get("g") if is_compact else item.get("genres")
        actors = item.get("a") if is_compact else item.get("actors")
        director = item.get("d") if is_compact else item.get("director")
        profiles = item.get("p") if is_compact else item.get("profiles")
        imdb_id = item.get("iid") if is_compact else (item.get("ids") or {}).get("imdb")
        media_type = ("tv" if item.get("t") == 1 else "movie") if is_compact else item.get("type")
        non_english = bool(item.get("ne")) if is_compact else bool(item.get("nonEnglish"))

        if not iid or not title or not year or not poster:
            errors.append(fail(f"{source}: missing required fields on {iid or title}"))
            return
        if iid in seen_ids:
            errors.append(fail(f"{source}: duplicate id '{iid}' ({title})"))
        seen_ids.add(iid)

        if imdb_id:
            if imdb_id in seen_imdbs:
                errors.append(fail(f"{source}: duplicate IMDb '{imdb_id}' ({title})"))
            seen_imdbs.add(imdb_id)

        title_l = title.lower().strip()
        if title_l in BLOCKED_TITLES and source == "extended":
            errors.append(fail(f"{source}: blocked title leaked: {title} ({iid})"))

        if imdb_id != "tt5431890" and (BLOCKED_SYNOPSIS_RE.search(title) or BLOCKED_SYNOPSIS_RE.search(synopsis or "")):
            errors.append(fail(f"{source}: blocked values keyword in {title} ({iid})"))

        if imdb_id not in HOLLYWOOD_IN_COFINANCE_ALLOW:
            text_blob = f"{title} {synopsis or ''}"
            if INDIC_SCRIPT_RE.search(text_blob) or INDIAN_HINDU_RE.search(text_blob):
                errors.append(fail(f"{source}: Indian/Hindu title leaked: {title} ({iid})"))

        for person in list(actors or []) + ([director] if director else []):
            if person and person.lower().strip() in BLOCKED_PEOPLE:
                errors.append(fail(f"{source}: blocked person '{person}' in {title} ({iid})"))

        if profiles and "parents" in profiles:
            g_set = {g.lower() for g in (genres or [])}
            if non_english:
                errors.append(fail(f"{source}: non-English title in With Parents: {title} ({iid})"))
            if "romance" in g_set or "horror" in g_set or "war" in g_set or "crime" in g_set:
                errors.append(fail(f"{source}: disallowed Parents genre {genres} on {title} ({iid})"))
            if PARENTS_BLOCKED_SYNOPSIS_RE.search(synopsis or "") or PARENTS_ROMANCE_RE.search(synopsis or ""):
                errors.append(fail(f"{source}: disallowed Parents synopsis term on {title} ({iid})"))
            if media_type == "tv":
                parents_tv += 1
            else:
                parents_movies += 1

    for it in base_items:
        check_item(it, "curated", is_compact=False)
    for it in ext_items:
        check_item(it, "extended", is_compact=True)

    if parents_movies < 200:
        errors.append(fail(f"Too few With Parents movies: {parents_movies} (< 200)"))
    if parents_tv < 40:
        errors.append(fail(f"Too few With Parents TV shows: {parents_tv} (< 40)"))

    if errors:
        print(f"\nCatalog verification FAILED with {len(errors)} error(s).", file=sys.stderr)
        sys.exit(1)

    print(
        f"CATALOG_OK: {len(base_items)} curated + {len(ext_items)} extended "
        f"= {len(base_items) + len(ext_items)} total | "
        f"Parents: {parents_movies} movies, {parents_tv} TV | "
        f"updatedAt: curated={base_data.get('updatedAt')} extended={ext_data.get('updatedAt')}"
    )


if __name__ == "__main__":
    main()
