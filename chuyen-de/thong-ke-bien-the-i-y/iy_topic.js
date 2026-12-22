import { computeWilsonCiPmw } from "../../assets/js/metrics.js";
import {
  SERIES_PALETTE,
  buildMainProfileHref,
  destroyChart,
  escapeHtml,
  fetchJson,
  formatNumberVi,
  hemisphereOverlayPlugin,
  hideTopicBanner,
  renderPagination,
  showTopicBannerError,
  wilsonBandPlugin,
} from "../../assets/js/ui_utils.js";

let APP_DATA = null;
let currentPage = 1;
let pageSize = 50;
let activeNpRecord = null;

let chartBubble = null;
let chartPatternStack = null;
let chartNpDomainSyllables = null;
let chartNpItemDomains = null;
let chartNpItemYearly = null;

function renderKpis(summary) {
  document.getElementById("meta-generated-at").textContent = `Cập nhật: ${summary.generated_at}`;
  const cards = [
    {
      label: "Từ vựng thường đang xét",
      value: formatNumberVi(summary.common_total, 0),
      sub: "Tập mục từ web chuẩn",
    },
    {
      label: "Từ thường thuần i",
      value: `${formatNumberVi(summary.common_only_i, 0)} (${formatNumberVi(summary.common_only_i_pct, 1)}%)`,
      sub: "Chỉ xuất hiện dạng i",
    },
    {
      label: "Từ thường thuần y",
      value: `${formatNumberVi(summary.common_only_y, 0)} (${formatNumberVi(summary.common_only_y_pct, 1)}%)`,
      sub: "Chỉ xuất hiện dạng y",
    },
    {
      label: "Mục từ Np (đã gộp) đang xét",
      value: formatNumberVi(summary.np_total, 0),
      sub: "Gộp hoa/thường & thanh điệu",
    },
    {
      label: "Mục từ Np chỉ có 1 dạng",
      value: `${formatNumberVi(summary.np_single_form, 0)} (${formatNumberVi(summary.np_single_form_pct, 1)}%)`,
      sub: "Không có cặp cạnh tranh i/y",
    },
  ];

  document.getElementById("kpi-cards-row").innerHTML = cards.map(c => `
    <div class="col">
      <div class="card h-100">
        <div class="card-body py-2 px-3">
          <div class="small text-body-secondary">${escapeHtml(c.label)}</div>
          <div class="h5 fw-bold mb-0 mt-1 kpi-value">${escapeHtml(c.value)}</div>
          <div class="small text-body-secondary" style="font-size: 0.75rem;">${escapeHtml(c.sub)}</div>
        </div>
      </div>
    </div>
  `).join("");
}

const PATTERN_MODE_NOTES = {
  with_o: 'Tính cả các chữ không chứa biến thể <code>i/y</code> (ký hiệu là <code>o</code>, VD: <code>o i</code>, <code>o i i o</code>).',
  no_o: 'Chỉ xét các từ/cụm từ mà mọi chữ đều mang biến thể <code>i/y</code> (VD: <code>i</code>, <code>y</code>, <code>i y</code>).',
  adjacent: 'Bỏ <code>o</code> ở hai đầu để gom theo chuỗi chữ <code>i/y</code> liền nhau, loại trường hợp có <code>o</code> xen giữa (VD: <code>o i i o</code> → <code>i i</code>).',
};

const TONE_VOWEL_MAP = {
  "":   { i: "i", y: "y" },
  "\\\\": { i: "ì", y: "ỳ" },
  "/":  { i: "í", y: "ý" },
  "?":  { i: "ỉ", y: "ỷ" },
  "~":  { i: "ĩ", y: "ỹ" },
  ".":  { i: "ị", y: "ỵ" },
};

function buildToneSyllable(onset, vowel, toneCode) {
  const vChar = (TONE_VOWEL_MAP[toneCode] || TONE_VOWEL_MAP[""])[vowel] || vowel;
  if (!onset || onset === "∅") return vChar;
  if (onset === "gi" && vowel === "i") return "g" + vChar;
  return onset + vChar;
}

function renderBranchCharts() {
  if (!APP_DATA) return;
  const branch = document.querySelector('input[name="chart-branch"]:checked')?.value || "common";
  const byTone = document.getElementById("onset-by-tone")?.checked || false;
  const hemiScale = document.querySelector('input[name="hemi-scale"]:checked')?.value || "global";
  const patMode = document.querySelector('input[name="pattern-mode"]:checked')?.value || "with_o";

  const hemiScaleGroup = document.getElementById("hemi-scale-group");
  hemiScaleGroup.classList.toggle("d-none", !byTone);

  const bubbleInfo = APP_DATA.summary.bubble_chart;
  const onsets = bubbleInfo.onsets || [];
  const tones = bubbleInfo.tones || [];

  const activeRecords = [];
  if (branch === "common" || branch === "both") activeRecords.push(...(bubbleInfo.common || []));
  if (branch === "np" || branch === "both") activeRecords.push(...(bubbleInfo.np || []));

  chartBubble = destroyChart(chartBubble);

  if (!byTone) {
    const rawMap = new Map();
    activeRecords.forEach(pt => {
      const key = `${pt.onset}||${pt.vowel}`;
      rawMap.set(key, (rawMap.get(key) || 0) + pt.count);
    });

    let maxCnt = 1;
    rawMap.forEach(v => { if (v > maxCnt) maxCnt = v; });

    const pointsI = [];
    const pointsY = [];
    onsets.forEach((onset, idx) => {
      const cI = rawMap.get(`${onset}||i`) || 0;
      const cY = rawMap.get(`${onset}||y`) || 0;
      if (cI > 0) {
        pointsI.push({
          x: idx,
          y: 0,
          r: Math.max(4, Math.min(26, Math.sqrt(cI / maxCnt) * 26)),
          onset,
          vowel: "i",
          rawCount: cI,
        });
      }
      if (cY > 0) {
        pointsY.push({
          x: idx,
          y: 1,
          r: Math.max(4, Math.min(26, Math.sqrt(cY / maxCnt) * 26)),
          onset,
          vowel: "y",
          rawCount: cY,
        });
      }
    });

    chartBubble = new Chart(document.getElementById("chart-onset-bubble"), {
      type: "bubble",
      data: {
        datasets: [
          {
            label: "Chữ dùng i",
            data: pointsI,
            backgroundColor: "rgba(13, 110, 253, 0.72)",
            borderColor: "#0d6efd",
          },
          {
            label: "Chữ dùng y",
            data: pointsY,
            backgroundColor: "rgba(245, 158, 11, 0.78)",
            borderColor: "#d97706",
          },
        ],
      },
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            min: -0.6,
            max: Math.max(0.6, onsets.length - 0.4),
            ticks: {
              stepSize: 1,
              callback: (val) => onsets[val] ?? "",
            },
          },
          y: {
            min: -0.5,
            max: 1.5,
            ticks: {
              stepSize: 1,
              callback: (val) => (val === 0 ? "i" : val === 1 ? "y" : ""),
            },
          },
        },
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const raw = ctx.raw;
                return `Phụ âm đầu "${raw.onset}" + "${raw.vowel}": ${formatNumberVi(raw.rawCount, 0)} lượt`;
              },
            },
          },
        },
      },
    });
  } else {
    const cellMap = new Map();
    activeRecords.forEach(pt => {
      const key = `${pt.onset}||${pt.tone}`;
      const slot = cellMap.get(key) || { i: 0, y: 0 };
      if (pt.vowel === "i") slot.i += pt.count;
      else if (pt.vowel === "y") slot.y += pt.count;
      cellMap.set(key, slot);
    });

    let maxSideCnt = 1;
    cellMap.forEach(slot => {
      if (slot.i > maxSideCnt) maxSideCnt = slot.i;
      if (slot.y > maxSideCnt) maxSideCnt = slot.y;
    });

    const cells = [];
    const hitPoints = [];
    const MAX_HEMI_R = 16;

    tones.forEach((toneObj, tIdx) => {
      onsets.forEach((onset, oIdx) => {
        const slot = cellMap.get(`${onset}||${toneObj.code}`);
        if (!slot || (slot.i <= 0 && slot.y <= 0)) return;
        const tot = slot.i + slot.y;

        let rI = 0;
        let rY = 0;
        if (hemiScale === "cell") {
          rI = slot.i > 0 ? Math.max(3, Math.sqrt(slot.i / tot) * MAX_HEMI_R) : 0;
          rY = slot.y > 0 ? Math.max(3, Math.sqrt(slot.y / tot) * MAX_HEMI_R) : 0;
        } else {
          rI = slot.i > 0 ? Math.max(3, Math.sqrt(slot.i / maxSideCnt) * MAX_HEMI_R) : 0;
          rY = slot.y > 0 ? Math.max(3, Math.sqrt(slot.y / maxSideCnt) * MAX_HEMI_R) : 0;
        }

        cells.push({ x: oIdx, y: tIdx, rI, rY });
        hitPoints.push({
          x: oIdx,
          y: tIdx,
          r: Math.max(rI, rY, 6),
          onset,
          toneCode: toneObj.code,
          toneLabel: toneObj.label,
          countI: slot.i,
          countY: slot.y,
        });
      });
    });

    chartBubble = new Chart(document.getElementById("chart-onset-bubble"), {
      type: "scatter",
      data: {
        datasets: [
          {
            label: "Bán cầu trái: i (Xanh)",
            data: hitPoints,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: (ctx) => ctx.raw?.r ?? 6,
            backgroundColor: "rgba(13, 110, 253, 0.78)",
            borderColor: "#0d6efd",
          },
          {
            label: "Bán cầu phải: y (Cam)",
            data: [],
            pointRadius: 0,
            pointHoverRadius: 0,
            backgroundColor: "rgba(245, 158, 11, 0.84)",
            borderColor: "#d97706",
          },
        ],
      },
      plugins: [hemisphereOverlayPlugin],
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            min: -0.6,
            max: Math.max(0.6, onsets.length - 0.4),
            ticks: {
              stepSize: 1,
              callback: (val) => onsets[val] ?? "",
            },
          },
          y: {
            min: -0.6,
            max: Math.max(0.6, tones.length - 0.4),
            ticks: {
              stepSize: 1,
              callback: (val) => tones[val]?.label ?? "",
            },
          },
        },
        plugins: {
          hemisphereOverlayPlugin: { cells, leftKey: "rI", rightKey: "rY" },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const raw = ctx.raw;
                const tot = raw.countI + raw.countY;
                const pI = tot > 0 ? ((raw.countI * 100) / tot).toFixed(1) : "0.0";
                const pY = tot > 0 ? ((raw.countY * 100) / tot).toFixed(1) : "0.0";
                const sylI = buildToneSyllable(raw.onset, "i", raw.toneCode);
                const sylY = buildToneSyllable(raw.onset, "y", raw.toneCode);
                return [
                  `Phụ âm đầu "${raw.onset}" – thanh ${raw.toneLabel}:`,
                  `• ${sylI}: ${formatNumberVi(raw.countI, 0)} (${pI}%)`,
                  `• ${sylY}: ${formatNumberVi(raw.countY, 0)} (${pY}%)`,
                ];
              },
            },
          },
        },
      },
    });
  }

  document.getElementById("pattern-mode-note").innerHTML = PATTERN_MODE_NOTES[patMode] || "";

  const patList = (APP_DATA.summary.pattern_chart[branch] || {})[patMode] || [];
  const patTotal = patList.reduce((acc, item) => acc + item.count, 0) || 1;
  const datasets = patList.map((item, idx) => {
    const pct = (item.count * 100.0) / patTotal;
    return {
      label: item.pattern,
      data: [Number(pct.toFixed(3))],
      rawCount: item.count,
      backgroundColor: SERIES_PALETTE[idx % SERIES_PALETTE.length],
    };
  });

  chartPatternStack = destroyChart(chartPatternStack);
  chartPatternStack = new Chart(document.getElementById("chart-pattern-stack"), {
    type: "bar",
    data: {
      labels: ["Tỷ trọng (%)"],
      datasets,
    },
    options: {
      animation: false,
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { stacked: true, min: 0, max: 100 },
        y: { stacked: true },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const ds = ctx.dataset;
              return `Mẫu "${ds.label}": ${formatNumberVi(ctx.raw, 2)}% (${formatNumberVi(ds.rawCount, 0)} lượt)`;
            },
          },
        },
      },
    },
  });

  document.getElementById("pattern-legend-box").innerHTML = patList.length
    ? patList.map((item, idx) => {
        const pct = (item.count * 100.0) / patTotal;
        const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
        return `
          <span class="d-inline-flex align-items-center me-3 mb-1">
            <span style="width:10px;height:10px;border-radius:2px;background:${color};display:inline-block;margin-right:4px;"></span>
            <code>${escapeHtml(item.pattern)}</code>: ${formatNumberVi(pct, 1)}%
          </span>
        `;
      }).join("")
    : '<span class="text-body-secondary">Không có mẫu chữ phù hợp chế độ lọc này.</span>';
}

function renderNpDomainSyllablesChart() {
  if (!APP_DATA) return;
  const mode = document.querySelector('input[name="np-dom-mode"]:checked')?.value || "pct";
  const rows = APP_DATA.summary.np_domain_chart || [];
  const labels = rows.map(r => r.domain_name);

  let dataI, dataY;
  if (mode === "pct") {
    dataI = rows.map(r => {
      const tot = r.count_i + r.count_y;
      return tot > 0 ? Number(((r.count_i * 100) / tot).toFixed(2)) : 0;
    });
    dataY = rows.map(r => {
      const tot = r.count_i + r.count_y;
      return tot > 0 ? Number(((r.count_y * 100) / tot).toFixed(2)) : 0;
    });
  } else {
    dataI = rows.map(r => r.count_i);
    dataY = rows.map(r => r.count_y);
  }

  chartNpDomainSyllables = destroyChart(chartNpDomainSyllables);
  chartNpDomainSyllables = new Chart(document.getElementById("chart-np-domain-syllables"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Chữ biến thể i",
          data: dataI,
          backgroundColor: "#0d6efd",
        },
        {
          label: "Chữ biến thể y",
          data: dataY,
          backgroundColor: "#f59e0b",
        },
      ],
    },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { stacked: mode === "pct" },
        y: {
          stacked: mode === "pct",
          beginAtZero: true,
          max: mode === "pct" ? 100 : undefined,
        },
      },
    },
  });
}

function openNpInspector(rec, shouldScroll = true) {
  if (!rec || rec.group !== "np" || !rec.variant_series || rec.variant_series.length < 2) return;
  activeNpRecord = rec;

  const card = document.getElementById("np-inspector-card");
  card.classList.remove("d-none");
  document.getElementById("np-inspector-title").textContent =
    `${rec.pair_display} (Tổng TS: ${formatNumberVi(rec.total_raw, 0)})`;

  const metric = document.querySelector('input[name="np-detail-metric"]:checked')?.value || "pmw";
  const isPmw = metric === "pmw";

  const domainLabels = APP_DATA.summary.domain_names || [];
  const domainDenoms = APP_DATA.summary.domain_denoms || [];
  const domainDatasets = rec.variant_series.map((vs, idx) => {
    const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
    const rawArr = vs.domain_counts || [];
    if (isPmw) {
      const vals = [];
      const ciLow = [];
      const ciHigh = [];
      rawArr.forEach((k, dIdx) => {
        const iv = computeWilsonCiPmw(k, domainDenoms[dIdx] || 0);
        vals.push(Number(iv.pmw.toFixed(4)));
        ciLow.push(iv.ciLow);
        ciHigh.push(iv.ciHigh);
      });
      return {
        label: `${vs.label} (${vs.pct}%)`,
        data: vals,
        rawCounts: rawArr,
        ciLow,
        ciHigh,
        backgroundColor: color,
        borderColor: color,
      };
    }
    return {
      label: `${vs.label} (${vs.pct}%)`,
      data: rawArr,
      rawCounts: rawArr,
      backgroundColor: color,
      borderColor: color,
    };
  });

  chartNpItemDomains = destroyChart(chartNpItemDomains);
  chartNpItemDomains = new Chart(document.getElementById("chart-np-item-domains"), {
    type: "bar",
    data: {
      labels: domainLabels,
      datasets: domainDatasets,
    },
    plugins: isPmw ? [wilsonBandPlugin] : [],
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          title: { display: true, text: isPmw ? "PMW (lần / triệu từ)" : "Tần suất thô" },
        },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const ds = ctx.dataset;
              const rawK = (ds.rawCounts || [])[ctx.dataIndex] || 0;
              if (isPmw) {
                const lo = (ds.ciLow || [])[ctx.dataIndex] || 0;
                const hi = (ds.ciHigh || [])[ctx.dataIndex] || 0;
                return `${ds.label}: ${formatNumberVi(ctx.raw, 3)} PMW [KTC 95%: ${formatNumberVi(lo, 3)}–${formatNumberVi(hi, 3)}] (${formatNumberVi(rawK, 0)} lượt)`;
              }
              return `${ds.label}: ${formatNumberVi(rawK, 0)} lượt`;
            },
          },
        },
      },
    },
  });

  const yearLabels = APP_DATA.summary.years || [];
  const yearDenoms = APP_DATA.summary.yearly_denoms || [];
  const minReliable = APP_DATA.summary.min_year_reliable_count || 15;
  const clusterTotals = rec.yearly_cluster_totals || [];

  const yearDatasets = rec.variant_series.map((vs, idx) => {
    const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
    const rawArr = vs.yearly_counts || [];
    const vals = [];
    const ciLow = [];
    const ciHigh = [];
    const ptBgColors = [];

    rawArr.forEach((k, yIdx) => {
      const totYr = clusterTotals[yIdx] || 0;
      const isSmallSample = totYr > 0 && totYr < minReliable;
      ptBgColors.push(isSmallSample ? "#ffffff" : color);

      if (isPmw) {
        const iv = computeWilsonCiPmw(k, yearDenoms[yIdx] || 0);
        vals.push(Number(iv.pmw.toFixed(4)));
        ciLow.push(iv.ciLow);
        ciHigh.push(iv.ciHigh);
      } else {
        vals.push(k);
      }
    });

    return {
      label: `${vs.label} (${vs.pct}%)`,
      data: vals,
      rawCounts: rawArr,
      ciLow: isPmw ? ciLow : null,
      ciHigh: isPmw ? ciHigh : null,
      borderColor: color,
      backgroundColor: color,
      bandColor: `${color}24`,
      pointBackgroundColor: ptBgColors,
      pointBorderColor: color,
      pointRadius: 3.5,
      tension: 0.2,
      fill: false,
    };
  });

  chartNpItemYearly = destroyChart(chartNpItemYearly);
  chartNpItemYearly = new Chart(document.getElementById("chart-np-item-yearly"), {
    type: "line",
    data: {
      labels: yearLabels,
      datasets: yearDatasets,
    },
    plugins: isPmw ? [wilsonBandPlugin] : [],
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          title: { display: true, text: isPmw ? "PMW (lần / triệu từ)" : "Tần suất thô" },
        },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const ds = ctx.dataset;
              const yIdx = ctx.dataIndex;
              const rawK = (ds.rawCounts || [])[yIdx] || 0;
              const totYr = clusterTotals[yIdx] || 0;
              const smallTag = totYr > 0 && totYr < minReliable ? ` [mẫu nhỏ: ${totYr}]` : "";
              if (isPmw) {
                const lo = (ds.ciLow || [])[yIdx] || 0;
                const hi = (ds.ciHigh || [])[yIdx] || 0;
                return `${ds.label}: ${formatNumberVi(ctx.raw, 3)} PMW [${formatNumberVi(lo, 3)}–${formatNumberVi(hi, 3)}] (${formatNumberVi(rawK, 0)} lượt)${smallTag}`;
              }
              return `${ds.label}: ${formatNumberVi(rawK, 0)} lượt${smallTag}`;
            },
          },
        },
      },
    },
  });

  if (shouldScroll) {
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function getFilteredRecords() {
  const group = document.getElementById("filter-group").value;
  const q = document.getElementById("filter-search").value.trim().toLowerCase();
  const onset = document.getElementById("filter-onset").value;
  const band = document.getElementById("filter-band").value;
  const sortMode = document.getElementById("filter-sort").value;

  let list = group === "np" ? [...APP_DATA.np] : [...APP_DATA.common];

  if (q) {
    list = list.filter(r =>
      r.canonical_form.toLowerCase().includes(q) ||
      r.pair_display.toLowerCase().includes(q)
    );
  }
  if (onset !== "ALL") {
    list = list.filter(r => (r.onsets || []).includes(onset));
  }
  if (band === "pure_i") list = list.filter(r => r.score_y <= 0.01);
  else if (band === "lean_i") list = list.filter(r => r.score_y > 0.01 && r.score_y < 0.35);
  else if (band === "contested") list = list.filter(r => r.score_y >= 0.35 && r.score_y <= 0.65);
  else if (band === "lean_y") list = list.filter(r => r.score_y > 0.65 && r.score_y < 0.99);
  else if (band === "pure_y") list = list.filter(r => r.score_y >= 0.99);

  list.sort((a, b) => {
    if (sortMode === "score_y_desc") return b.score_y - a.score_y || b.usage_score - a.usage_score;
    if (sortMode === "usage_desc") return b.usage_score - a.usage_score;
    if (sortMode === "consistency_asc") return a.consistency_idx - b.consistency_idx || b.usage_score - a.usage_score;
    if (sortMode === "raw_desc") return b.total_raw - a.total_raw;
    return a.score_y - b.score_y || b.usage_score - a.usage_score;
  });

  return list;
}

function renderTable() {
  const group = document.getElementById("filter-group").value;
  const isNpGroup = group === "np";

  const thAction = document.getElementById("th-np-action");
  if (isNpGroup) {
    thAction.classList.remove("d-none");
  } else {
    thAction.classList.add("d-none");
    activeNpRecord = null;
    document.getElementById("np-inspector-card").classList.add("d-none");
  }

  const filtered = getFilteredRecords();
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + pageSize);

  document.getElementById("table-summary-text").textContent =
    `Hiển thị ${formatNumberVi(pageItems.length, 0)} / ${formatNumberVi(totalItems, 0)} mục từ`;

  const tbody = document.getElementById("iy-tbody");
  const colSpan = isNpGroup ? 11 : 10;
  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="text-center text-body-secondary py-4">Không có mục từ phù hợp bộ lọc.</td></tr>`;
  } else {
    tbody.innerHTML = pageItems.map((r, idx) => {
      const profileHref = buildMainProfileHref({
        word: r.canonical_form,
        mode: r.group === "merged" || r.group === "common" ? "merged" : "split",
        pos: r.group === "np" ? "Np" : null,
      });
      const wordCell = r.is_web_exported
        ? `<a href="${escapeHtml(profileHref)}" target="_blank" rel="noopener" class="fw-bold text-decoration-none">${escapeHtml(r.canonical_form)}</a>`
        : `<span class="fw-bold">${escapeHtml(r.canonical_form)}</span>`;

      const actionCell = isNpGroup
        ? `<td class="text-end">${
            r.has_details
              ? `<button type="button" class="btn btn-outline-primary btn-sm py-0 px-2 text-nowrap btn-inspect-np" data-idx="${startIdx + idx}">Thống kê chi tiết</button>`
              : ""
          }</td>`
        : "";

      return `
        <tr>
          <td class="text-end num-col text-body-secondary">${formatNumberVi(startIdx + idx + 1, 0)}</td>
          <td>${wordCell}</td>
          <td>${escapeHtml(r.pair_display)}</td>
          <td>${escapeHtml(r.pos_display)}</td>
          <td>
            <div class="ortho-bar-wrap" title="i: ${r.pct_i}% | y: ${r.pct_y}%">
              <div class="ortho-bar-a" style="width:${r.pct_i}%"></div>
              <div class="ortho-bar-b" style="width:${r.pct_y}%"></div>
            </div>
            <span class="ms-1 text-body-secondary" style="font-size:0.75rem;">${r.pct_i.toFixed(0)}% / ${r.pct_y.toFixed(0)}%</span>
          </td>
          <td class="text-end num-col"><strong>${r.score_y.toFixed(4)}</strong></td>
          <td class="text-end num-col">${r.consistency_idx.toFixed(3)}</td>
          <td class="text-end num-col">${formatNumberVi(r.total_raw, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(r.usage_score, 2)}</td>
          <td>${escapeHtml(r.variants_summary)}</td>
          ${actionCell}
        </tr>
      `;
    }).join("");

    if (isNpGroup) {
      tbody.querySelectorAll(".btn-inspect-np").forEach(btn => {
        btn.addEventListener("click", () => {
          const rec = filtered[Number(btn.dataset.idx)];
          openNpInspector(rec, true);
        });
      });
    }
  }

  renderPagination({
    totalItems,
    currentPage,
    pageSize,
    onPageChange: (nextPage) => {
      currentPage = nextPage;
      renderTable();
    },
  });
}

async function init() {
  try {
    APP_DATA = await fetchJson("./data/iy_data.json");

    const onsetSelect = document.getElementById("filter-onset");
    (APP_DATA.summary.onset_options || []).forEach(st => {
      const opt = document.createElement("option");
      opt.value = st.onset;
      opt.textContent = `${st.onset} (${formatNumberVi(st.common_count, 0)} thường, ${formatNumberVi(st.np_count, 0)} Np)`;
      onsetSelect.appendChild(opt);
    });

    renderKpis(APP_DATA.summary);
    renderBranchCharts();
    renderNpDomainSyllablesChart();
    renderTable();

    hideTopicBanner();
  } catch (err) {
    showTopicBannerError(`Không thể nạp ./data/iy_data.json: ${err.message}`);
  }
}

["filter-group", "filter-search", "filter-onset", "filter-band", "filter-sort"].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener("input", () => { currentPage = 1; renderTable(); });
  el.addEventListener("change", () => { currentPage = 1; renderTable(); });
});

document.querySelectorAll('input[name="chart-branch"], #onset-by-tone, input[name="hemi-scale"], input[name="pattern-mode"]').forEach(el => {
  el.addEventListener("change", renderBranchCharts);
});

document.querySelectorAll('input[name="np-dom-mode"]').forEach(el => {
  el.addEventListener("change", renderNpDomainSyllablesChart);
});

document.querySelectorAll('input[name="np-detail-metric"]').forEach(el => {
  el.addEventListener("change", () => {
    if (activeNpRecord) openNpInspector(activeNpRecord, false);
  });
});

document.getElementById("page-size-select").addEventListener("change", (e) => {
  pageSize = Number(e.target.value) || 50;
  currentPage = 1;
  renderTable();
});

document.getElementById("btn-close-np-inspector").addEventListener("click", () => {
  activeNpRecord = null;
  document.getElementById("np-inspector-card").classList.add("d-none");
});

init();