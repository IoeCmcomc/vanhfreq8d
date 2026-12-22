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
} from "../../assets/js/ui_utils.js";

let APP_DATA = null;
let currentPage = 1;
let pageSize = 50;

let chartBubble = null;
let chartPatternStack = null;

function renderKpis(summary) {
  document.getElementById("meta-generated-at").textContent = `Cập nhật: ${summary.generated_at}`;
  const cards = [
    {
      label: "Từ vựng thường đang xét",
      value: formatNumberVi(summary.common_total, 0),
      sub: "Tập mục từ web chuẩn",
    },
    {
      label: "Từ thường thuần kiểu cũ",
      value: `${formatNumberVi(summary.common_only_old, 0)} (${formatNumberVi(summary.common_only_old_pct, 1)}%)`,
      sub: "Chỉ xuất hiện kiểu cũ",
    },
    {
      label: "Từ thường thuần kiểu mới",
      value: `${formatNumberVi(summary.common_only_new, 0)} (${formatNumberVi(summary.common_only_new_pct, 1)}%)`,
      sub: "Chỉ xuất hiện kiểu mới",
    },
    {
      label: "Mục từ Np (đã gộp) đang xét",
      value: formatNumberVi(summary.np_total, 0),
      sub: "Gộp biến thể hoa/thường",
    },
    {
      label: "Mục từ Np chỉ có 1 dạng",
      value: `${formatNumberVi(summary.np_single_form, 0)} (${formatNumberVi(summary.np_single_form_pct, 1)}%)`,
      sub: "Không có cặp cạnh tranh cũ/mới",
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
  with_o: 'Tính cả các chữ không biến đổi vị trí dấu thanh (ký hiệu là <code>o</code>, VD: <code>o c</code>, <code>o m o</code>).',
  no_o: 'Chỉ xét các từ/cụm từ mà mọi chữ đều mang biến thể dấu thanh (<code>c</code> = kiểu cũ, <code>m</code> = kiểu mới, VD: <code>c</code>, <code>m</code>, <code>c m</code>).',
  adjacent: 'Bỏ <code>o</code> ở hai đầu để gom theo chuỗi chữ biến đổi đứng liền nhau, loại trường hợp có <code>o</code> xen giữa (VD: <code>o c m o</code> → <code>c m</code>).',
};

const TONE_RIME_EXAMPLES = {
  oa: {
    "\\\\": ["òa", "oà"],
    "/":    ["óa", "oá"],
    "?":    ["ỏa", "oả"],
    "~":    ["õa", "oã"],
    ".":    ["ọa", "oạ"],
  },
  oe: {
    "\\\\": ["òe", "oè"],
    "/":    ["óe", "oé"],
    "?":    ["ỏe", "oẻ"],
    "~":    ["õe", "oẽ"],
    ".":    ["ọe", "oẹ"],
  },
  uy: {
    "\\\\": ["ùy", "uỳ"],
    "/":    ["úy", "uý"],
    "?":    ["ủy", "uỷ"],
    "~":    ["ũy", "uỹ"],
    ".":    ["ụy", "uỵ"],
  }
};

function getTonePairExample(rime, toneCode) {
  const pair = (TONE_RIME_EXAMPLES[rime] || {})[toneCode];
  return pair ? pair : [`${rime} (cũ)`, `${rime} (mới)`];
}

function renderBranchCharts() {
  if (!APP_DATA) return;
  const branch = document.querySelector('input[name="chart-branch"]:checked')?.value || "common";
  const byTone = document.getElementById("rime-by-tone")?.checked || false;
  const hemiScale = document.querySelector('input[name="hemi-scale"]:checked')?.value || "global";
  const patMode = document.querySelector('input[name="pattern-mode"]:checked')?.value || "with_o";

  const hemiScaleGroup = document.getElementById("hemi-scale-group");
  hemiScaleGroup.classList.toggle("d-none", !byTone);

  const bubbleInfo = APP_DATA.summary.bubble_chart;
  const rimes = bubbleInfo.rimes || [];
  const tones = bubbleInfo.tones || [];

  const activeRecords = [];
  if (branch === "common" || branch === "both") activeRecords.push(...(bubbleInfo.common || []));
  if (branch === "np" || branch === "both") activeRecords.push(...(bubbleInfo.np || []));

  chartBubble = destroyChart(chartBubble);

  if (!byTone) {
    const rawMap = new Map();
    activeRecords.forEach(pt => {
      const key = `${pt.rime}||${pt.style}`;
      rawMap.set(key, (rawMap.get(key) || 0) + pt.count);
    });

    let maxCnt = 1;
    rawMap.forEach(v => { if (v > maxCnt) maxCnt = v; });

    const pointsOld = [];
    const pointsNew = [];
    rimes.forEach((rime, idx) => {
      const cOld = rawMap.get(`${rime}||old`) || 0;
      const cNew = rawMap.get(`${rime}||new`) || 0;
      if (cOld > 0) {
        pointsOld.push({
          x: idx,
          y: 0,
          r: Math.max(5, Math.min(28, Math.sqrt(cOld / maxCnt) * 28)),
          rime,
          styleLabel: "Kiểu cũ",
          rawCount: cOld,
        });
      }
      if (cNew > 0) {
        pointsNew.push({
          x: idx,
          y: 1,
          r: Math.max(5, Math.min(28, Math.sqrt(cNew / maxCnt) * 28)),
          rime,
          styleLabel: "Kiểu mới",
          rawCount: cNew,
        });
      }
    });

    chartBubble = new Chart(document.getElementById("chart-rime-bubble"), {
      type: "bubble",
      data: {
        datasets: [
          {
            label: "Kiểu đặt dấu cũ",
            data: pointsOld,
            backgroundColor: "rgba(13, 110, 253, 0.72)",
            borderColor: "#0d6efd",
          },
          {
            label: "Kiểu đặt dấu mới",
            data: pointsNew,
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
            max: Math.max(0.6, rimes.length - 0.4),
            ticks: {
              stepSize: 1,
              callback: (val) => rimes[val] ?? "",
            },
          },
          y: {
            min: -0.5,
            max: 1.5,
            ticks: {
              stepSize: 1,
              callback: (val) => (val === 0 ? "Kiểu cũ" : val === 1 ? "Kiểu mới" : ""),
            },
          },
        },
        plugins: {
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const raw = ctx.raw;
                return `Vần "${raw.rime}" – ${raw.styleLabel}: ${formatNumberVi(raw.rawCount, 0)} lượt`;
              },
            },
          },
        },
      },
    });
  } else {
    const cellMap = new Map();
    activeRecords.forEach(pt => {
      const key = `${pt.rime}||${pt.tone}`;
      const slot = cellMap.get(key) || { old: 0, new: 0 };
      if (pt.style === "old") slot.old += pt.count;
      else if (pt.style === "new") slot.new += pt.count;
      cellMap.set(key, slot);
    });

    let maxSideCnt = 1;
    cellMap.forEach(slot => {
      if (slot.old > maxSideCnt) maxSideCnt = slot.old;
      if (slot.new > maxSideCnt) maxSideCnt = slot.new;
    });

    const cells = [];
    const hitPoints = [];
    const MAX_HEMI_R = 18;

    tones.forEach((toneObj, tIdx) => {
      rimes.forEach((rime, rIdx) => {
        const slot = cellMap.get(`${rime}||${toneObj.code}`);
        if (!slot || (slot.old <= 0 && slot.new <= 0)) return;
        const tot = slot.old + slot.new;

        let rOld = 0;
        let rNew = 0;
        if (hemiScale === "cell") {
          rOld = slot.old > 0 ? Math.max(3, Math.sqrt(slot.old / tot) * MAX_HEMI_R) : 0;
          rNew = slot.new > 0 ? Math.max(3, Math.sqrt(slot.new / tot) * MAX_HEMI_R) : 0;
        } else {
          rOld = slot.old > 0 ? Math.max(3, Math.sqrt(slot.old / maxSideCnt) * MAX_HEMI_R) : 0;
          rNew = slot.new > 0 ? Math.max(3, Math.sqrt(slot.new / maxSideCnt) * MAX_HEMI_R) : 0;
        }

        cells.push({ x: rIdx, y: tIdx, rOld, rNew });
        hitPoints.push({
          x: rIdx,
          y: tIdx,
          r: Math.max(rOld, rNew, 6),
          rime,
          toneCode: toneObj.code,
          toneLabel: toneObj.label,
          countOld: slot.old,
          countNew: slot.new,
        });
      });
    });

    chartBubble = new Chart(document.getElementById("chart-rime-bubble"), {
      type: "scatter",
      data: {
        datasets: [
          {
            label: "Bán cầu trái: Kiểu cũ (Xanh)",
            data: hitPoints,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: (ctx) => ctx.raw?.r ?? 6,
            backgroundColor: "rgba(13, 110, 253, 0.78)",
            borderColor: "#0d6efd",
          },
          {
            label: "Bán cầu phải: Kiểu mới (Cam)",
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
            max: Math.max(0.6, rimes.length - 0.4),
            ticks: {
              stepSize: 1,
              callback: (val) => rimes[val] ?? "",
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
          hemisphereOverlayPlugin: { cells, leftKey: "rOld", rightKey: "rNew", },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const raw = ctx.raw;
                const tot = raw.countOld + raw.countNew;
                const pOld = tot > 0 ? ((raw.countOld * 100) / tot).toFixed(1) : "0.0";
                const pNew = tot > 0 ? ((raw.countNew * 100) / tot).toFixed(1) : "0.0";
                const [exOld, exNew] = getTonePairExample(raw.rime, raw.toneCode);
                return [
                  `Vần "${raw.rime}" – thanh ${raw.toneLabel}:`,
                  `• Kiểu cũ (${exOld}): ${formatNumberVi(raw.countOld, 0)} (${pOld}%)`,
                  `• Kiểu mới (${exNew}): ${formatNumberVi(raw.countNew, 0)} (${pNew}%)`,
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

function getFilteredRecords() {
  const group = document.getElementById("filter-group").value;
  const q = document.getElementById("filter-search").value.trim().toLowerCase();
  const rime = document.getElementById("filter-rime").value;
  const band = document.getElementById("filter-band").value;
  const sortMode = document.getElementById("filter-sort").value;

  let list = group === "np" ? [...APP_DATA.np] : [...APP_DATA.common];

  if (q) {
    list = list.filter(r =>
      r.canonical_form.toLowerCase().includes(q) ||
      r.pair_display.toLowerCase().includes(q)
    );
  }
  if (rime !== "ALL") {
    list = list.filter(r => (r.rimes || []).includes(rime));
  }
  if (band === "pure_old") list = list.filter(r => r.score_new <= 0.01);
  else if (band === "lean_old") list = list.filter(r => r.score_new > 0.01 && r.score_new < 0.35);
  else if (band === "contested") list = list.filter(r => r.score_new >= 0.35 && r.score_new <= 0.65);
  else if (band === "lean_new") list = list.filter(r => r.score_new > 0.65 && r.score_new < 0.99);
  else if (band === "pure_new") list = list.filter(r => r.score_new >= 0.99);

  list.sort((a, b) => {
    if (sortMode === "score_new_desc") return b.score_new - a.score_new || b.usage_score - a.usage_score;
    if (sortMode === "usage_desc") return b.usage_score - a.usage_score;
    if (sortMode === "consistency_asc") return a.consistency_idx - b.consistency_idx || b.usage_score - a.usage_score;
    if (sortMode === "raw_desc") return b.total_raw - a.total_raw;
    return a.score_new - b.score_new || b.usage_score - a.usage_score;
  });

  return list;
}

function renderTable() {
  const filtered = getFilteredRecords();
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + pageSize);

  document.getElementById("table-summary-text").textContent =
    `Hiển thị ${formatNumberVi(pageItems.length, 0)} / ${formatNumberVi(totalItems, 0)} mục từ`;

  const tbody = document.getElementById("tone-tbody");
  if (!pageItems.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="text-center text-body-secondary py-4">Không có mục từ phù hợp bộ lọc.</td></tr>';
  } else {
    tbody.innerHTML = pageItems.map((r, idx) => {
      const profileHref = buildMainProfileHref({
        word: r.canonical_form,
        mode: r.group === "common" ? "merged" : "split",
        pos: r.group === "np" ? "Np" : null,
      });
      const wordCell = r.is_web_exported
        ? `<a href="${escapeHtml(profileHref)}" target="_blank" rel="noopener" class="fw-bold text-decoration-none">${escapeHtml(r.canonical_form)}</a>`
        : `<span class="fw-bold">${escapeHtml(r.canonical_form)}</span>`;

      return `
        <tr>
          <td class="text-end num-col text-body-secondary">${formatNumberVi(startIdx + idx + 1, 0)}</td>
          <td>${wordCell}</td>
          <td>${escapeHtml(r.pair_display)}</td>
          <td>${escapeHtml(r.pos_display)}</td>
          <td>
            <div class="ortho-bar-wrap" title="Cũ: ${r.pct_old}% | Mới: ${r.pct_new}%">
              <div class="ortho-bar-a" style="width:${r.pct_old}%"></div>
              <div class="ortho-bar-b" style="width:${r.pct_new}%"></div>
            </div>
            <span class="ms-1 text-body-secondary" style="font-size:0.75rem;">${r.pct_old.toFixed(0)}% / ${r.pct_new.toFixed(0)}%</span>
          </td>
          <td class="text-end num-col"><strong>${r.score_new.toFixed(4)}</strong></td>
          <td class="text-end num-col">${r.consistency_idx.toFixed(3)}</td>
          <td class="text-end num-col">${formatNumberVi(r.total_raw, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(r.usage_score, 2)}</td>
          <td>${escapeHtml(r.variants_summary)}</td>
        </tr>
      `;
    }).join("");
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
    APP_DATA = await fetchJson("./data/tone_style_data.json");

    const rimeSelect = document.getElementById("filter-rime");
    (APP_DATA.summary.rime_options || []).forEach(st => {
      const opt = document.createElement("option");
      opt.value = st.rime;
      opt.textContent = `${st.rime} (${formatNumberVi(st.common_count, 0)} thường, ${formatNumberVi(st.np_count, 0)} Np)`;
      rimeSelect.appendChild(opt);
    });

    renderKpis(APP_DATA.summary);
    renderBranchCharts();
    renderTable();

    hideTopicBanner();
  } catch (err) {
    showTopicBannerError(`Không thể nạp ./data/tone_style_data.json: ${err.message}`);
  }
}

["filter-group", "filter-search", "filter-rime", "filter-band", "filter-sort"].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener("input", () => { currentPage = 1; renderTable(); });
  el.addEventListener("change", () => { currentPage = 1; renderTable(); });
});

document.querySelectorAll('input[name="chart-branch"], #rime-by-tone, input[name="hemi-scale"], input[name="pattern-mode"]').forEach(el => {
  el.addEventListener("change", renderBranchCharts);
});

document.getElementById("page-size-select").addEventListener("change", (e) => {
  pageSize = Number(e.target.value) || 50;
  currentPage = 1;
  renderTable();
});

init();