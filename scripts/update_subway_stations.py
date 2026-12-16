"""Refresh station options and transfer complexes from public MTA datasets."""

import argparse
import csv
import io
import json
import re
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIONS_URL = "https://data.ny.gov/resource/39hk-dx4f.json?$limit=5000"
COMPLEXES_URL = "https://data.ny.gov/resource/4ta5-wz5s.json?$limit=5000"
GTFS_URL = "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip"
ROUTE_NAMES = {"GS": "S", "FS": "S", "H": "S", "SI": "SIR"}
BOROUGHS = {"M": "Manhattan", "Bk": "Brooklyn", "Q": "Queens", "Bx": "The Bronx", "SI": "Staten Island"}
LEGACY_NAMES = {
    "222": ["149 St-Grand Concourse"],
    "415": ["149 St-Grand Concourse"],
    "227": ["Central Park North (110 St)"],
    "634": ["23 St"],
    "G11": ["WoodhAveen Blvd"],
    "J15": ["WoodhAveen Blvd"],
}


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read()


def normalize(name):
    name = name.lower().replace("aveenue", "avenue").replace("avve", "av")
    name = re.sub(r"\b(?:avenues|aves|avs)\b", "av", name)
    name = re.sub(r"\b(?:avenue|ave)\b", "av", name)
    name = re.sub(r"\bstreet\b", "st", name)
    return re.sub(r"[^a-z0-9]", "", name)


def csv_rows(archive, name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name), encoding="utf-8-sig", newline=""))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy-stops", type=Path, help="Previous route-to-station data to preserve for historical rides")
    args = parser.parse_args()
    official = json.loads(fetch(STATIONS_URL))
    complexes = json.loads(fetch(COMPLEXES_URL))
    old_stops = json.loads((args.legacy_stops or ROOT / "data/stops.json").read_text())
    old_catalog_path = ROOT / "data/transfer_stations.json"
    old_catalog = json.loads(old_catalog_path.read_text())
    old_aliases = {
        station["id"]: station.get("aliases", [])
        for station in old_catalog.get("stations", [])
    }
    old_lines = {
        station["id"]: station.get("historical_lines", [])
        for station in old_catalog.get("stations", [])
    }

    with zipfile.ZipFile(io.BytesIO(fetch(GTFS_URL))) as archive:
        trips = {row["trip_id"]: ROUTE_NAMES.get(row["route_id"], row["route_id"])
                 for row in csv_rows(archive, "trips.txt")}
        parent = {row["stop_id"]: row["parent_station"] or row["stop_id"]
                  for row in csv_rows(archive, "stops.txt")}
        routes_by_stop = defaultdict(set)
        for row in csv_rows(archive, "stop_times.txt"):
            routes_by_stop[parent[row["stop_id"]]].add(trips[row["trip_id"]])
        feed = next(csv_rows(archive, "feed_info.txt"))

    stations = []
    for row in official:
        stop_id = row["gtfs_stop_id"]
        if stop_id not in routes_by_stop:
            raise ValueError(f"No scheduled routes for station {stop_id}")
        if row["borough"] not in BOROUGHS:
            raise ValueError(f"Unknown borough for station {stop_id}: {row['borough']}")
        name = row["stop_name"]
        display = re.sub(r"\bAvs\b", "Aves", re.sub(r"\bAv\b", "Ave", name))
        stations.append({
            "id": stop_id,
            "name": name,
            "display": display,
            "borough": BOROUGHS[row["borough"]],
            "complex_id": row["complex_id"],
            "lines": sorted(routes_by_stop[stop_id]),
            "aliases": sorted(set(LEGACY_NAMES.get(stop_id, []) + old_aliases.get(stop_id, []))),
            "historical_lines": old_lines.get(stop_id, []),
            "division_line": row["line"],
        })

    # Keep historical names and services only when they identify one complex.
    if args.legacy_stops or not old_aliases:
        for line, names in old_stops.items():
            for name in names:
                matches = [station for station in stations if normalize(name) == normalize(station["name"])]
                current = [station for station in matches if line in station["lines"]]
                if current:
                    matches = current
                if matches and len({station["complex_id"] for station in matches}) == 1:
                    for station in matches:
                        station["aliases"] = sorted(set(station["aliases"] + [name]))
                        if line not in station["lines"]:
                            station["historical_lines"] = sorted(set(station["historical_lines"] + [line]))

    by_line_name = defaultdict(list)
    for station in stations:
        for line in station["lines"]:
            by_line_name[(line, normalize(station["display"]))].append(station)
    ambiguous_ids = {
        station["id"]
        for group in by_line_name.values()
        if len({station["complex_id"] for station in group}) > 1
        for station in group
    }
    for station in stations:
        if station["id"] in ambiguous_ids:
            station["display"] = f"{station['display']} ({station['borough']}, {station['division_line']})"

    stops_by_line = defaultdict(set)
    for station in stations:
        for line in station["lines"]:
            stops_by_line[line].add(station["display"])
        del station["division_line"]

    catalog = {
        "source": {
            "stations": STATIONS_URL,
            "complexes": COMPLEXES_URL,
            "schedule": GTFS_URL,
            "schedule_version": feed["feed_version"],
        },
        "complexes": {row["complex_id"]: row["complex_name"] for row in complexes},
        "stations": sorted(stations, key=lambda station: station["id"]),
    }
    (ROOT / "data/transfer_stations.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
    (ROOT / "data/stops.json").write_text(json.dumps(
        {line: sorted(stops, key=str.casefold) for line, stops in sorted(stops_by_line.items())},
        indent=2, ensure_ascii=False
    ) + "\n")


if __name__ == "__main__":
    main()
