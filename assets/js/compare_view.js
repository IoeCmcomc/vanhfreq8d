/**
 * web/assets/js/compare_view.js
 * Dựng giao diện So sánh nhiều từ vựng (Khung 3) và Thông tin ngữ liệu & Chú giải (Khung 4)
 * cho từ điển tần suất VanhFreq8D (vanhfreq8d).
 */

import {
  escapeHtml,
  formatMetricBySpec,
  formatNumberVi,
  renderSingleFlagBadge,
} from './common.js';
import {
  buildProfileUrl,
  shouldHandleClientNavigation,
} from './router.js';

let compareDomainChart = null;
let compareYearlyChart = null;
let aboutYearlyChart = null;
let compareRenderToken = 0;

// Bảng 8 màu mực in học thuật tương phản rõ ràng cho tối đa 8 mục từ đối chiếu
const COMPARE_PALETTE = Object.freeze([
  { border: '#1e3a5f', bg: 'rgba(30, 58, 95, 0.78)' },
  { border: '#8b2635', bg: 'rgba(139, 38, 53, 0.78)' },
  { border: '#2e6f40', bg: 'rgba(46, 111, 64, 0.78)' },
  { border: '#b45309', bg: 'rgba(180, 83, 9, 0.78)' },
  { border: '#5b3e96', bg: 'rgba(91, 62, 150, 0.78)' },
  { border: '#0f766e', bg: 'rgba(15, 118, 110, 0.78)' },
  { border: '#9f1239', bg: 'rgba(159, 18, 57, 0.78)' },
  { border: '#475569', bg: 'rgba(71, 85, 105, 0.78)' },
]);

function destroyCompareCharts() {
  if (compareDomainChart) {
    compareDomainChart.destroy();
    compareDomainChart = null;
  }
  if (compareYearlyChart) {
    compareYearlyChart.destroy();
    compareYearlyChart = null;
  }
}

// ============================================================================
// 2. KHUNG 3: SO SÁNH NHIỀU TỪ VỰNG (TỐI ĐA 8 TỪ)
// ============================================================================

function renderPinnedChips(compareList, callbacks) {
  const container = document.getElementById('compare-pinned-chips');
  if (!container) return;

  if (!Array.isArray(compareList) || compareList.length === 0) {
    container.innerHTML =
      '<span class="small text-body-secondary">Chưa chọn từ nào để so sánh. Hãy bấm nút <strong>+</strong> ở bảng tần suất.</span>';
    return;
  }

  container.innerHTML = compareList
    .map((item, idx) => {
      const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length].border;
      const profileHref = buildProfileUrl(item.word, item.mode, item.pos);
      return `
        <span class="badge text-bg-light border d-inline-flex align-items-center gap-2 py-1 px-2 text-body fw-normal">
          <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${color};"></span>
          <a href="${escapeHtml(profileHref)}" class="text-decoration-none text-body fw-semibold cmp-chip-open"
             data-idx="${idx}">${escapeHtml(item.label)}</a>
          <button type="button" class="btn-close" style="font-size:0.65rem;"
                  aria-label="Xóa ${escapeHtml(item.label)}" data-cid="${escapeHtml(item.id)}"></button>
        </span>`;
    })
    .join('');

  container.querySelectorAll('a.cmp-chip-open').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (!shouldHandleClientNavigation(e)) return;
      e.preventDefault();
      const idx = Number(link.getAttribute('data-idx'));
      const target = compareList[idx];
      if (target) {
        callbacks.onOpenProfile?.(target.word, target.mode, target.pos);
      }
    });
  });

  container.querySelectorAll('button.btn-close[data-cid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.getAttribute('data-cid');
      if (cid) {
        callbacks.onRemoveCompare?.(cid);
      }
    });
  });
}

function renderCompareMetricsTable(entries, meta) {
  const tableEl = document.getElementById('compare-metrics-table');
  if (!tableEl) return;

  const thead = tableEl.querySelector('thead');
  const tbody = tableEl.querySelector('tbody');
  if (!thead || !tbody) return;

  // Hàng tiêu đề: Tên các từ đang đối chiếu
  const headCells = entries.map((ent, idx) => {
    const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length].border;
    return `
      <th class="text-end" style="min-width:130px;border-top:3px solid ${color};">
        <div class="fw-bold">${escapeHtml(ent.item.word)}</div>
        <div class="small fw-normal text-body-secondary">
          ${ent.item.mode === 'merged' ? 'Gộp POS' : escapeHtml(ent.item.pos || '—')}
        </div>
      </th>`;
  });

  thead.innerHTML = `
    <tr>
      <th style="min-width:190px;">Chỉ số thống kê</th>
      ${headCells.join('')}
    </tr>`;

  // Lọc danh sách chỉ số hiển thị trong bảng so sánh từ meta.metrics_schema
  const compareSpecs = (meta?.metrics_schema || []).filter(
    (s) =>
      Array.isArray(s.views) &&
      s.views.includes('compare') &&
      s.key !== 'rank' &&
      s.key !== 'word'
  );

  const mergedExcludedKeys = new Set(['doc_count', 'logic_unit_count', 'tf_per_doc']);

  const rowsHtml = compareSpecs.map((spec) => {
    const rawValues = entries.map((ent) => {
      const p = ent.profile;
      if (!p) return null;
      if (p.merge_pos && mergedExcludedKeys.has(spec.key)) {
        return null;
      }
      if (spec.key === 'pos') {
        return p.merge_pos ? '—' : p.pos_label;
      }
      if (spec.key === 'pos_list') {
        return p.merge_pos ? p.pos_list : p.pos_label;
      }
      return p[spec.key] ?? null;
    });

    // Tìm giá trị lớn nhất để nhấn mạnh trực quan nếu chỉ số có tính chất cao hơn là tốt hơn
    let maxVal = -Infinity;
    if (spec.higher_is_better === true) {
      for (let i = 0; i < rawValues.length; i += 1) {
        const num = Number(rawValues[i]);
        if (rawValues[i] !== null && rawValues[i] !== undefined && !Number.isNaN(num)) {
          if (num > maxVal) maxVal = num;
        }
      }
    }

    const valueCells = rawValues.map((val) => {
      const isNumeric =
        ['int', 'float1', 'float2', 'float4', 'pct1', 'lift'].includes(spec.format_type);
      const numVal = Number(val);
      const isWinner =
        spec.higher_is_better === true &&
        entries.length > 1 &&
        val !== null &&
        val !== undefined &&
        !Number.isNaN(numVal) &&
        numVal === maxVal &&
        maxVal > 0;

      const alignCls = isNumeric ? 'text-end num-col' : 'text-end';
      const highlightCls = isWinner ? 'fw-bold table-active' : '';
      return `<td class="${alignCls} ${highlightCls}">${formatMetricBySpec(val, spec, meta)}</td>`;
    });

    return `
      <tr>
        <td title="${escapeHtml(spec.description || '')}">
          <span class="fw-medium">${escapeHtml(spec.detail_label || spec.table_header || spec.key)}</span>
        </td>
        ${valueCells.join('')}
      </tr>`;
  });

  tbody.innerHTML = rowsHtml.join('');
}

function renderCompareDomainChart(entries, meta) {
  const canvas = document.getElementById('chart-compare-domains');
  if (!canvas || typeof Chart === 'undefined') return;

  const domains = (meta?.domains || []).filter((d) => Number(d.id) >= 1 && Number(d.id) <= 8);
  const labels = domains.map((d) => `${d.id}. ${d.name}`);

  const datasets = entries.map((ent, idx) => {
    const palette = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
    const bd = ent.profile?.domain_breakdown || [];
    const byId = new Map(bd.map((row) => [Number(row.domain_id), Number(row.pmw || 0)]));
    const data = domains.map((d) => byId.get(Number(d.id)) ?? 0);

    return {
      label: ent.item.label,
      data,
      backgroundColor: palette.bg,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 2,
    };
  });

  compareDomainChart = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatNumberVi(ctx.parsed.y, 2)} PMW`,
          },
        },
      },
      scales: {
        x: {
          ticks: { maxRotation: 25, autoSkip: false },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: 'PMW thực' },
        },
      },
    },
  });
}

function renderCompareYearlyChart(entries) {
  const canvas = document.getElementById('chart-compare-yearly');
  if (!canvas || typeof Chart === 'undefined') return;

  // Hợp nhất trục năm của tất cả các từ đang đối chiếu (từ năm 2000 trở đi)
  const yearSet = new Set();
  entries.forEach((ent) => {
    const years = ent.profile?.time_series_by_domain?.['0']?.years || [];
    years.forEach((y) => {
      const yr = Number(y);
      if (yr >= 2000) yearSet.add(yr);
    });
  });

  const sortedYears = [...yearSet].sort((a, b) => a - b);
  const labels = sortedYears.map(String);

  const datasets = entries.map((ent, idx) => {
    const palette = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
    const ts = ent.profile?.time_series_by_domain?.['0'] || { years: [], pmws: [] };
    const yearToPmw = new Map();
    (ts.years || []).forEach((yr, i) => {
      yearToPmw.set(Number(yr), Number(ts.pmws?.[i] ?? 0));
    });

    const data = sortedYears.map((yr) => (yearToPmw.has(yr) ? yearToPmw.get(yr) : null));

    return {
      label: ent.item.label,
      data,
      borderColor: palette.border,
      backgroundColor: palette.border,
      borderWidth: 2,
      pointRadius: sortedYears.length > 45 ? 1.5 : 3,
      pointHoverRadius: 5,
      spanGaps: true,
      tension: 0.15,
      fill: false,
    };
  });

  compareYearlyChart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            title: (items) => `Năm ${items[0]?.label || ''}`,
            label: (ctx) =>
              ctx.parsed.y === null
                ? `${ctx.dataset.label}: Không có dữ liệu`
                : `${ctx.dataset.label}: ${formatNumberVi(ctx.parsed.y, 2)} PMW`,
          },
        },
      },
      scales: {
        x: {
          ticks: {
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 14,
          },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: 'PMW' },
        },
      },
    },
  });
}

/**
 * Dựng toàn bộ khung So sánh nhiều từ vựng (Khung 3).
 * @param {object} appState
 * @param {object} callbacks { loadWordProfileData, onRemoveCompare, onOpenProfile }
 */
export async function renderCompareView(appState, callbacks = {}) {
  const token = ++compareRenderToken;
  const compareList = appState.compareList || [];
  const emptyEl = document.getElementById('compare-empty-state');
  const contentEl = document.getElementById('compare-content');

  renderPinnedChips(compareList, callbacks);

  if (compareList.length === 0) {
    destroyCompareCharts();
    emptyEl?.classList.remove('d-none');
    if (emptyEl) {
      emptyEl.textContent =
        'Chọn tối đa 8 từ từ bảng tần suất hoặc trang chi tiết từ để đối chiếu chỉ số tổng hợp, phân bố 8 miền và diễn biến theo năm.';
    }
    contentEl?.classList.add('d-none');
    return;
  }

  emptyEl?.classList.remove('d-none');
  if (emptyEl) {
    emptyEl.innerHTML =
      '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Đang tải dữ liệu đối chiếu...';
  }
  contentEl?.classList.add('d-none');

  const hideNpFw = Boolean(appState.filters?.hideNpFw);

  try {
    const loadedEntries = await Promise.all(
      compareList.map(async (item) => {
        const res = await callbacks.loadWordProfileData(item.word, item.mode, item.pos);
        const rawProfile = res?.profile || null;
        let profile = rawProfile;
        let hiddenByNpFw = false;

        if (rawProfile && rawProfile.merge_pos && hideNpFw) {
          if (rawProfile.merged_only_nf) {
            profile = null;
            hiddenByNpFw = true;
          } else if (rawProfile.merged_no_nf) {
            profile = rawProfile.merged_no_nf;
          }
        }

        return {
          item,
          profile,
          hiddenByNpFw,
        };
      })
    );

    if (token !== compareRenderToken) return;

    const validEntries = loadedEntries.filter((e) => e.profile !== null);
    const hiddenOnlyNfCount = loadedEntries.filter((e) => e.hiddenByNpFw).length;
    destroyCompareCharts();

    if (validEntries.length === 0) {
      emptyEl?.classList.remove('d-none');
      if (emptyEl) {
        emptyEl.textContent =
          hiddenOnlyNfCount > 0
            ? 'Các mục từ đã chọn chỉ gồm danh từ riêng (Np) và/hoặc từ ngoại ngữ (FW) nên đang bị ẩn theo bộ lọc hiện tại.'
            : 'Không tải được hồ sơ chi tiết cho các mục từ đã chọn.';
      }
      contentEl?.classList.add('d-none');
      return;
    }

    if (hiddenOnlyNfCount > 0 && emptyEl) {
      emptyEl.classList.remove('d-none');
      emptyEl.textContent = `Đã ẩn ${hiddenOnlyNfCount} mục từ chỉ gồm danh từ riêng (Np) và/hoặc từ ngoại ngữ (FW) theo bộ lọc hiện tại.`;
    } else {
      emptyEl?.classList.add('d-none');
    }
    contentEl?.classList.remove('d-none');

    renderCompareMetricsTable(validEntries, appState.meta);
    renderCompareDomainChart(validEntries, appState.meta);
    renderCompareYearlyChart(validEntries);
  } catch (err) {
    if (token !== compareRenderToken) return;
    destroyCompareCharts();
    emptyEl?.classList.remove('d-none');
    if (emptyEl) {
      emptyEl.textContent = `Lỗi khi tải dữ liệu so sánh: ${err.message}`;
    }
    contentEl?.classList.add('d-none');
  }
}

// ============================================================================
// 3. KHUNG 4: THÔNG TIN NGỮ LIỆU & CHÚ GIẢI CHỈ SỐ
// ============================================================================

function renderAboutDomainsTable(meta) {
  const tbody = document.querySelector('#about-domains-table tbody');
  if (!tbody) return;

  const corpus = meta?.corpus || {};
  const domains = Array.isArray(corpus.domains) ? corpus.domains : [];
  const totalTok = Number(corpus.global_tokens || 0);
  const totalDocs = Number(corpus.global_docs || 0);
  const avgOverall = totalDocs > 0 ? totalTok / totalDocs : 0;

  const rows = domains.map(
    (d) => `
    <tr>
      <td class="num-col">${escapeHtml(d.id)}</td>
      <td class="fw-medium">${escapeHtml(d.name)}</td>
      <td class="text-end num-col">${formatNumberVi(d.tokens, 0)}</td>
      <td class="text-end num-col">${formatNumberVi(d.docs, 0)}</td>
      <td class="text-end num-col">${formatNumberVi(d.avg_tokens_per_doc, 2)}</td>
    </tr>`
  );

  rows.push(`
    <tr class="table-light fw-bold">
      <td>—</td>
      <td>Toàn bộ ngữ liệu (8 miền)</td>
      <td class="text-end num-col">${formatNumberVi(totalTok, 0)}</td>
      <td class="text-end num-col">${formatNumberVi(totalDocs, 0)}</td>
      <td class="text-end num-col">${formatNumberVi(avgOverall, 2)}</td>
    </tr>`);

  tbody.innerHTML = rows.join('');
}

function renderAboutYearlyChart(meta) {
  const canvas = document.getElementById('chart-about-yearly');
  const notesEl = document.getElementById('about-corpus-notes');
  if (!canvas || typeof Chart === 'undefined') return;

  const corpus = meta?.corpus || {};
  const yearly = (Array.isArray(corpus.yearly) ? corpus.yearly : []).filter(
    (y) => Number(y.year) >= 2000
  );
  const thinThreshold = Number(corpus.thin_year_token_threshold || 20000000);

  if (aboutYearlyChart) {
    aboutYearlyChart.destroy();
    aboutYearlyChart = null;
  }

  const labels = yearly.map((y) => String(y.year));
  const tokens = yearly.map((y) => Number(y.tokens || 0));
  const bgColors = yearly.map((y) =>
    y.is_thin ? 'rgba(108, 117, 125, 0.45)' : 'rgba(30, 58, 95, 0.8)'
  );

  aboutYearlyChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Số từ tố (Token)',
          data: tokens,
          backgroundColor: bgColors,
          borderWidth: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const entry = yearly[idx];
              const thinTag = entry?.is_thin ? ' [Mẫu mỏng]' : '';
              return `Năm ${entry?.year}${thinTag}`;
            },
            label: (ctx) => {
              const entry = yearly[ctx.dataIndex];
              return [
                `Số từ tố: ${formatNumberVi(entry?.tokens, 0)}`,
                `Số tài liệu: ${formatNumberVi(entry?.docs, 0)}`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 15,
          },
        },
        y: {
          beginAtZero: true,
          ticks: {
            callback: (val) => {
              const num = Number(val);
              if (num >= 1e9) return `${(num / 1e9).toFixed(1)} tỷ`;
              if (num >= 1e6) return `${Math.round(num / 1e6)} tr`;
              return formatNumberVi(num, 0);
            },
          },
        },
      },
    },
  });

  if (notesEl) {
    const undatedTok = formatNumberVi(corpus.undated_tokens, 0);
    const undatedDoc = formatNumberVi(corpus.undated_docs, 0);
    const thinM = (thinThreshold / 1e6).toLocaleString('vi-VN');
    notesEl.innerHTML =
      `Cột màu nhạt biểu thị các năm có dung lượng mẫu dưới <strong>${thinM} triệu từ tố</strong>. ` +
      `Ngoài trục năm trên, ngữ liệu còn có <strong>${undatedTok} từ tố</strong> (${undatedDoc} tài liệu) không xác định năm xuất bản.`;
  }
}

function renderAboutMetricsGuide(meta) {
  const container = document.getElementById('about-metrics-guide');
  if (!container) return;

  const schema = Array.isArray(meta?.metrics_schema) ? meta.metrics_schema : [];
  const legend = Array.isArray(meta?.flag_legend) ? meta.flag_legend : [];
  const posTags = Array.isArray(meta?.pos_tags) ? meta.pos_tags : [];
  const counts = meta?.lexicon_counts || {};
  const project = meta?.project || {};

  const metricsRows = schema
    .map(
      (s) => `
      <tr>
        <td class="fw-semibold text-nowrap">${escapeHtml(s.detail_label || s.table_header || s.key)}</td>
        <td><code>${escapeHtml(s.key)}</code></td>
        <td>${escapeHtml(s.description || '')}</td>
      </tr>`
    )
    .join('');

  const legendRows = legend
    .map(
      (f) => `
        <tr>
          <td>${renderSingleFlagBadge(f)}</td>
          <td>${escapeHtml(f.description || '')}</td>
        </tr>`
    )
    .join('');

  const posRows = posTags
    .map(
      (p) => `
        <tr>
          <td class="text-nowrap"><span class="badge text-bg-light border text-body fw-medium">${escapeHtml(p.code)}</span></td>
          <td class="fw-medium text-nowrap">${escapeHtml(p.name || p.code)}</td>
          <td class="text-nowrap text-body-secondary">${escapeHtml(p.group || '')}</td>
          <td>${escapeHtml(p.description || '')}</td>
        </tr>`
    )
    .join('');

  container.innerHTML = `
    <p class="mb-3">
      <strong>${escapeHtml(project.title || 'VanhFreq8D')}</strong> (${escapeHtml(project.slug || 'vanhfreq8d')})
      · Phiên bản dữ liệu: <code>${escapeHtml(project.version || '')}</code>
      · Kết xuất lúc: <code>${escapeHtml(project.generated_at || '')}</code>
      · Quy mô bảng từ vựng: <strong>${formatNumberVi(counts.split_standard, 0)}</strong> mục từ chuẩn (Tách POS)
      và <strong>${formatNumberVi(counts.merged_standard, 0)}</strong> mục từ chuẩn (Gộp POS).
    </p>

    <div class="row g-3">
      <div class="col-12 col-lg-7">
        <h6 class="fw-semibold mb-2">Hệ thống chỉ số thống kê</h6>
        <div class="table-responsive border rounded">
          <table class="table table-striped table-hover align-middle mb-0">
            <thead>
              <tr>
                <th>Tên hiển thị</th>
                <th>Mã chỉ số</th>
                <th>Ý nghĩa và cách tính</th>
              </tr>
            </thead>
            <tbody class="table-group-divider">${metricsRows}</tbody>
          </table>
        </div>
      </div>

      <div class="col-12 col-lg-5">
        <h6 class="fw-semibold mb-2">Danh mục nhãn phân loại từ vựng</h6>
        <div class="table-responsive border rounded mb-3">
          <table class="table table-striped table-hover align-middle mb-0">
            <thead>
              <tr>
                <th style="width:180px;">Nhãn hiển thị</th>
                <th>Mô tả nguồn đối chiếu</th>
              </tr>
            </thead>
            <tbody class="table-group-divider">${legendRows}</tbody>
          </table>
        </div>

        <h6 class="fw-semibold mb-2">Hệ thống nhãn từ loại (POS)</h6>
        <div class="table-responsive border rounded">
          <table class="table table-striped table-hover align-middle mb-0">
            <thead>
              <tr>
                <th style="width:68px;">Mã</th>
                <th>Tên gọi</th>
                <th>Nhóm</th>
                <th>Mô tả</th>
              </tr>
            </thead>
            <tbody class="table-group-divider">${posRows}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

/**
 * Dựng toàn bộ khung Thông tin ngữ liệu & Chú giải (Khung 4).
 * @param {object} appState
 */
export function renderAboutView(appState) {
  const meta = appState?.meta;
  if (!meta) return;

  renderAboutDomainsTable(meta);
  renderAboutYearlyChart(meta);
  renderAboutMetricsGuide(meta);
}