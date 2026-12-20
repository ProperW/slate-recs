#!/usr/bin/env python3
"""
Resilient weekly refresher for Slate catalogs:
  1. Live US Apple TV rental & buy pricing + direct links in data/catalog.json
  2. Live IMDb ratings & vote counts across BOTH data/catalog.json and data/catalog-extended.json

Runs automatically via GitHub Actions with zero API keys required.
Uses retries, safe fallbacks, and atomic temp-file writes so an upstream outage
can never corrupt or truncate the catalogs.
"""

import gzip
import io
import json
import os
import tempfile
import time
import urllib.request
from datetime import datetime, timezone


def fetch_with_retry(url, timeout=20, retries=3):
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "SlateRecs/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    raise last_err


def atomic_write_json(path, obj, compact=False):
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp_path = tempfile.mkstemp(prefix=".slate_tmp_", suffix=".json", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            if compact:
                json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
            else:
                json.dump(obj, f, indent=2, ensure_ascii=False)
                f.write("\n")
        # Validate round-trip JSON before replacing live catalog
        with open(tmp_path, "r", encoding="utf-8") as vf:
            json.load(vf)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def refresh_itunes_pricing(base_items):
    by_itunes = {str(it["ids"]["itunes"]): it for it in base_items if it.get("ids", {}).get("itunes")}
    all_ids = list(by_itunes.keys())
    updated = 0
    failed_chunks = 0

    for i in range(0, len(all_ids), 45):
        chunk = all_ids[i:i + 45]
        url = f"https://itunes.apple.com/lookup?id={','.join(chunk)}&country=US"
        try:
            raw = fetch_with_retry(url, timeout=15, retries=3)
            res = json.loads(raw.decode("utf-8", "ignore"))
        except Exception as exc:
            failed_chunks += 1
            print(f"[WARN] iTunes lookup chunk {i // 45 + 1} failed: {exc}")
            continue

        for hit in res.get("results", []):
            tid = str(hit.get("trackId", ""))
            it = by_itunes.get(tid)
            if not it:
                continue
            rent = hit.get("trackHdRentalPrice") or hit.get("trackRentalPrice")
            buy = hit.get("trackHdPrice") or hit.get("trackPrice")
            if rent is not None and rent != it.get("rentPrice"):
                it["rentPrice"] = round(float(rent), 2)
                updated += 1
            if buy is not None and buy != it.get("buyPrice"):
                it["buyPrice"] = round(float(buy), 2)
                updated += 1
            if hit.get("trackViewUrl"):
                it.setdefault("links", {})["apple_tv"] = hit["trackViewUrl"]
        time.sleep(0.15)

    return len(all_ids), updated, failed_chunks


def refresh_imdb_ratings(base_items, ext_items):
    by_imdb_base = {it["ids"]["imdb"]: it for it in base_items if it.get("ids", {}).get("imdb")}
    by_imdb_ext = {it["iid"]: it for it in ext_items if it.get("iid")}
    if not by_imdb_base and not by_imdb_ext:
        return 0, 0

    try:
        raw_gz = fetch_with_retry("https://datasets.imdbws.com/title.ratings.tsv.gz", timeout=45, retries=3)
    except Exception as exc:
        print(f"[WARN] IMDb dataset download failed (keeping existing ratings): {exc}")
        return 0, 0

    base_updated = 0
    ext_updated = 0
    with gzip.GzipFile(fileobj=io.BytesIO(raw_gz)) as gz:
        for line in gz:
            parts = line.decode("utf-8", errors="ignore").strip().split("\t")
            if len(parts) != 3:
                continue
            tid = parts[0]
            if tid in by_imdb_base:
                it = by_imdb_base[tid]
                rating = round(float(parts[1]), 1)
                votes = int(parts[2])
                r_obj = it.setdefault("ratings", {})
                if r_obj.get("imdb") != rating or r_obj.get("imdbVotes") != votes:
                    r_obj["imdb"] = rating
                    r_obj["imdbVotes"] = votes
                    base_updated += 1
            if tid in by_imdb_ext:
                it = by_imdb_ext[tid]
                rating = round(float(parts[1]), 1)
                votes = int(parts[2])
                if it.get("im") != rating or it.get("iv") != votes:
                    it["im"] = rating
                    it["iv"] = votes
                    ext_updated += 1

    return base_updated, ext_updated


def main():
    with open("data/catalog.json", "r", encoding="utf-8") as f:
        base_data = json.load(f)
    base_items = base_data.get("items", [])
    if len(base_items) < 100:
        raise RuntimeError(f"Refusing to run on unexpectedly small base catalog ({len(base_items)} items)")

    ext_data = None
    ext_items = []
    if os.path.exists("data/catalog-extended.json"):
        with open("data/catalog-extended.json", "r", encoding="utf-8") as f:
            ext_data = json.load(f)
        ext_items = ext_data.get("items", [])

    total_itunes, price_updated, failed_chunks = refresh_itunes_pricing(base_items)
    base_imdb_updated, ext_imdb_updated = refresh_imdb_ratings(base_items, ext_items)

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    if price_updated > 0 or base_imdb_updated > 0:
        base_data["updatedAt"] = today
        atomic_write_json("data/catalog.json", base_data, compact=False)

    if ext_data is not None and ext_imdb_updated > 0 and len(ext_items) >= 2500:
        ext_data["updatedAt"] = today
        ext_data["count"] = len(ext_items)
        atomic_write_json("data/catalog-extended.json", ext_data, compact=True)

    print(
        f"Refreshed {total_itunes} iTunes records ({price_updated} price updates, "
        f"{failed_chunks} chunk warnings) and IMDb ratings "
        f"(curated={base_imdb_updated}, extended={ext_imdb_updated})."
    )


if __name__ == "__main__":
    main()
