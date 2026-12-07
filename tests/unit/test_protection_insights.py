"""Verify protection_insights static artifact structure, provenance, and key invariants."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INSIGHTS_PATH = ROOT / "web/public/data/protection/insights.json"


def test_protection_insights_schema_and_provenance() -> None:
    assert INSIGHTS_PATH.exists(), (
        "Run: uv run python -m rent_seekers.normalize.protection_insights ."
    )
    data = json.loads(INSIGHTS_PATH.read_text())
    assert data["schema_version"] == 1
    artifacts = data["source_artifacts"]
    for key in (
        "nychvs_2023_occupied",
        "nychvs_2023_allunits",
        "hud_picture_2025",
        "nychvs_2021_occupied",
        "nychvs_2017_occupied",
        "housing_connect_lotteries",
    ):
        assert key in artifacts
        assert len(artifacts[key]["sha256"]) == 64

    mn = data["by_geography"]["manhattan"]["groups"]
    # Arrival-year monotonicity for Manhattan rent-stabilized (pre-2000 < 2021-2023)
    assert (
        mn["rent_stabilized"]["eras"]["pre2000"]["val"]
        < mn["rent_stabilized"]["eras"]["2021_2023"]["val"]
    )
    # Stock vs Door: market share of 2022 Manhattan leases exceeds market share of stock
    assert mn["unassisted_market"]["leases22_pct"] > mn["unassisted_market"]["stock_pct"]
    # Means-tested vs tenure-based income ordering in Manhattan
    assert (
        mn["public_housing"]["income"]["p50"]
        < mn["rent_stabilized"]["income"]["p50"]
        < mn["unassisted_market"]["income"]["p50"]
    )
    # Condition tradeoff: NYCHA 3+ problems > market 3+ problems
    assert (
        mn["public_housing"]["maintenance"]["pct_3plus"]
        > mn["unassisted_market"]["maintenance"]["pct_3plus"]
    )

    # HUD out-of-pocket split exists for Manhattan HCV
    hcv = data["hud_administrative"]["manhattan"]["Housing Choice Vouchers"]
    assert hcv["tenant_pay"] > 0 and hcv["hud_pay"] > hcv["tenant_pay"]
    assert hcv["wait_mo"] is not None and hcv["wait_mo"] > 0

    # Historical waves cover 2017, 2021, 2023
    waves = data["historical_waves"]["manhattan"]
    assert set(waves.keys()) == {"2017", "2021", "2023"}
    assert (
        waves["2023"]["unregulated_market"]["recent"]
        > waves["2021"]["unregulated_market"]["recent"]
    )

    # Housing Connect rental lotteries populated
    hc = data["housing_connect"]
    assert hc["total_rental_lotteries"] > 1000
    assert hc["by_geography"]["nyc"]["avg_annual_units_2023_2025"] > 5000
