type GeoId = "nyc" | "manhattan" | "brooklyn" | "bronx" | "queens" | "staten_island";
type GroupId = "public_housing" | "unassisted_market" | "market_recent_21_22";
type WaffleMode = "lease22" | "stock";

interface CiMetric {
  val: number | null;
  lo: number | null;
  hi: number | null;
  n: number;
}

interface IncomeBand {
  val: number | null;
  n: number;
}

interface GroupData {
  n_hh: number;
  w_hh: number;
  stock_share_pct: number;
  med_rent: CiMetric;
  med_tenure: CiMetric;
  pct_1p_2br: CiMetric;
  pct_roommate: CiMetric;
  by_income?: Record<string, IncomeBand>;
}

interface GeoRecord {
  name: string;
  groups: Record<GroupId, GroupData>;
}

interface RdbRecord {
  families: number;
  avg_years_in_ph: number;
}

interface LandRecord {
  devs: number;
  acres: number;
  central_parks: number;
  avg_bldg_cov: number;
  units: number;
  agg_annual_wedge_usd: number;
}

interface StockLeaseEntry {
  stock_pct: number;
  lease22_pct: number;
  w_hh?: number;
  w_l22?: number;
}

interface StockLeaseGeo {
  unassisted_market: StockLeaseEntry;
  rent_stabilized: StockLeaseEntry;
  public_housing: StockLeaseEntry;
  section8_voucher: StockLeaseEntry;
  rent_controlled: StockLeaseEntry;
  other: StockLeaseEntry;
}

interface NychaPin {
  tds: string;
  name: string;
  boro: GeoId;
  x: number;
  y: number;
  units: number | null;
  acres: number | null;
  bldg_cov: number | null;
  nycha_rent: number;
  mkt_rent: number;
}

interface AuditData {
  by_geo: Record<GeoId, GeoRecord>;
  nycha_rdb: Record<GeoId, RdbRecord>;
  public_land: Record<GeoId, LandRecord>;
  stock_l22: Record<GeoId, StockLeaseGeo>;
  map: {
    borough_paths: Record<Exclude<GeoId, "nyc">, string>;
    nycha_pins: NychaPin[];
  };
  provenance: {
    nychvs_allunits: { rows: number };
    nychvs_occupied: { rows: number };
    nychvs_person: { rows: number; sha256: string };
    nycha_pins_count: number;
    nycha_rdb: { dataset_id: string };
  };
}

interface Landmark {
  tds: string;
  short: string;
  neighborhood: string;
}

const LANDMARKS: Landmark[] = [
  { tds: "136", short: "Fulton (Chelsea)", neighborhood: "Chelsea" },
  { tds: "060", short: "Baruch (Lower East Side)", neighborhood: "the Lower East Side" },
  { tds: "029", short: "Farragut (DUMBO)", neighborhood: "DUMBO" },
  { tds: "005", short: "Queensbridge S. (LIC)", neighborhood: "Long Island City" },
  { tds: "071", short: "Soundview (Bronx)", neighborhood: "Soundview" },
];

const BORO_ORDER: Array<Exclude<GeoId, "nyc">> = [
  "staten_island",
  "queens",
  "brooklyn",
  "bronx",
  "manhattan",
];

const BORO_LABEL_POS: Record<Exclude<GeoId, "nyc">, [number, number, string]> = {
  manhattan: [204, 152, "MANHATTAN"],
  bronx: [268, 72, "BRONX"],
  brooklyn: [232, 272, "BROOKLYN"],
  queens: [324, 198, "QUEENS"],
  staten_island: [108, 338, "STATEN IS."],
};

function fmtUsd(v: number | null | undefined): string {
  return v == null ? "—" : "$" + Math.round(v).toLocaleString("en-US");
}

function fmtRound100(v: number | null | undefined): string {
  return v == null ? "—" : "$" + (Math.round(v / 100) * 100).toLocaleString("en-US");
}

function fmtInt(v: number | null | undefined): string {
  return v == null ? "—" : Math.round(v).toLocaleString("en-US");
}

function fmtBillions(v: number): string {
  return v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : "$" + Math.round(v / 1e6) + "M";
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing required element #${id}`);
  return found as T;
}

function syncSlider(input: HTMLInputElement): void {
  input.style.setProperty("--attr-min", input.min || "0");
  input.style.setProperty("--attr-max", input.max || "100");
  input.style.setProperty("--control-value", input.value);
}

function init(data: AuditData): void {
  const state: {
    geo: GeoId;
    selectedPinTds: string | null;
    salary: number;
    revealed: boolean;
    waffleMode: WaffleMode;
  } = {
    geo: "manhattan",
    selectedPinTds: "136",
    salary: 65000,
    revealed: false,
    waffleMode: "lease22",
  };

  const sG1 = el<HTMLInputElement>("slider-g1");
  const sG2 = el<HTMLInputElement>("slider-g2");
  const sSal = el<HTMLInputElement>("slider-salary");

  function renderReveals(): void {
    const actual1 = data.nycha_rdb.manhattan.avg_years_in_ph;
    const g1 = Number(sG1.value);
    const diff1 = actual1 - g1;
    const p1 = (v: number): number => ((v - 1) / 39) * 100;
    const rev1 = el("reveal-g1");
    rev1.innerHTML = `
      <div style="font-size:0.9rem; font-weight:700;">
        Manhattan NYCHA average: <span style="color:var(--accent); font-family:var(--mono);">${Math.round(actual1)} years</span>
      </div>
      <div class="barbell" aria-hidden="true">
        <div class="barbell-rail"></div>
        <div class="barbell-gap" style="left:${Math.min(p1(g1), p1(actual1))}%; width:${Math.abs(p1(actual1) - p1(g1))}%;"></div>
        <div class="barbell-dot guess" style="left:${p1(g1)}%;"></div>
        <div class="barbell-dot actual" style="left:${p1(actual1)}%;"></div>
      </div>
      <div class="barbell-lbl">
        Your guess was ${g1} years${diff1 > 2 ? ` (${Math.round(diff1)} years low)` : diff1 < -2 ? ` (${Math.round(Math.abs(diff1))} years high)` : ""}.
        Leases can pass to relatives inside the household; citywide NYCHA average is ${Math.round(data.nycha_rdb.nyc.avg_years_in_ph)} years, vs. 3 years for unassisted market renters.
      </div>`;
    rev1.classList.add("is-open");

    const actual2 = data.by_geo.manhattan.groups.public_housing.pct_1p_2br.val ?? 28.5;
    const g2 = Number(sG2.value);
    const diff2 = actual2 - g2;
    const p2 = (v: number): number => Math.min(100, (v / 60) * 100);
    const rev2 = el("reveal-g2");
    rev2.innerHTML = `
      <div style="font-size:0.9rem; font-weight:700;">
        Manhattan NYCHA: <span style="color:var(--accent); font-family:var(--mono);">${Math.round(actual2)} out of 100</span>
      </div>
      <div class="barbell" aria-hidden="true">
        <div class="barbell-rail"></div>
        <div class="barbell-gap" style="left:${Math.min(p2(g2), p2(actual2))}%; width:${Math.abs(p2(actual2) - p2(g2))}%; background:var(--accent);"></div>
        <div class="barbell-dot guess" style="left:${p2(g2)}%;"></div>
        <div class="barbell-dot actual" style="left:${p2(actual2)}%;"></div>
      </div>
      <div class="barbell-lbl">
        Your guess was ${g2}${diff2 > 3 ? ` (${Math.round(diff2)} low)` : diff2 < -3 ? ` (${Math.round(Math.abs(diff2))} high)` : ""}.
        Among recent Manhattan market-rate renters, only 4 out of 100 live alone in a two-bedroom or larger, while 23 out of 100 live with roommates.
      </div>`;
    rev2.classList.add("is-open");
  }

  function updateGuessDisplays(): void {
    syncSlider(sG1);
    syncSlider(sG2);
    el("g1-out").textContent = `${sG1.value} yrs`;
    sG1.setAttribute("aria-valuetext", `${sG1.value} years`);
    el("g2-out").textContent = `${sG2.value} of 100`;
    sG2.setAttribute("aria-valuetext", `${sG2.value} out of 100`);
    if (state.revealed) renderReveals();
  }

  sG1.addEventListener("input", updateGuessDisplays);
  sG2.addEventListener("input", updateGuessDisplays);
  el("btn-reveal").addEventListener("click", () => {
    state.revealed = true;
    renderReveals();
    el("btn-reveal").textContent = "Shown — move sliders to compare";
  });

  function renderWaffle(): void {
    const geo = data.by_geo[state.geo];
    const sl = data.stock_l22[state.geo];
    const isL22 = state.waffleMode === "lease22";
    const key = isL22 ? "lease22_pct" : "stock_pct";

    el("geo-label-waffle").textContent = geo.name;
    document.querySelectorAll<HTMLButtonElement>("[data-waffle]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.waffle === state.waffleMode));
    });

    const mkt = sl.unassisted_market[key];
    const rs = sl.rent_stabilized[key];
    const ph = sl.public_housing[key];
    const nMkt = Math.round(mkt);
    const nRs = Math.round(rs);
    const nPh = Math.max(ph > 0 ? 1 : 0, Math.round(ph));
    const nOther = Math.max(0, 100 - nMkt - nRs - nPh);

    let cells = "";
    for (let i = 0; i < nMkt; i += 1) cells += '<span class="w-cell mkt"></span>';
    for (let i = 0; i < nRs; i += 1) cells += '<span class="w-cell rs"></span>';
    for (let i = 0; i < nPh; i += 1) cells += '<span class="w-cell ph"></span>';
    for (let i = 0; i < nOther; i += 1) cells += '<span class="w-cell other"></span>';
    el("waffle-grid").innerHTML = cells;
    el("waffle-cap").textContent = isL22
      ? `Every 100 apartments that turned over in 2022 (${geo.name})`
      : `Every 100 occupied rental apartments (${geo.name})`;

    el("access-rows").innerHTML = `
      <div class="acc-row">
        <span class="acc-swatch" style="background:var(--accent);"></span>
        <span class="acc-name">Unassisted market-rate</span>
        <span class="acc-num accent">${mkt.toFixed(1)}%</span>
        <span class="acc-sub">${sl.unassisted_market.stock_pct.toFixed(1)}% of occupied stock → <strong>${sl.unassisted_market.lease22_pct.toFixed(1)}%</strong> of 2022 new leases (${fmtInt(sl.unassisted_market.w_hh)} HH total)</span>
      </div>
      <div class="acc-row">
        <span class="acc-swatch" style="background:var(--ink);"></span>
        <span class="acc-name">NYCHA public housing</span>
        <span class="acc-num">${ph.toFixed(1)}%</span>
        <span class="acc-sub">${sl.public_housing.stock_pct.toFixed(1)}% of occupied stock → <strong>${sl.public_housing.lease22_pct.toFixed(1)}%</strong> of 2022 new leases (${fmtInt(sl.public_housing.w_hh)} HH total)</span>
      </div>
      <div class="acc-row">
        <span class="acc-swatch" style="background:#6b7fa8;"></span>
        <span class="acc-name">Rent-stabilized</span>
        <span class="acc-num" style="color:#4a5e85;">${rs.toFixed(1)}%</span>
        <span class="acc-sub">${sl.rent_stabilized.stock_pct.toFixed(1)}% of occupied stock → ${sl.rent_stabilized.lease22_pct.toFixed(1)}% of 2022 new leases</span>
      </div>
      <div class="acc-takeaway">
        Public housing is <strong>${sl.public_housing.stock_pct.toFixed(1)}%</strong> of ${geo.name}'s rental stock, and <strong>${sl.public_housing.lease22_pct.toFixed(1)}%</strong> of the apartments that turned over in 2022. People moving in mostly rent on the unassisted market, which made up <strong>${sl.unassisted_market.lease22_pct.toFixed(1)}%</strong> of new leases.
      </div>
    `;
  }

  document.querySelectorAll<HTMLButtonElement>("[data-waffle]").forEach((b) => {
    b.addEventListener("click", () => {
      state.waffleMode = b.dataset.waffle === "stock" ? "stock" : "lease22";
      renderWaffle();
    });
  });

  function boroGapColor(boroId: Exclude<GeoId, "nyc">): string {
    const g = data.by_geo[boroId].groups;
    const mkVal = g.market_recent_21_22.med_rent.val ?? g.unassisted_market.med_rent.val ?? 0;
    const phVal = g.public_housing.med_rent.val ?? 0;
    const gap = mkVal - phVal;
    const t = Math.max(0, Math.min(1, (gap - 1200) / 2100));
    const r = Math.round(220 + (20 - 220) * t);
    const gr = Math.round(227 + (45 - 227) * t);
    const b = Math.round(242 + (105 - 242) * t);
    return `rgb(${r},${gr},${b})`;
  }

  function syncGeoButtons(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-geo]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.geo === state.geo));
    });
  }

  function renderMap(): void {
    const svg = document.getElementById("nyc-map");
    if (!svg) return;
    const paths = data.map.borough_paths;
    const pins = data.map.nycha_pins;

    const boroSvg = BORO_ORDER.map((bid) => {
      const active = state.geo === bid;
      const dim = state.geo !== "nyc" && state.geo !== bid;
      return `<path class="boro-shape ${active ? "is-active" : ""} ${dim ? "is-dim" : ""}" data-map-boro="${bid}" d="${paths[bid]}" fill="${boroGapColor(bid)}">
        <title>${data.by_geo[bid].name} — click to focus</title>
      </path>`;
    }).join("");

    const pinSvg = pins
      .map((p) => {
        const sel = state.selectedPinTds === p.tds;
        const inBoro = state.geo === "nyc" || state.geo === p.boro;
        const r = sel ? 6.5 : Math.max(2.2, Math.min(5.2, Math.sqrt(p.units || 100) * 0.11));
        const op = sel ? 1 : inBoro ? 0.85 : 0.25;
        return `<circle class="campus-pin ${sel ? "is-selected" : ""}" data-pin-tds="${p.tds}" cx="${p.x}" cy="${p.y}" r="${r.toFixed(1)}" style="fill-opacity:${op};">
          <title>${p.name} (${data.by_geo[p.boro].name}) · NYCHA ${fmtUsd(p.nycha_rent)}/mo vs ${fmtUsd(p.mkt_rent)}/mo</title>
        </circle>`;
      })
      .join("");

    const lblSvg = BORO_ORDER.map((bid) => {
      const [x, y, txt] = BORO_LABEL_POS[bid];
      return `<text class="boro-lbl" x="${x}" y="${y}">${txt}</text>`;
    }).join("");

    let ringSvg = "";
    if (state.selectedPinTds) {
      const sp = pins.find((x) => x.tds === state.selectedPinTds);
      if (sp) {
        ringSvg = `<circle cx="${sp.x}" cy="${sp.y}" r="11.5" fill="none" stroke="var(--accent)" stroke-width="2" pointer-events="none"/>`;
      }
    }

    svg.innerHTML = boroSvg + pinSvg + ringSvg + lblSvg;

    svg.querySelectorAll<SVGPathElement>("[data-map-boro]").forEach((node) => {
      node.addEventListener("click", () => {
        const boro = node.dataset.mapBoro as GeoId | undefined;
        if (!boro) return;
        state.geo = boro;
        state.selectedPinTds = null;
        syncGeoButtons();
        renderAll();
      });
    });

    svg.querySelectorAll<SVGCircleElement>("[data-pin-tds]").forEach((node) => {
      node.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const pin = pins.find((x) => x.tds === node.dataset.pinTds);
        if (pin) {
          state.selectedPinTds = pin.tds;
          state.geo = pin.boro;
          syncGeoButtons();
          renderAll();
        }
      });
    });

    const tbody = el("campus-tbody");
    tbody.innerHTML = LANDMARKS.map((lm) => {
      const p = pins.find((x) => x.tds === lm.tds);
      if (!p) return "";
      const active = state.selectedPinTds === p.tds;
      const annGap = Math.max(0, (p.mkt_rent - p.nycha_rent) * 12);
      return `<tr tabindex="0" class="${active ? "is-active" : ""}" data-lm="${p.tds}" aria-selected="${active}">
        <td>${lm.short}</td>
        <td>${fmtInt(p.units)}</td>
        <td>${fmtUsd(p.nycha_rent)}</td>
        <td>${fmtUsd(p.mkt_rent)}</td>
        <td class="gap-col">+${fmtUsd(annGap)}/yr</td>
      </tr>`;
    }).join("");

    const selectLm = (tds: string): void => {
      const pin = pins.find((x) => x.tds === tds);
      if (!pin) return;
      if (state.selectedPinTds === pin.tds) {
        state.selectedPinTds = null;
      } else {
        state.selectedPinTds = pin.tds;
        state.geo = pin.boro;
        syncGeoButtons();
      }
      renderAll();
    };

    tbody.querySelectorAll<HTMLTableRowElement>("[data-lm]").forEach((row) => {
      const tds = row.dataset.lm || "";
      row.addEventListener("click", () => selectLm(tds));
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectLm(tds);
        }
      });
    });

    const spot = el("pin-spotlight");
    if (state.selectedPinTds) {
      const pin = pins.find((x) => x.tds === state.selectedPinTds);
      if (pin) {
        const lm = LANDMARKS.find((x) => x.tds === pin.tds);
        const where = lm ? lm.neighborhood : data.by_geo[pin.boro].name;
        const annGap = Math.max(0, (pin.mkt_rent - pin.nycha_rent) * 12);
        const campusTotal = annGap * (pin.units || 0);
        spot.innerHTML = `
          <div class="spot-top">
            <strong>${pin.name} Houses · ${where}</strong>
            <button type="button" class="pin-reset" id="btn-pin-reset">Whole borough</button>
          </div>
          <div>
            <strong>${fmtInt(pin.units)} units</strong> averaging <strong>${fmtUsd(pin.nycha_rent)}/mo</strong>, compared with <strong>${fmtUsd(pin.mkt_rent)}/mo</strong> nearby. That is a <strong>${fmtUsd(annGap)}/yr</strong> gap per unit, or ${fmtBillions(campusTotal)}/yr across this campus${pin.acres ? ` on ${pin.acres.toFixed(1)} acres` : ""}.
          </div>
        `;
        el("btn-pin-reset").addEventListener("click", () => {
          state.selectedPinTds = null;
          renderMap();
          renderSalaryTwin();
        });
        return;
      }
    }

    const geo = data.by_geo[state.geo];
    const pl = data.public_land[state.geo];
    spot.innerHTML = `
      <div class="spot-top">
        <strong>${geo.name} · ${pl.devs} NYCHA Campuses</strong>
      </div>
      <div>
        <strong>${fmtInt(pl.units)} mapped units</strong> with <strong>${fmtBillions(pl.agg_annual_wedge_usd)}/yr</strong> in implied below-market rent discounts across ${pl.acres.toLocaleString()} city-owned acres. Select a row below or a dot on the map to check one block.
      </div>
    `;
  }

  function salaryBandId(sal: number): string {
    if (sal < 50000) return "lt50k";
    if (sal < 100000) return "50_100k";
    if (sal < 150000) return "100_150k";
    return "150k_plus";
  }

  function pickMarketRent(geo: GeoRecord): number {
    const band = salaryBandId(state.salary);
    const rec = geo.groups.market_recent_21_22;
    const b = rec.by_income?.[band];
    if (b && b.val != null && b.n >= 30) return b.val;
    return rec.med_rent.val ?? geo.groups.unassisted_market.med_rent.val ?? 0;
  }

  function renderSalaryTwin(): void {
    const geo = data.by_geo[state.geo];
    const sal = state.salary;
    const pin = state.selectedPinTds
      ? data.map.nycha_pins.find((x) => x.tds === state.selectedPinTds) ?? null
      : null;
    const lm = pin ? LANDMARKS.find((x) => x.tds === pin.tds) ?? null : null;

    el("salary-out").innerHTML = `${fmtUsd(sal)}<span style="font-size:0.82rem; color:var(--quiet); font-weight:400;">/yr</span>`;
    sSal.value = String(sal);
    syncSlider(sSal);
    sSal.setAttribute("aria-valuetext", `${sal} dollars per year`);
    document.querySelectorAll<HTMLButtonElement>("[data-sal]").forEach((b) => {
      b.setAttribute("aria-pressed", String(Number(b.dataset.sal) === sal));
    });

    const mkRent = pin ? pin.mkt_rent : pickMarketRent(geo);
    const phRent = pin ? pin.nycha_rent : geo.groups.public_housing.med_rent.val ?? 0;

    const place = pin ? `${pin.name} Houses (${lm ? lm.neighborhood : geo.name})` : geo.name;
    el("twin-geo-sub").textContent = pin
      ? `Across the street from ${place}`
      : `Recent market-rate renter vs. NYCHA in ${geo.name}`;

    const moGap = Math.max(0, mkRent - phRent);
    const yrGap = moGap * 12;
    const fiveYrGap = yrGap * 5;
    const pretaxExtra = Math.round(yrGap / 0.68);
    const breakEvenSal = sal + pretaxExtra;

    el("breakeven-hero").innerHTML = `
      <div class="be-eyebrow">
        Pre-tax salary a market-rate renter needs ${pin ? `across from <strong>${place}</strong>` : `in <strong>${place}</strong>`} to end up with the same money after rent as a NYCHA tenant:
      </div>
      <div class="be-num-row">
        <span class="be-big">${fmtRound100(breakEvenSal)}<span style="font-size:1rem; font-weight:400; color:var(--quiet);">/yr</span></span>
        <span class="be-delta">+${fmtRound100(pretaxExtra)}/yr extra gross pay</span>
      </div>
      <div class="be-why">
        Market rent here is <strong>${fmtUsd(mkRent)}/mo</strong> and NYCHA rent is <strong>${fmtUsd(phRent)}/mo</strong>, which is <strong>${fmtUsd(yrGap)}/yr</strong> more after tax. With federal, state, and city income taxes taking 32% on the margin, a market renter needs about <strong>${fmtRound100(pretaxExtra)}</strong> in extra gross salary to end up with the same cash after rent.
      </div>
    `;

    const maxScale = Math.max(breakEvenSal * 1.05, 160000);
    const basePct = Math.min(100, (sal / maxScale) * 100);
    const extraPct = Math.min(100 - basePct, (pretaxExtra / maxScale) * 100);

    el("sal-compare").innerHTML = `
      <div class="sc-row">
        <div class="sc-top">
          <span><strong>Your salary</strong> at the NYCHA rent (${fmtUsd(phRent)}/mo)</span>
          <span class="mono" style="color:var(--ink); font-weight:700;">${fmtUsd(sal)}</span>
        </div>
        <div class="sc-track">
          <div class="sc-base" style="width:${basePct.toFixed(1)}%; background:var(--ink);">${fmtUsd(sal)}</div>
        </div>
      </div>

      <div class="sc-row">
        <div class="sc-top">
          <span><strong>Salary needed</strong> at the market rent (${fmtUsd(mkRent)}/mo)</span>
          <span class="mono" style="color:var(--accent); font-weight:700;">${fmtRound100(breakEvenSal)}</span>
        </div>
        <div class="sc-track">
          <div class="sc-base" style="width:${basePct.toFixed(1)}%; background:#506899;">${fmtUsd(sal)}</div>
          <div class="sc-extra" style="width:${extraPct.toFixed(1)}%;">+${fmtRound100(pretaxExtra)}</div>
        </div>
      </div>
    `;

    el("gap-strip").innerHTML = `
      <div class="gap-cell">
        <span class="gap-k">Monthly Rent Gap</span>
        <span class="gap-v">${fmtUsd(moGap)}/mo</span>
      </div>
      <div class="gap-cell">
        <span class="gap-k">Annual Cash Gap</span>
        <span class="gap-v">${fmtUsd(yrGap)}/yr</span>
      </div>
      <div class="gap-cell">
        <span class="gap-k">5-Year After-Tax Gap</span>
        <span class="gap-v accent">${fmtUsd(fiveYrGap)}</span>
      </div>
    `;
  }

  sSal.addEventListener("input", () => {
    state.salary = Number(sSal.value);
    renderSalaryTwin();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-sal]").forEach((b) => {
    b.addEventListener("click", () => {
      state.salary = Number(b.dataset.sal);
      renderSalaryTwin();
    });
  });

  function renderLedger(): void {
    const geo = data.by_geo[state.geo];
    const pl = data.public_land[state.geo];
    const sl = data.stock_l22[state.geo];
    const rdb = data.nycha_rdb[state.geo];
    const emptyPct = Math.round(100 - pl.avg_bldg_cov);

    el("ledger-grid").innerHTML = `
      <div class="ledger-card is-accent">
        <span class="ledger-v">${fmtBillions(pl.agg_annual_wedge_usd)}/yr</span>
        <span class="ledger-title">implied annual rent transfer</span>
        <span class="ledger-sub">Below-market rent gap summed across ${fmtInt(pl.units)} mapped NYCHA units in ${geo.name}.</span>
      </div>
      <div class="ledger-card is-accent">
        <span class="ledger-v">${sl.public_housing.lease22_pct.toFixed(1)}%</span>
        <span class="ledger-title">of 2022 new leases were NYCHA</span>
        <span class="ledger-sub">Down from ${sl.public_housing.stock_pct.toFixed(1)}% of occupied stock, while unassisted market took ${sl.unassisted_market.lease22_pct.toFixed(1)}% of new leases.</span>
      </div>
      <div class="ledger-card">
        <span class="ledger-v">${Math.round(rdb.avg_years_in_ph)} yrs</span>
        <span class="ledger-title">average NYCHA family stay</span>
        <span class="ledger-sub">Continuous tenancy across ${fmtInt(rdb.families)} ${geo.name} families, vs. ${geo.groups.unassisted_market.med_tenure.val ?? "—"} yrs for market renters.</span>
      </div>
      <div class="ledger-card">
        <span class="ledger-v">${pl.acres.toLocaleString()} ac</span>
        <span class="ledger-title">of city-owned NYCHA land</span>
        <span class="ledger-sub">${pl.central_parks}× Central Park across ${pl.devs} campuses, with ${emptyPct}% of the lot area unbuilt.</span>
      </div>
    `;
  }

  function renderReceipts(): void {
    const geo = data.by_geo[state.geo];
    el("receipt-cap").textContent =
      `Exact 2023 NYCHVS estimates and 80-replicate SDR 95% confidence intervals — ${geo.name}`;
    const order: Array<[GroupId, string]> = [
      ["public_housing", "NYCHA Public Housing"],
      ["unassisted_market", "Unassisted Market (All)"],
      ["market_recent_21_22", "Unassisted Market (2021–22)"],
    ];
    const ciPct = (m: CiMetric): string =>
      m.val != null && m.lo != null && m.hi != null
        ? `${m.val.toFixed(1)}% [${m.lo.toFixed(1)}–${m.hi.toFixed(1)}%]`
        : "—";

    el("receipt-tbody").innerHTML = order
      .map(([id, lbl]) => {
        const g = geo.groups[id];
        const mr = g.med_rent;
        const rentStr =
          mr.val == null
            ? "—"
            : `${fmtUsd(mr.val)} [${fmtUsd(mr.lo)}–${fmtUsd(mr.hi)}]${mr.n < 30 ? " ⚠" : ""}`;
        return `<tr>
          <th scope="row">${lbl}</th>
          <td>${g.n_hh}${g.n_hh < 30 ? " ⚠" : ""}</td>
          <td>${fmtInt(g.w_hh)}</td>
          <td>${rentStr}</td>
          <td>${g.med_tenure.val ?? "—"}y</td>
          <td>${ciPct(g.pct_1p_2br)}</td>
          <td>${ciPct(g.pct_roommate)}</td>
        </tr>`;
      })
      .join("");

    const pr = data.provenance;
    el("prov-grid").innerHTML = `
      <div class="prov-card">
        <strong>2023 NYCHVS 3-Way Microdata Join</strong><br>
        <code>allunits_puf_23.csv</code> (${fmtInt(pr.nychvs_allunits.rows)}) ⋈
        <code>occupied_puf_23.csv</code> (${fmtInt(pr.nychvs_occupied.rows)}) ⋈
        <code>person_puf_23.csv</code> (${fmtInt(pr.nychvs_person.rows)}) on <code>CONTROL</code> (100% match).<br>
        Person PUF SHA-256: <code>${pr.nychvs_person.sha256.slice(0, 16)}…</code>
      </div>
      <div class="prov-card">
        <strong>NYCHA Campus &amp; Residency Records</strong><br>
        ${pr.nycha_pins_count} campuses mapped from <code>phvi-damg.geojson</code> + <code>evjd-dqpz.csv</code> + 2026 NYCHA DDB actual avg rents vs. June 2026 ZORI / FY26 HUD SAFMR ZIP comparators; tenancy averages from NYC Open Data <code>${pr.nycha_rdb.dataset_id}</code>.
      </div>
    `;
  }

  el("btn-download-json").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nyc-housing-allocation-audit-${state.geo}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-geo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = btn.dataset.geo as GeoId | undefined;
      if (!gid) return;
      state.geo = gid;
      state.selectedPinTds = null;
      syncGeoButtons();
      renderAll();
    });
  });

  function renderAll(): void {
    const name = data.by_geo[state.geo].name;
    el("geo-label-map").textContent = state.geo === "nyc" ? "All NYC" : name;
    el("geo-label-s4").textContent = state.geo === "nyc" ? "All NYC" : name;
    el("geo-devs-s4").textContent = String(data.public_land[state.geo].devs);
    renderWaffle();
    renderMap();
    renderSalaryTwin();
    renderLedger();
    renderReceipts();
  }

  updateGuessDisplays();
  renderAll();
}

async function boot(): Promise<void> {
  const res = await fetch("./data/audit.json");
  if (!res.ok) throw new Error(`Failed to load audit data (${res.status})`);
  const data = (await res.json()) as AuditData;
  init(data);
}

boot().catch((err) => {
  console.error(err);
  const hero = document.getElementById("breakeven-hero");
  if (hero) hero.textContent = "Unable to load housing audit data.";
});
