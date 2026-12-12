#!/usr/bin/env python3
"""
Lightweight weekly refresher for live US Apple TV rental & buy pricing in data/catalog.json.
Runs via GitHub Actions with zero API keys required.
"""

import gzip
import io
import json
import urllib.request
from datetime import datetime, timezone


def refresh_imdb_ratings(items):
    by_imdb = {it["ids"]["imdb"]: it for it in items if it.get("ids", {}).get("imdb")}
    if not by_imdb:
        return 0
    req = urllib.request.Request(
        "https://datasets.imdbws.com/title.ratings.tsv.gz",
        headers={"User-Agent": "SlateRecs/1.0"},
    )
    updated = 0
    with urllib.request.urlopen(req, timeout=30) as r:
        raw_gz = r.read()
    with gzip.GzipFile(fileobj=io.BytesIO(raw_gz)) as gz:
        for line in gz:
            parts = line.decode("utf-8", errors="ignore").strip().split("\t")
            if len(parts) == 3 and parts[0] in by_imdb:
                it = by_imdb[parts[0]]
                rating = float(parts[1])
                votes = int(parts[2])
                r_obj = it.setdefault("ratings", {})
                if r_obj.get("imdb") != rating or r_obj.get("imdbVotes") != votes:
                    r_obj["imdb"] = rating
                    r_obj["imdbVotes"] = votes
                    updated += 1
    return updated


def main():
    with open("data/catalog.json", "r", encoding="utf-8") as f:
        data = json.load(f)

    items = data.get("items", [])
    by_itunes = {str(it["ids"]["itunes"]): it for it in items if it.get("ids", {}).get("itunes")}
    all_ids = list(by_itunes.keys())
    updated = 0

    for i in range(0, len(all_ids), 45):
        chunk = all_ids[i:i + 45]
        url = f"https://itunes.apple.com/lookup?id={','.join(chunk)}&country=US"
        req = urllib.request.Request(url, headers={"User-Agent": "SlateRecs/1.0"})
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read().decode("utf-8", "ignore"))
        for hit in res.get("results", []):
            tid = str(hit.get("trackId", ""))
            it = by_itunes.get(tid)
            if not it:
                continue
            rent = hit.get("trackHdRentalPrice") or hit.get("trackRentalPrice")
            buy = hit.get("trackHdPrice") or hit.get("trackPrice")
            if rent is not None and rent != it.get("rentPrice"):
                it["rentPrice"] = rent
                updated += 1
            if buy is not None and buy != it.get("buyPrice"):
                it["buyPrice"] = buy
                updated += 1
            if hit.get("trackViewUrl"):
                it.setdefault("links", {})["apple_tv"] = hit["trackViewUrl"]

    imdb_updated = refresh_imdb_ratings(items)
    data["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with open("data/catalog.json", "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"Refreshed {len(all_ids)} iTunes records ({updated} price updates) and {imdb_updated} IMDb ratings.")


if __name__ == "__main__":
    main()
