import {escapeHtml as esc, formatUsd} from '../format';

export interface EraEstimate {
  val: number | null;
  lo: number | null;
  hi: number | null;
  n: number;
  hh: number;
}
export interface GroupInsights {
  n: number;
  stock_hh: number;
  stock_pct: number;
  leases22_hh: number;
  leases22_pct: number;
  annual_turnover_pct: number;
  vacancy_pct: number | null;
  med_tenure: number | null;
  pct_10p: number;
  pct_20p: number;
  eras: Record<string, EraEstimate>;
  income: {p25: number | null; p50: number | null; p75: number | null; lt50: number; ge100: number; ge150: number; ge200: number};
  maintenance: {pct_3plus: number | null; noheat: number; leaks: number; rodents: number; mold: number};
  space: {spare_pct: number; one_in_2p: number; crowd_pct: number; match_pct: number};
}
export interface GeoInsights {
  tot_stock: number;
  tot_leases_2022: number;
  groups: Record<string, GroupInsights>;
}
export interface HudProgramRow {
  units: number | null;
  tenant_pay: number | null;
  hud_pay: number | null;
  wait_mo: number | null;
  stay_mo: number | null;
  hh_income: number | null;
}
export interface WaveCell {
  median: number | null;
  recent: number | null;
  incumbent: number | null;
  recent_2yr_pct: number;
  n: number;
}
export interface HousingConnectGeo {
  lotteries: number;
  units: number;
  units_2023_2025: number;
  avg_annual_units_2023_2025: number;
  pct_of_2022_leases: number | null;
  cb_pref_lotteries: number;
  cb_pref_share_pct: number;
}
export interface ProtectionInsightsDoc {
  schema_version: number;
  generated_at: string;
  source_artifacts: Record<string, {vintage: string; url: string; sha256: string}>;
  by_geography: Record<string, GeoInsights>;
  hud_administrative: Record<string, Record<string, HudProgramRow>>;
  historical_waves: Record<string, Record<string, Record<string, WaveCell>>>;
  housing_connect?: {
    dataset_id: string;
    title: string;
    total_rental_lotteries: number;
    total_rental_units: number;
    by_geography: Record<string, HousingConnectGeo>;
    by_year: Record<string, {lotteries: number; units: number}>;
    scope_note: string;
  };
}

export const ERAS: readonly [string, string][] = [
  ['all', 'All move-in years'],
  ['pre2000', 'Before 2000'],
  ['2000_2015', '2000–2015'],
  ['2016_2020', '2016–2020'],
  ['2021_2023', '2021–2023 (Recent)'],
];

export const GROUP_COLORS: Record<string, string> = {
  public_housing: 'var(--nycha)',
  rent_controlled: 'var(--accent)',
  section8_voucher: '#818cf8',
  rent_stabilized: 'var(--wedge)',
  other_regulated: '#64748b',
  unassisted_market: 'var(--market)',
};

const GROUP_SHORT: Record<string, string> = {
  public_housing: 'Public housing',
  rent_controlled: 'Rent-controlled',
  section8_voucher: 'Section 8 voucher',
  rent_stabilized: 'Rent-stabilized',
  other_regulated: 'Other regulated',
  unassisted_market: 'Market · no assistance',
};

const money = (v: number | null | undefined) => (v == null ? 'Unavailable' : formatUsd(v));

export function renderEraPump(
  insights: ProtectionInsightsDoc | null,
  area: string,
  areaName: string,
  era: string,
  playing: boolean,
): string {
  if (!insights?.by_geography?.[area]) return '';
  const g = insights.by_geography[area].groups;
  const rsEra = g.rent_stabilized?.eras?.[era];
  const mkEra = g.unassisted_market?.eras?.[era];
  const phEra = g.public_housing?.eras?.[era];
  const rsAll = g.rent_stabilized?.eras?.all;

  let summary = `Select a move-in period to separate long-term incumbents from recent arrivals in ${esc(areaName)}.`;
  if (era === 'pre2000' && rsEra && mkEra && phEra) {
    summary = `${esc(areaName)} households who arrived before 2000 pay ${money(phEra.val)} in public housing, ${money(rsEra.val)} in rent-stabilized units (n=${rsEra.n}), and ${money(mkEra.val)} in unassisted market units (n=${mkEra.n}).`;
  } else if (era === '2021_2023' && rsEra && mkEra) {
    const delta = rsEra.val != null && rsAll?.val != null ? rsEra.val - rsAll.val : null;
    summary = `${esc(areaName)} households who moved in during 2021–2023 pay ${money(rsEra.val)} in rent-stabilized units${delta && delta > 0 ? ` (${formatUsd(delta)} above the all-tenant stabilized median)` : ''} and ${money(mkEra.val)} in unassisted market units, while market units accounted for ${g.unassisted_market.leases22_pct}% of 2022 move-ins and public housing ${g.public_housing.leases22_pct}%.`;
  } else if (era !== 'all' && rsEra && mkEra && phEra) {
    const label = ERAS.find(([id]) => id === era)?.[1] || era;
    summary = `${esc(areaName)} households who arrived in ${esc(label)}: public housing ${money(phEra.val)} (n=${phEra.n}), rent-stabilized ${money(rsEra.val)} (n=${rsEra.n}), unassisted market ${money(mkEra.val)} (n=${mkEra.n}).`;
  }

  return `<section class="era-pump" aria-label="Move-in period comparison">
    <div class="era-pump-top">
      <div class="era-label"><span>Move-in year</span> When did the tenant sign their lease?</div>
      <button type="button" class="era-play" id="era-play" data-focus="era-play">${playing ? 'Stop' : 'Step through eras'}</button>
    </div>
    <div class="era-pills" role="group" aria-label="Arrival era">
      ${ERAS.map(([id, label]) => `<button type="button" class="era-pill" data-era="${id}" data-focus="era-${id}" aria-pressed="${era === id}">${esc(label)}</button>`).join('')}
    </div>
    <p class="era-insight" data-testid="era-insight">${summary}</p>
  </section>`;
}

export function renderHudCallout(insights: ProtectionInsightsDoc | null, area: string, areaName: string): string {
  const hud = insights?.hud_administrative?.[area];
  if (!hud) return '';
  const hcv = hud['Housing Choice Vouchers'];
  const tbv = hud['Tenant-Based Section 8'];
  const ph = hud['Public Housing'];
  if (!hcv && !ph) return '';

  const parts: string[] = [];
  if (hcv && hcv.tenant_pay != null && hcv.hud_pay != null) {
    const wait = (tbv?.wait_mo ?? hcv.wait_mo);
    const stay = hcv.stay_mo != null ? `${(hcv.stay_mo / 12).toFixed(1)} yrs` : null;
    parts.push(
      `HUD 2025 Section 8 (${esc(areaName)}): tenants pay <strong>${formatUsd(hcv.tenant_pay)}/mo</strong> out-of-pocket and HUD pays <strong>${formatUsd(hcv.hud_pay)}/mo</strong>${wait != null ? ` · avg wait <strong>${wait} mo</strong>` : ''}${stay ? ` · avg stay <strong>${stay}</strong>` : ''}.`,
    );
  }
  if (ph && ph.stay_mo != null) {
    parts.push(
      `Public housing average stay: <strong>${(ph.stay_mo / 12).toFixed(1)} yrs</strong> (${ph.tenant_pay != null ? formatUsd(ph.tenant_pay) + ' tenant' : ''}${ph.hud_pay != null ? ' + ' + formatUsd(ph.hud_pay) + ' HUD' : ''}).`,
    );
  }
  return `<div class="hud-callout" data-testid="hud-callout"><strong>Administrative out-of-pocket split (separate from NYCHVS gross rent):</strong> ${parts.join(' ')}</div>`;
}

export function renderLensBody(
  insights: ProtectionInsightsDoc | null,
  area: string,
  areaName: string,
  lens: 'income' | 'maint' | 'history',
): string {
  const geo = insights?.by_geography?.[area];
  if (!geo) return '<p class="muted">Additional group comparisons are unavailable for this release.</p>';
  const order = ['public_housing', 'rent_controlled', 'section8_voucher', 'rent_stabilized', 'unassisted_market'];

  if (lens === 'income') {
    const maxInc = Math.max(240000, ...order.map((g) => geo.groups[g]?.income?.p75 || 0));
    const rows = order
      .map((gid) => {
        const g = geo.groups[gid];
        if (!g) return '';
        const inc = g.income;
        const p25 = Math.min(100, ((inc.p25 || 0) / maxInc) * 100);
        const p50 = Math.min(100, ((inc.p50 || 0) / maxInc) * 100);
        const p75 = Math.min(100, ((inc.p75 || 0) / maxInc) * 100);
        return `<div class="lens-row">
          <div class="lens-meta">
            <span class="lens-name"><i class="swatch" style="background:${GROUP_COLORS[gid]}"></i>${esc(GROUP_SHORT[gid])}</span>
            <small>${inc.lt50}% under $50k · ${inc.ge100}% at $100k+ · ${inc.ge200}% at $200k+</small>
          </div>
          <div class="lens-track" title="25th–75th percentile: ${money(inc.p25)}–${money(inc.p75)}; median ${money(inc.p50)}">
            <span class="lens-iqr" style="left:${p25}%;width:${Math.max(2, p75 - p25)}%;background:${GROUP_COLORS[gid]}"></span>
            <span class="lens-tick" style="left:${p50}%"></span>
          </div>
          <div class="lens-val"><strong>${money(inc.p50)}</strong><small>p25–p75 IQR</small></div>
        </div>`;
      })
      .join('');
    return `<div class="lens-list" data-testid="lens-income">${rows}</div>
      <div class="hud-callout"><strong>Means-tested vs. tenure-based (${esc(areaName)}):</strong> Public housing (${money(geo.groups.public_housing?.income.p50)} median, ${geo.groups.public_housing?.income.ge100}% at $100k+) and Section 8 (${money(geo.groups.section8_voucher?.income.p50)}) are income-tested. Rent-stabilized (${money(geo.groups.rent_stabilized?.income.p50)} median, ${geo.groups.rent_stabilized?.income.ge100}% earning $100k+) attaches to the unit and lease tenure, not income.</div>`;
  }

  if (lens === 'maint') {
    const rows = order
      .map((gid) => {
        const g = geo.groups[gid];
        if (!g) return '';
        const m = g.maintenance;
        const val = m.pct_3plus ?? 0;
        const tone = val >= 30 ? 'var(--danger-soft)' : val >= 20 ? 'var(--accent-2)' : 'var(--ok)';
        return `<div class="lens-row">
          <div class="lens-meta">
            <span class="lens-name"><i class="swatch" style="background:${GROUP_COLORS[gid]}"></i>${esc(GROUP_SHORT[gid])}</span>
            <small>Heat outage ${m.noheat}% · Leaks ${m.leaks}% · Rodents ${m.rodents}%</small>
          </div>
          <div class="lens-track">
            <span class="lens-fill" style="width:${Math.min(100, val * 1.4)}%;background:${tone}"></span>
          </div>
          <div class="lens-val"><strong style="color:${tone}">${m.pct_3plus == null ? '—' : m.pct_3plus.toFixed(1) + '%'}</strong><small>3+ issues</small></div>
        </div>`;
      })
      .join('');
    return `<div class="lens-list" data-testid="lens-maint">${rows}</div>
      <div class="hud-callout"><strong>Condition tradeoff (${esc(areaName)}):</strong> Share of 2023 NYCHVS renter households reporting 3 or more maintenance deficiencies. Public housing (${geo.groups.public_housing?.maintenance.pct_3plus ?? '—'}%) and rent-stabilized units (${geo.groups.rent_stabilized?.maintenance.pct_3plus ?? '—'}%) report substantially higher deficiency rates than unassisted market units (${geo.groups.unassisted_market?.maintenance.pct_3plus ?? '—'}%).</div>`;
  }

  // Phase 2: 2017 -> 2021 -> 2023 Historical NYCHVS + Housing Connect Lottery Odds
  const waves = insights?.historical_waves?.[area];
  const hc = insights?.housing_connect?.by_geography?.[area];
  const years = ['2017', '2021', '2023'];
  const waveGroups: [string, string, string][] = [
    ['unregulated_market', 'Unregulated market', 'var(--market)'],
    ['rent_stabilized', 'Rent-stabilized', 'var(--wedge)'],
    ['public_housing', 'Public housing', 'var(--nycha)'],
  ];
  const tableRows = waves
    ? waveGroups
        .map(([gid, label, color]) => {
          const cells = years
            .map((yr) => {
              const c = waves[yr]?.[gid];
              if (!c) return '<td>—</td>';
              return `<td><strong>${money(c.median)}</strong><small>Recent: ${money(c.recent)} · 2yr move-in ${c.recent_2yr_pct}%</small></td>`;
            })
            .join('');
          return `<tr><td><i class="swatch" style="background:${color}"></i>${esc(label)}</td>${cells}</tr>`;
        })
        .join('')
    : '';

  const hcHtml = hc
    ? `<div class="hud-callout"><strong>Housing Connect rental lotteries (${esc(areaName)} · NYC Open Data vy5i-a666):</strong> ${hc.lotteries.toLocaleString()} advertised rental lotteries totaling ${hc.units.toLocaleString()} units (2020–2026), averaging <strong>${hc.avg_annual_units_2023_2025.toLocaleString()} units/yr</strong> in 2023–2025 — equivalent to <strong>${hc.pct_of_2022_leases ?? '—'}%</strong> of ${esc(areaName)}’s 2022 new leases (${geo.tot_leases_2022.toLocaleString()}). ${hc.cb_pref_share_pct}% of lotteries included a community-board preference.</div>`
    : '';

  return `<div class="history-panel" data-testid="lens-history">
    <p class="muted">Three NYCHVS survey waves using consistent control-status groupings: 2017 (pre-HSTPA), 2021 (pandemic trough), and 2023 (post-rebound). Nominal monthly gross rent medians.</p>
    <div class="protection-table"><table class="history-table"><thead><tr><th>Housing group</th><th>2017</th><th>2021</th><th>2023</th></tr></thead><tbody>${tableRows}</tbody></table></div>
    ${hcHtml}
  </div>`;
}

export function renderBuildingGrid(
  insights: ProtectionInsightsDoc | null,
  area: string,
  areaName: string,
  mode: 'stock' | 'door' | 'lockin' | 'maint',
): string {
  const geo = insights?.by_geography?.[area];
  if (!geo) return '';
  const order = ['unassisted_market', 'rent_stabilized', 'public_housing', 'section8_voucher', 'rent_controlled', 'other_regulated'];
  const cells: {gid: string; color: string; lit: boolean}[] = [];

  if (mode === 'stock' || mode === 'door') {
    const key = mode === 'stock' ? 'stock_pct' : 'leases22_pct';
    for (const gid of order) {
      const count = Math.round(geo.groups[gid]?.[key] || 0);
      for (let i = 0; i < count && cells.length < 100; i++) {
        cells.push({gid, color: GROUP_COLORS[gid], lit: true});
      }
    }
    while (cells.length < 100) cells.push({gid: 'other', color: '#334155', lit: true});
  } else {
    for (const gid of order) {
      const totalC = Math.round(geo.groups[gid]?.stock_pct || 0);
      const rate = mode === 'lockin' ? geo.groups[gid]?.pct_10p || 0 : geo.groups[gid]?.maintenance.pct_3plus || 0;
      const litC = Math.round((totalC * rate) / 100);
      for (let i = 0; i < totalC && cells.length < 100; i++) {
        cells.push({gid, color: GROUP_COLORS[gid], lit: i < litC});
      }
    }
    while (cells.length < 100) cells.push({gid: 'other', color: '#334155', lit: false});
  }

  const g = geo.groups;
  const hc = insights?.housing_connect?.by_geography?.[area];
  let caption = '';
  if (mode === 'stock') {
    caption = `Every 100 occupied rental apartments in ${esc(areaName)}: ${Math.round(g.unassisted_market.stock_pct)} unassisted market, ${Math.round(g.rent_stabilized.stock_pct)} rent-stabilized, ${Math.round(g.public_housing.stock_pct)} public housing, ${Math.round(g.section8_voucher.stock_pct)} Section 8. Switch to 2022 new leases to see what actually opens up.`;
  } else if (mode === 'door') {
    caption = `Of every 100 households that moved into a ${esc(areaName)} apartment in 2022, ${g.unassisted_market.leases22_pct}% entered unassisted market units, ${g.rent_stabilized.leases22_pct}% entered rent-stabilized units (at median ${money(g.rent_stabilized.eras['2021_2023']?.val)}/mo), and ${g.public_housing.leases22_pct}% entered public housing.${hc ? ` Advertised Housing Connect lotteries averaged ${hc.avg_annual_units_2023_2025.toLocaleString()} units/yr (${hc.pct_of_2022_leases ?? '—'}% of annual move-ins).` : ''}`;
  } else if (mode === 'lockin') {
    caption = `Bright squares have held the same ${esc(areaName)} apartment for 10+ years: ${g.public_housing.pct_10p}% of public housing and ${g.rent_controlled.pct_10p}% of rent-controlled tenants vs ${g.unassisted_market.pct_10p}% of market renters (median stay ${g.unassisted_market.med_tenure ?? '—'} yrs).`;
  } else {
    caption = `Bright squares reported 3+ maintenance deficiencies in 2023 NYCHVS: ${g.public_housing.maintenance.pct_3plus ?? '—'}% of public housing and ${g.rent_stabilized.maintenance.pct_3plus ?? '—'}% of rent-stabilized vs ${g.unassisted_market.maintenance.pct_3plus ?? '—'}% of market rentals.`;
  }

  const legendRows = ['unassisted_market', 'rent_stabilized', 'public_housing', 'section8_voucher', 'rent_controlled']
    .map((gid) => {
      const info = g[gid];
      if (!info) return '';
      const val =
        mode === 'stock'
          ? `${info.stock_pct}%`
          : mode === 'door'
            ? `${info.leases22_pct}%`
            : mode === 'lockin'
              ? `${info.pct_10p}%`
              : `${info.maintenance.pct_3plus ?? '—'}%`;
      const sub =
        mode === 'stock'
          ? `${info.stock_hh.toLocaleString()} hh`
          : mode === 'door'
            ? `${info.annual_turnover_pct}%/yr turnover`
            : mode === 'lockin'
              ? `med stay ${info.med_tenure ?? '—'}y`
              : '3+ issues';
      return `<div class="waffle-leg-row">
        <i class="swatch" style="background:${GROUP_COLORS[gid]}"></i>
        <div><strong>${esc(GROUP_SHORT[gid])}</strong><small>Stock ${info.stock_pct}% · 2022 leases ${info.leases22_pct}%${info.vacancy_pct != null ? ` · Vacancy ${info.vacancy_pct}%` : ''}</small></div>
        <div class="waffle-leg-num"><b>${val}</b><small>${sub}</small></div>
      </div>`;
    })
    .join('');

  return `<section class="building-pump" aria-label="Stock versus annual new leases in ${esc(areaName)}">
    <div class="building-head">
      <div>
        <p class="eyebrow">100 representative apartments · ${esc(areaName)}</p>
        <h3>Stock vs. what actually opens up</h3>
      </div>
      <div class="lens-pills" role="group" aria-label="100-apartment lens">
        <button type="button" data-waffle-mode="stock" data-focus="waffle-stock" aria-pressed="${mode === 'stock'}">All occupied stock</button>
        <button type="button" data-waffle-mode="door" data-focus="waffle-door" aria-pressed="${mode === 'door'}">2022 new leases</button>
        <button type="button" data-waffle-mode="lockin" data-focus="waffle-lockin" aria-pressed="${mode === 'lockin'}">10+ yr stay</button>
        <button type="button" data-waffle-mode="maint" data-focus="waffle-maint" aria-pressed="${mode === 'maint'}">3+ maint. issues</button>
      </div>
    </div>
    <div class="building-body">
      <div>
        <div class="waffle-grid" role="img" aria-label="100 apartment units in ${esc(areaName)} (${mode})">
          ${cells.map((c) => `<span class="apt${c.lit ? '' : ' dimmed'}" style="background:${c.color}" title="${esc(GROUP_SHORT[c.gid] || 'Other or unknown')}"></span>`).join('')}
        </div>
        <p class="waffle-caption" data-testid="waffle-caption">${caption}</p>
      </div>
      <div class="waffle-legend">${legendRows}</div>
    </div>
  </section>`;
}
