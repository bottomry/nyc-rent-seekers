"""Build static, source-qualified insights for ?view=protection.

Combines already-ingested 2023 NYCHVS PUF + HUD Picture 2025 county tables with
Phase-2 historical NYCHVS waves (2017, 2021) and NYC Open Data Housing Connect
advertised rental lotteries (vy5i-a666).

All outputs are aggregate, identifier-free, and carry SHA-256 input provenance.
Survey populations and administrative totals are kept strictly separate.
"""

from __future__ import annotations

import csv
import hashlib
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import openpyxl

from rent_seekers.normalize.protection import classify_protection

BORO_MAP = {
    "1": "bronx",
    "2": "brooklyn",
    "3": "manhattan",
    "4": "queens",
    "5": "staten_island",
}
BORO_CODE_MAP = {
    "BX": "bronx",
    "BK": "brooklyn",
    "MN": "manhattan",
    "QN": "queens",
    "SI": "staten_island",
}
GROUPS = (
    "public_housing",
    "rent_controlled",
    "section8_voucher",
    "rent_stabilized",
    "other_regulated",
    "unassisted_market",
)
ERAS: tuple[tuple[str, str, Callable[[int], bool]], ...] = (
    ("all", "All move-in years", lambda _y: True),
    ("pre2000", "Before 2000", lambda y: 1900 < y <= 1999),
    ("2000_2015", "2000–2015", lambda y: 2000 <= y <= 2015),
    ("2016_2020", "2016–2020", lambda y: 2016 <= y <= 2020),
    ("2021_2023", "2021–2023", lambda y: 2021 <= y <= 2023),
)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _weighted_quantile(pairs: list[tuple[float, float]], q: float = 0.5) -> int | None:
    valid = sorted((v, w) for v, w in pairs if w > 0)
    if not valid:
        return None
    total = sum(w for _, w in valid)
    if total <= 0:
        return None
    acc = 0.0
    for v, w in valid:
        acc += w
        if acc >= total * q:
            return round(v)
    return round(valid[-1][0])


def _sdr_ci_median(
    rows: list[dict[str, str]], value_fn: Callable[[dict[str, str]], float]
) -> tuple[int | None, int | None]:
    """Compute 95% CI for weighted median via 80 NYCHVS replicate weights (SDR)."""
    full_pairs = [(value_fn(r), float(r["FW"])) for r in rows if float(r.get("FW") or 0) > 0]
    med = _weighted_quantile(full_pairs, 0.5)
    if med is None or len(full_pairs) < 5:
        return (None, None)
    sq_sum = 0.0
    used = 0
    for k in range(1, 81):
        col = f"FW{k}"
        if col not in rows[0]:
            continue
        rep_pairs = [(value_fn(r), float(r[col])) for r in rows if float(r.get(col) or 0) > 0]
        rmed = _weighted_quantile(rep_pairs, 0.5)
        if rmed is not None:
            sq_sum += (rmed - med) ** 2
            used += 1
    if used < 40:
        return (None, None)
    se = (0.05 * sq_sum) ** 0.5
    moe = 1.96 * se
    return (max(0, round(med - moe)), round(med + moe))


def _build_2023_by_geo(root: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    units_path = root / "data/raw/nychvs/allunits_puf_23.csv"
    occ_path = root / "data/raw/nychvs/occupied_puf_23.csv"

    units: dict[str, dict[str, str]] = {}
    vacancy_counts: dict[str, dict[str, dict[str, float]]] = defaultdict(
        lambda: defaultdict(lambda: {"occ": 0.0, "vac": 0.0})
    )
    csr_to_group = {
        "05": "public_housing",
        "32": "rent_stabilized",
        "90": "rent_controlled",
        "97": "other_regulated",
        "80": "unassisted_market",
    }

    with units_path.open() as f:
        for r in csv.DictReader(f):
            units[r["CONTROL"]] = r
            w = float(r.get("FW") or 0)
            if w <= 0:
                continue
            g = csr_to_group.get(r.get("CSR", "").strip().zfill(2))
            if not g:
                continue
            occ_code = r.get("OCC", "").strip()
            boro = BORO_MAP.get(r.get("BORO", "").strip(), "unknown")
            for geo in ("nyc", boro):
                if occ_code == "1":
                    vacancy_counts[geo][g]["occ"] += w
                elif occ_code == "2":
                    vacancy_counts[geo][g]["vac"] += w

    merged: list[tuple[dict[str, str], str, str, float]] = []
    with occ_path.open() as f:
        for r in csv.DictReader(f):
            u = units.get(r["CONTROL"])
            if not u:
                continue
            m = {**u, **r}
            c = classify_protection(m)
            if not c.eligible:
                continue
            w = float(m.get("FW") or 0)
            if w <= 0:
                continue
            merged.append((m, c.primary_group, BORO_MAP.get(m.get("BORO", ""), "unknown"), w))

    by_geo: dict[str, Any] = {}
    for geo in ("nyc", "manhattan", "brooklyn", "queens", "bronx", "staten_island"):
        gsub = [(m, g, w) for m, g, b, w in merged if geo == "nyc" or b == geo]
        tot_stock = sum(w for _, _, w in gsub)
        sub22 = [(m, g, w) for m, g, w in gsub if int(m.get("HHFIRSTMOVEIN") or 0) == 2022]
        tot_22 = sum(w for _, _, w in sub22)

        groups_out: dict[str, Any] = {}
        for g in GROUPS:
            items = [(m, w) for m, grp, w in gsub if grp == g]
            sw = sum(w for _, w in items)
            items22 = [(m, w) for m, grp, w in sub22 if grp == g]
            w22 = sum(w for _, w in items22)

            eras_out: dict[str, Any] = {}
            for eid, _, efn in ERAS:
                era_rows = [
                    m
                    for m, _ in items
                    if float(m.get("GRENT") or 0) > 0
                    and (eid == "all" or efn(int(m.get("HHFIRSTMOVEIN") or 0)))
                ]
                pts = [(float(m["GRENT"]), float(m["FW"])) for m in era_rows]
                val = _weighted_quantile(pts, 0.5)
                lo, hi = (
                    _sdr_ci_median(era_rows, lambda row: float(row["GRENT"]))
                    if era_rows
                    else (None, None)
                )
                eras_out[eid] = {
                    "val": val,
                    "lo": lo,
                    "hi": hi,
                    "n": len(era_rows),
                    "hh": round(sum(w for _, w in pts)),
                }

            tens = [
                (2023 - int(m["HHFIRSTMOVEIN"]), w)
                for m, w in items
                if int(m.get("HHFIRSTMOVEIN") or 0) > 1900
            ]
            tw = sum(w for _, w in tens)
            med_ten = _weighted_quantile(tens, 0.5)
            pct_10p = round(sum(w for t, w in tens if t >= 10) / max(1.0, tw) * 100.0, 1)
            pct_20p = round(sum(w for t, w in tens if t >= 20) / max(1.0, tw) * 100.0, 1)

            incs = [
                (float(m["HHINC_REC1"]), w)
                for m, w in items
                if float(m.get("HHINC_REC1") or -1) >= 0
            ]
            iw = sum(w for _, w in incs)
            income_out = {
                "p25": _weighted_quantile(incs, 0.25),
                "p50": _weighted_quantile(incs, 0.50),
                "p75": _weighted_quantile(incs, 0.75),
                "lt50": round(sum(w for v, w in incs if v < 50000) / max(1.0, iw) * 100.0, 1),
                "ge100": round(sum(w for v, w in incs if v >= 100000) / max(1.0, iw) * 100.0, 1),
                "ge150": round(sum(w for v, w in incs if v >= 150000) / max(1.0, iw) * 100.0, 1),
                "ge200": round(sum(w for v, w in incs if v >= 200000) / max(1.0, iw) * 100.0, 1),
            }

            probs = [
                (int(m["HPROBCOUNT"]), w) for m, w in items if int(m.get("HPROBCOUNT") or -1) >= 0
            ]
            pw = sum(w for _, w in probs)
            maint_out = {
                "pct_3plus": round(sum(w for p, w in probs if p >= 3) / max(1.0, pw) * 100.0, 1)
                if probs
                else None,
                "noheat": round(
                    sum(w for m, w in items if m.get("NOHEAT") == "1") / max(1.0, sw) * 100.0, 1
                ),
                "leaks": round(
                    sum(w for m, w in items if m.get("LEAKS") == "1") / max(1.0, sw) * 100.0, 1
                ),
                "rodents": round(
                    sum(w for m, w in items if m.get("RODENTS_UNIT") == "1") / max(1.0, sw) * 100.0,
                    1,
                ),
                "mold": round(
                    sum(w for m, w in items if m.get("MOLD") == "1") / max(1.0, sw) * 100.0, 1
                ),
            }

            sp_valid = [
                (int(m["BEDROOMS"]), int(m["HHSIZE"]), m.get("CROWD_BDRM", ""), w)
                for m, w in items
                if int(m.get("BEDROOMS") or -1) >= 0 and int(m.get("HHSIZE") or 0) > 0
            ]
            spw = sum(w for _, _, _, w in sp_valid)
            spare_pct = round(
                sum(w for b, p, _c, w in sp_valid if b > p) / max(1.0, spw) * 100.0, 1
            )
            one_in_2p = round(
                sum(w for b, p, _c, w in sp_valid if p == 1 and b >= 2) / max(1.0, spw) * 100.0, 1
            )
            crowd_pct = round(
                sum(w for _b, _p, c, w in sp_valid if c in ("1", "2")) / max(1.0, spw) * 100.0, 1
            )
            match_pct = round(max(0.0, 100.0 - spare_pct - crowd_pct), 1)

            vc = vacancy_counts[geo].get(g)
            vac_pct = (
                round(vc["vac"] / (vc["occ"] + vc["vac"]) * 100.0, 2)
                if vc and (vc["occ"] + vc["vac"]) > 0
                else None
            )

            groups_out[g] = {
                "n": len(items),
                "stock_hh": round(sw),
                "stock_pct": round(sw / max(1.0, tot_stock) * 100.0, 1),
                "leases22_hh": round(w22),
                "leases22_pct": round(w22 / max(1.0, tot_22) * 100.0, 1),
                "annual_turnover_pct": round(w22 / max(1.0, sw) * 100.0, 1),
                "vacancy_pct": vac_pct,
                "med_tenure": med_ten,
                "pct_10p": pct_10p,
                "pct_20p": pct_20p,
                "eras": eras_out,
                "income": income_out,
                "maintenance": maint_out,
                "space": {
                    "spare_pct": spare_pct,
                    "one_in_2p": one_in_2p,
                    "crowd_pct": crowd_pct,
                    "match_pct": match_pct,
                },
            }

        by_geo[geo] = {
            "tot_stock": round(tot_stock),
            "tot_leases_2022": round(tot_22),
            "groups": groups_out,
        }

    artifacts = {
        "nychvs_2023_occupied": {
            "vintage": "2023",
            "url": "https://home4.nyc.gov/assets/hpd/data/occupied_puf_23.csv",
            "sha256": _sha256(occ_path),
        },
        "nychvs_2023_allunits": {
            "vintage": "2023",
            "url": "https://home4.nyc.gov/assets/hpd/data/allunits_puf_23.csv",
            "sha256": _sha256(units_path),
        },
    }
    return by_geo, artifacts


def _build_hud_admin(root: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    hud_path = root / "data/reference/assistance/hud-county.xlsx"
    wb = openpyxl.load_workbook(hud_path, read_only=True)
    ws = wb.active
    rows = ws.iter_rows(values_only=True)
    hdr = list(next(rows))
    idx = {h: i for i, h in enumerate(hdr)}
    nyc_fips = {
        "36005": "bronx",
        "36047": "brooklyn",
        "36061": "manhattan",
        "36081": "queens",
        "36085": "staten_island",
    }

    def _clean(v: Any) -> int | None:
        if v is None:
            return None
        try:
            iv = int(round(float(v)))
            return None if iv < 0 else iv
        except (TypeError, ValueError):
            return None

    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        code = str(r[idx["code"]]).strip()
        if code not in nyc_fips:
            continue
        prog = str(r[idx["program_label"]]).strip()
        subp = str(r[idx["sub_program"]]).strip()
        g = nyc_fips[code]
        if prog in ("Public Housing", "Housing Choice Vouchers") and subp == "N/A":
            out.setdefault(g, {})[prog] = {
                "units": _clean(r[idx["number_reported"]]),
                "tenant_pay": _clean(r[idx["rent_per_month"]]),
                "hud_pay": _clean(r[idx["spending_per_month"]]),
                "wait_mo": _clean(r[idx["months_waiting"]]),
                "stay_mo": _clean(r[idx["months_from_movein"]]),
                "hh_income": _clean(r[idx["hh_income"]]),
            }
        elif prog.startswith("Project") and prog.endswith("Section 8") and subp == "N/A":
            out.setdefault(g, {})["Project-Based Section 8"] = {
                "units": _clean(r[idx["number_reported"]]),
                "tenant_pay": _clean(r[idx["rent_per_month"]]),
                "hud_pay": _clean(r[idx["spending_per_month"]]),
                "wait_mo": _clean(r[idx["months_waiting"]]),
                "stay_mo": _clean(r[idx["months_from_movein"]]),
                "hh_income": _clean(r[idx["hh_income"]]),
            }
        elif prog == "Housing Choice Vouchers" and subp == "TBV, All":
            out.setdefault(g, {})["Tenant-Based Section 8"] = {
                "units": _clean(r[idx["number_reported"]]),
                "tenant_pay": _clean(r[idx["rent_per_month"]]),
                "hud_pay": _clean(r[idx["spending_per_month"]]),
                "wait_mo": _clean(r[idx["months_waiting"]]),
                "stay_mo": _clean(r[idx["months_from_movein"]]),
                "hh_income": _clean(r[idx["hh_income"]]),
            }
    wb.close()

    # Weighted citywide averages across the 5 counties
    nyc_agg: dict[str, Any] = {}
    for prog in (
        "Public Housing",
        "Housing Choice Vouchers",
        "Tenant-Based Section 8",
        "Project-Based Section 8",
    ):
        entries = [out[b][prog] for b in out if prog in out[b] and out[b][prog]["units"]]
        tot_u = sum(e["units"] for e in entries)
        if tot_u <= 0:
            continue

        def _wavg(key: str) -> int | None:
            valid = [(e[key], e["units"]) for e in entries if e[key] is not None]
            if not valid:
                return None
            return round(sum(v * w for v, w in valid) / sum(w for _, w in valid))

        nyc_agg[prog] = {
            "units": tot_u,
            "tenant_pay": _wavg("tenant_pay"),
            "hud_pay": _wavg("hud_pay"),
            "wait_mo": _wavg("wait_mo"),
            "stay_mo": _wavg("stay_mo"),
            "hh_income": _wavg("hh_income"),
        }
    out["nyc"] = nyc_agg

    artifact = {
        "hud_picture_2025": {
            "vintage": "2025",
            "url": "https://www.huduser.gov/portal/datasets/assthsg.html",
            "sha256": _sha256(hud_path),
        }
    }
    return out, artifact


def _build_historical_waves(
    root: Path, by_geo_2023: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compare 2017 (pre-HSTPA), 2021 (COVID), and 2023 (post-rebound) NYCHVS waves."""
    artifacts: dict[str, Any] = {}
    waves: dict[str, dict[str, Any]] = {
        geo: {"2017": {}, "2021": {}, "2023": {}}
        for geo in ("nyc", "manhattan", "brooklyn", "queens", "bronx", "staten_island")
    }

    # --- 2017 NYCHVS PUF (fixed-width uf_17_occ_web_b.txt, sas_import_program_17.txt) ---
    p17 = root / "data/raw/nychvs_2017/uf_17_occ_web_b.txt"
    if p17.exists():
        artifacts["nychvs_2017_occupied"] = {
            "vintage": "2017",
            "url": "https://www2.census.gov/programs-surveys/nychvs/datasets/2017/microdata/uf_17_occ_web_b.txt",
            "sha256": _sha256(p17),
        }
        csr17_map = {
            "05": "public_housing",
            "30": "rent_stabilized",
            "31": "rent_stabilized",
            "90": "rent_controlled",
            "80": "unregulated_market",
            "86": "unregulated_market",
        }
        acc17: dict[str, dict[str, dict[str, Any]]] = defaultdict(
            lambda: defaultdict(
                lambda: {"all": [], "recent": [], "incumbent": [], "tot_w": 0.0, "rec_w": 0.0}
            )
        )
        with p17.open(errors="ignore") as f:
            for line in f:
                if len(line) < 546:
                    continue
                if line[79:80].strip() != "9":  # sc115 == 9 is renter
                    continue
                grp = csr17_map.get(line[411:413].strip())
                if not grp:
                    continue
                boro = BORO_MAP.get(line[1:2].strip())
                if not boro:
                    continue
                w_str = line[537:546].strip()
                if not w_str.isdigit():
                    continue
                w = int(w_str) / 100000.0
                if w <= 0:
                    continue
                gr_s = line[444:449].strip()
                gr = int(gr_s) if gr_s.isdigit() else -1
                yr_s = line[65:69].strip()
                yr = int(yr_s) if yr_s.isdigit() else -1
                for geo in ("nyc", boro):
                    slot = acc17[geo][grp]
                    slot["tot_w"] += w
                    if yr in (2015, 2016):
                        slot["rec_w"] += w
                    if 0 < gr < 99990:
                        slot["all"].append((float(gr), w))
                        if yr in (2015, 2016):
                            slot["recent"].append((float(gr), w))
                        elif 1900 < yr <= 2014:
                            slot["incumbent"].append((float(gr), w))

        for geo in waves:
            for grp in (
                "public_housing",
                "rent_stabilized",
                "rent_controlled",
                "unregulated_market",
            ):
                slot = acc17[geo][grp]
                waves[geo]["2017"][grp] = {
                    "median": _weighted_quantile(slot["all"]),
                    "recent": _weighted_quantile(slot["recent"]),
                    "incumbent": _weighted_quantile(slot["incumbent"]),
                    "recent_2yr_pct": round(slot["rec_w"] / max(1.0, slot["tot_w"]) * 100.0, 1),
                    "n": len(slot["all"]),
                }

    # --- 2021 NYCHVS (CSV) ---
    u21_path = root / "data/raw/nychvs_2021/allunits_puf_21.csv"
    o21_path = root / "data/raw/nychvs_2021/occupied_puf_21.csv"
    if u21_path.exists() and o21_path.exists():
        artifacts["nychvs_2021_occupied"] = {
            "vintage": "2021",
            "url": "https://www2.census.gov/programs-surveys/nychvs/datasets/2021/microdata/occupied_puf_21.csv",
            "sha256": _sha256(o21_path),
        }
        artifacts["nychvs_2021_allunits"] = {
            "vintage": "2021",
            "url": "https://www2.census.gov/programs-surveys/nychvs/datasets/2021/microdata/allunits_puf_21.csv",
            "sha256": _sha256(u21_path),
        }
        with u21_path.open() as f:
            u21 = {r["CONTROL"]: r for r in csv.DictReader(f)}
        csr21_map = {
            "05": "public_housing",
            "32": "rent_stabilized",
            "90": "rent_controlled",
            "80": "unregulated_market",
        }
        acc21: dict[str, dict[str, dict[str, Any]]] = defaultdict(
            lambda: defaultdict(
                lambda: {"all": [], "recent": [], "incumbent": [], "tot_w": 0.0, "rec_w": 0.0}
            )
        )
        with o21_path.open() as f:
            for r in csv.DictReader(f):
                u = u21.get(r["CONTROL"])
                if not u or u.get("OCC") != "1" or r.get("TENURE") != "1":
                    continue
                grp = csr21_map.get(u.get("CSR", "").strip().zfill(2))
                if not grp:
                    continue
                boro = BORO_MAP.get(u.get("BORO", "").strip())
                if not boro:
                    continue
                w = float(r.get("FW") or 0)
                if w <= 0:
                    continue
                gr = float(r.get("GRENT") or -1)
                yr = int(r.get("HHFIRSTMOVEIN") or -1)
                for geo in ("nyc", boro):
                    slot = acc21[geo][grp]
                    slot["tot_w"] += w
                    if yr in (2019, 2020):
                        slot["rec_w"] += w
                    if gr > 0:
                        slot["all"].append((gr, w))
                        if yr in (2019, 2020):
                            slot["recent"].append((gr, w))
                        elif 1900 < yr <= 2018:
                            slot["incumbent"].append((gr, w))

        for geo in waves:
            for grp in (
                "public_housing",
                "rent_stabilized",
                "rent_controlled",
                "unregulated_market",
            ):
                slot = acc21[geo][grp]
                waves[geo]["2021"][grp] = {
                    "median": _weighted_quantile(slot["all"]),
                    "recent": _weighted_quantile(slot["recent"]),
                    "incumbent": _weighted_quantile(slot["incumbent"]),
                    "recent_2yr_pct": round(slot["rec_w"] / max(1.0, slot["tot_w"]) * 100.0, 1),
                    "n": len(slot["all"]),
                }

    # --- 2023 NYCHVS (same CSR definition for apples-to-apples historical trend) ---
    u23_path = root / "data/raw/nychvs/allunits_puf_23.csv"
    o23_path = root / "data/raw/nychvs/occupied_puf_23.csv"
    with u23_path.open() as f:
        u23 = {r["CONTROL"]: r for r in csv.DictReader(f)}
    csr23_map = {
        "05": "public_housing",
        "32": "rent_stabilized",
        "90": "rent_controlled",
        "80": "unregulated_market",
    }
    acc23: dict[str, dict[str, dict[str, Any]]] = defaultdict(
        lambda: defaultdict(
            lambda: {"all": [], "recent": [], "incumbent": [], "tot_w": 0.0, "rec_w": 0.0}
        )
    )
    with o23_path.open() as f:
        for r in csv.DictReader(f):
            u = u23.get(r["CONTROL"])
            if not u or u.get("OCC") != "1" or r.get("TENURE") != "1":
                continue
            grp = csr23_map.get(u.get("CSR", "").strip().zfill(2))
            if not grp:
                continue
            boro = BORO_MAP.get(u.get("BORO", "").strip())
            if not boro:
                continue
            w = float(r.get("FW") or 0)
            if w <= 0:
                continue
            gr = float(r.get("GRENT") or -1)
            yr = int(r.get("HHFIRSTMOVEIN") or -1)
            for geo in ("nyc", boro):
                slot = acc23[geo][grp]
                slot["tot_w"] += w
                if yr in (2021, 2022):
                    slot["rec_w"] += w
                if gr > 0:
                    slot["all"].append((gr, w))
                    if yr in (2021, 2022):
                        slot["recent"].append((gr, w))
                    elif 1900 < yr <= 2020:
                        slot["incumbent"].append((gr, w))

    for geo in waves:
        for grp in ("public_housing", "rent_stabilized", "rent_controlled", "unregulated_market"):
            slot = acc23[geo][grp]
            waves[geo]["2023"][grp] = {
                "median": _weighted_quantile(slot["all"]),
                "recent": _weighted_quantile(slot["recent"]),
                "incumbent": _weighted_quantile(slot["incumbent"]),
                "recent_2yr_pct": round(slot["rec_w"] / max(1.0, slot["tot_w"]) * 100.0, 1),
                "n": len(slot["all"]),
            }

    return waves, artifacts


def _build_housing_connect(
    root: Path, by_geo_2023: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    hc_path = root / "data/raw/housing_connect/vy5i-a666.json"
    if not hc_path.exists():
        return {}, {}
    rows = json.loads(hc_path.read_text())
    rentals = [r for r in rows if r.get("development_type") == "Rental"]

    by_geo: dict[str, dict[str, Any]] = {
        geo: {
            "lotteries": 0,
            "units": 0,
            "units_2023_2025": 0,
            "cb_pref_lotteries": 0,
            "nycha_pref_lotteries": 0,
        }
        for geo in ("nyc", "manhattan", "brooklyn", "queens", "bronx", "staten_island")
    }
    by_year: dict[str, dict[str, int]] = defaultdict(lambda: {"lotteries": 0, "units": 0})

    for r in rentals:
        units = int(float(r.get("unit_count") or 0))
        boro = BORO_CODE_MAP.get(r.get("borough", ""))
        yr = (r.get("lottery_start_date") or "")[:4]
        if yr.isdigit():
            by_year[yr]["lotteries"] += 1
            by_year[yr]["units"] += units
        cb_pref = float(r.get("lottery_community_board_percent") or 0) > 0
        nycha_pref = float(r.get("lottery_nycha_percent") or 0) > 0
        targets = ("nyc", boro) if boro else ("nyc",)
        for geo in targets:
            slot = by_geo[geo]
            slot["lotteries"] += 1
            slot["units"] += units
            if yr in ("2023", "2024", "2025"):
                slot["units_2023_2025"] += units
            if cb_pref:
                slot["cb_pref_lotteries"] += 1
            if nycha_pref:
                slot["nycha_pref_lotteries"] += 1

    for geo, slot in by_geo.items():
        avg_annual = round(slot["units_2023_2025"] / 3.0)
        slot["avg_annual_units_2023_2025"] = avg_annual
        leases22 = by_geo_2023.get(geo, {}).get("tot_leases_2022") or 0
        slot["pct_of_2022_leases"] = (
            round(avg_annual / leases22 * 100.0, 1) if leases22 > 0 else None
        )
        slot["cb_pref_share_pct"] = round(
            slot["cb_pref_lotteries"] / max(1, slot["lotteries"]) * 100.0, 1
        )

    out = {
        "dataset_id": "vy5i-a666",
        "title": "NYC HPD Advertised Lotteries on Housing Connect (Rental)",
        "total_rental_lotteries": by_geo["nyc"]["lotteries"],
        "total_rental_units": by_geo["nyc"]["units"],
        "by_geography": by_geo,
        "by_year": {y: by_year[y] for y in sorted(by_year.keys()) if y >= "2020"},
        "scope_note": (
            "Counts advertised rental lottery units on Housing Connect. "
            "Advertised units are not unique households or applications; "
            "community-board and municipal preferences reserve shares within listed lotteries."
        ),
    }
    artifact = {
        "housing_connect_lotteries": {
            "vintage": "2020–2026",
            "url": "https://data.cityofnewyork.us/Housing-Development/Advertised-Lotteries-on-Housing-Connect-by-Lottery/vy5i-a666",
            "sha256": _sha256(hc_path),
        }
    }
    return out, artifact


def build_protection_insights(root: Path) -> dict[str, Any]:
    by_geo_2023, a23 = _build_2023_by_geo(root)
    hud_admin, ahud = _build_hud_admin(root)
    waves, awaves = _build_historical_waves(root, by_geo_2023)
    hc, ahc = _build_housing_connect(root, by_geo_2023)

    return {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_artifacts": {**a23, **ahud, **awaves, **ahc},
        "by_geography": by_geo_2023,
        "hud_administrative": hud_admin,
        "historical_waves": waves,
        "housing_connect": hc,
    }


def write_protection_insights(root: Path) -> Path:
    payload = build_protection_insights(root)
    out = root / "web/public/data/protection/insights.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    return out


if __name__ == "__main__":
    import sys

    repo_root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()
    target = write_protection_insights(repo_root)
    print(f"Wrote {target} ({target.stat().st_size:,} bytes)")
