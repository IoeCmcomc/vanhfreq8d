/**
 * web/cong-cu/phan-tich-tu-vung-trong-van-ban/js/text_lexical_analyze_tool.js
 * Tầng điều khiển giao diện cho công cụ "Phân tích từ vựng trong văn bản":
 *  - Nạp lại chân trang dùng chung từ data-footer-src
 *  - Dòng trạng thái cố định chiều cao chống giật giao diện
 *  - Quản lý chế độ Cơ bản / Chuyên sâu & ẩn/hiện các khối thống kê (localStorage)
 *  - Bảng tổng hợp theo ngưỡng tích hợp thanh tỷ trọng, biểu đồ nghiêng miền 7 thanh ngang xếp chồng
 *  - Bộ lọc đa ngưỡng (multi-select) đồng bộ văn bản tô màu, bảng từ vựng và xuất CSV
 */

import { renderCompactFlagCellHtml } from '../../../assets/js/common.js';
import {
  buildMainProfileHref,
  destroyChart,
  escapeHtml,
  formatNumberVi,
  getSeriesColor,
  renderPagination,
} from '../../../assets/js/ui_utils.js';

// ============================================================================
// 1. HẰNG SỐ & TRẠNG THÁI GIAO DIỆN
// ============================================================================

const UI_MODE_STORAGE_KEY = 'vanhfreq8d_text_analyzer_ui_mode';
const PANELS_STORAGE_KEY = 'vanhfreq8d_text_analyzer_panels';
const DATA_BASE_URL = '../../../data/';
const ROOT_PREFIX = '../../';
const PAGE_SIZE = 20;

const state = {
  worker: null,
  meta: null,
  result: null,
  wordByKey: new Map(),
  dictReady: false,
  isAnalyzing: false,

  // Bộ lọc đa ngưỡng (Set rỗng = hiển thị tất cả ngưỡng)
  activeBandFilters: new Set(),
  searchQuery: '',
  sortKey: 'cnt',
  sortDir: 'desc',
  currentPage: 1,

  // Trạng thái ẩn/hiện các khối thống kê
  panels: {
    kpi: true,
    bands: true,
    domain: true,
  },

  domainChart: null,
};

const dom = {};

// ============================================================================
// 2. KHỞI TẠO DOM, DÒNG TRẠNG THÁI CỐ ĐỊNH & NẠP CHÂN TRANG
// ============================================================================

function cacheDom() {
  dom.root = document.getElementById('analyzer-root');
  dom.uiModeBasic = document.getElementById('ui-mode-basic');
  dom.uiModeAdvanced = document.getElementById('ui-mode-advanced');

  dom.inputText = document.getElementById('input-text');
  dom.btnClearText = document.getElementById('btn-clear-text');
  dom.optGrouping = document.getElementById('opt-grouping');
  dom.optRankMetricWrap = document.getElementById('opt-rank-metric-wrap');
  dom.optRankMetric = document.getElementById('opt-rank-metric');
  dom.optDomain = document.getElementById('opt-domain');
  dom.optHideNpFw = document.getElementById('opt-hide-np-fw');
  dom.optPresegmented = document.getElementById('opt-presegmented');
  dom.btnAnalyze = document.getElementById('btn-analyze');
  dom.btnExportCsv = document.getElementById('btn-export-csv');
  dom.inputLiveStats = document.getElementById('input-live-stats');

  // Dòng trạng thái cố định chiều cao
  dom.inlineStatus = document.getElementById('inline-status');
  dom.inlineStatusSpinner = document.getElementById('inline-status-spinner');
  dom.inlineStatusText = document.getElementById('inline-status-text');

  dom.emptyResultState = document.getElementById('empty-result-state');
  dom.resultSection = document.getElementById('result-section');

  // Thanh bật/tắt khối thống kê
  dom.togglePanelKpi = document.getElementById('toggle-panel-kpi');
  dom.togglePanelBands = document.getElementById('toggle-panel-bands');
  dom.togglePanelDomain = document.getElementById('toggle-panel-domain');
  dom.btnToggleAllStats = document.getElementById('btn-toggle-all-stats');
  dom.panelKpi = document.getElementById('panel-kpi');
  dom.panelBands = document.getElementById('panel-bands');
  dom.panelDomain = document.getElementById('panel-domain');

  // KPIs
  dom.kpiTokens = document.getElementById('kpi-tokens');
  dom.kpiTypes = document.getElementById('kpi-types');
  dom.kpiTtr = document.getElementById('kpi-ttr');
  dom.kpiCov3k = document.getElementById('kpi-cov-3k');
  dom.kpiInDict = document.getElementById('kpi-in-dict');
  dom.kpiOov = document.getElementById('kpi-oov');
  dom.kpiMattr = document.getElementById('kpi-mattr');
  dom.kpiGuiraud = document.getElementById('kpi-guiraud');
  dom.kpiSentLen = document.getElementById('kpi-sent-len');
  dom.kpiMultiSyl = document.getElementById('kpi-multi-syl');
  dom.kpiAvgZipf = document.getElementById('kpi-avg-zipf');
  dom.kpiTopDomain = document.getElementById('kpi-top-domain');

  // Bảng tổng hợp theo ngưỡng & biểu đồ nghiêng miền
  dom.bandSummaryTbody = document.querySelector('#band-summary-table tbody');
  dom.domainCanvas = document.getElementById('chart-domain-profile');

  // Văn bản tô màu
  dom.highlightFilterLabel = document.getElementById('highlight-filter-label');
  dom.bandLegendChips = document.getElementById('band-legend-chips');
  dom.annotatedOutput = document.getElementById('annotated-text-output');
  dom.tokenInspectorBar = document.getElementById('token-inspector-bar');

  // Bảng danh sách từ & dropdown đa ngưỡng
  dom.wordTableSearch = document.getElementById('word-table-search');
  dom.wordTableBandBtn = document.getElementById('word-table-band-dropdown-btn');
  dom.wordTableBandMenu = document.getElementById('word-table-band-menu');
  dom.btnClearBandFilter = document.getElementById('btn-clear-band-filter');
  dom.wordListTable = document.getElementById('word-list-table');
  dom.wordListTbody = dom.wordListTable?.querySelector('tbody');
}

function setInlineStatus(message, { busy = false, isError = false } = {}) {
  if (dom.inlineStatusText) {
    dom.inlineStatusText.textContent = message;
  }
  if (dom.inlineStatusSpinner) {
    dom.inlineStatusSpinner.classList.toggle('d-none', !busy);
  }
  if (dom.inlineStatus) {
    dom.inlineStatus.classList.toggle('text-danger', isError);
    dom.inlineStatus.classList.toggle('text-body-secondary', !isError);
  }
}

async function loadSharedFooter() {
  const footerEl = document.getElementById('site-footer');
  const src = footerEl?.getAttribute('data-footer-src');
  if (!footerEl || !src) return;

  try {
    const resp = await fetch(src);
    if (!resp.ok) return;
    const html = await resp.text();
    if (html && html.trim()) {
      footerEl.innerHTML = html;
      footerEl.removeAttribute('data-footer-default');
    }
  } catch {
    // Giữ nguyên chân trang mặc định khi mở cục bộ hoặc lỗi mạng
  }
}

// ============================================================================
// 3. QUẢN LÝ CHẾ ĐỘ CƠ BẢN / CHUYÊN SÂU & ẨN/HIỆN THỐNG KÊ
// ============================================================================

function syncRankMetricVisibility() {
  if (!dom.optRankMetricWrap || !dom.optGrouping) return;
  const isRank = dom.optGrouping.value === 'rank';
  dom.optRankMetricWrap.classList.toggle('invisible', !isRank);
}

function applyUiMode(mode) {
  const safeMode = mode === 'advanced' ? 'advanced' : 'basic';
  if (dom.root) {
    dom.root.setAttribute('data-ui-mode', safeMode);
  }
  if (dom.uiModeBasic) dom.uiModeBasic.checked = safeMode === 'basic';
  if (dom.uiModeAdvanced) dom.uiModeAdvanced.checked = safeMode === 'advanced';

  if (safeMode === 'basic' && dom.optGrouping) {
    const v = dom.optGrouping.value;
    if (v === 'zipf' || v === 'usage') {
      dom.optGrouping.value = 'rank';
    }
  }
  syncRankMetricVisibility();

  try {
    localStorage.setItem(UI_MODE_STORAGE_KEY, safeMode);
  } catch {
    // Bỏ qua nếu localStorage bị chặn
  }

  applyPanelVisibility();
  if (safeMode === 'advanced' && state.panels.domain && state.result) {
    requestAnimationFrame(() => {
      renderDomainProfileChart(state.result.domainProfileByBand);
    });
  }
}

function restoreUiMode() {
  let saved = 'basic';
  try {
    saved = localStorage.getItem(UI_MODE_STORAGE_KEY) || 'basic';
  } catch {
    saved = 'basic';
  }
  applyUiMode(saved);
}

function savePanelsState() {
  try {
    localStorage.setItem(PANELS_STORAGE_KEY, JSON.stringify(state.panels));
  } catch {
    // Bỏ qua nếu localStorage bị chặn
  }
}

function restorePanelsState() {
  try {
    const raw = localStorage.getItem(PANELS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state.panels.kpi = parsed.kpi !== false;
      state.panels.bands = parsed.bands !== false;
      state.panels.domain = parsed.domain !== false;
    }
  } catch {
    // Dùng mặc định hiển thị tất cả
  }
  applyPanelVisibility();
}

function applyPanelVisibility() {
  if (dom.togglePanelKpi) dom.togglePanelKpi.checked = state.panels.kpi;
  if (dom.togglePanelBands) dom.togglePanelBands.checked = state.panels.bands;
  if (dom.togglePanelDomain) dom.togglePanelDomain.checked = state.panels.domain;

  dom.panelKpi?.classList.toggle('d-none', !state.panels.kpi);
  dom.panelBands?.classList.toggle('d-none', !state.panels.bands);
  dom.panelDomain?.classList.toggle('d-none', !state.panels.domain);

  const isAdv = dom.root?.getAttribute('data-ui-mode') === 'advanced';
  const anyVisible = state.panels.kpi || state.panels.bands || (isAdv && state.panels.domain);
  if (dom.btnToggleAllStats) {
    dom.btnToggleAllStats.textContent = anyVisible
      ? 'Thu gọn tất cả thống kê'
      : 'Hiện tất cả thống kê';
  }
}

// ============================================================================
// 4. WEB WORKER & NẠP SIÊU DỮ LIỆU
// ============================================================================

function initWorker() {
  const workerUrl = new URL('./text_lexical_analyze_worker.js', import.meta.url);
  state.worker = new Worker(workerUrl, { type: 'module' });

  state.worker.onmessage = (event) => {
    const { type, meta, result, message } = event.data || {};

    if (type === 'INIT_DONE') {
      state.meta = meta;
      populateDomainOptions(meta);
      setInlineStatus('Siêu dữ liệu đã sẵn sàng. Chỉ mục từ vựng sẽ được tải khi bấm Phân tích.');
      return;
    }

    if (type === 'PROGRESS') {
      setInlineStatus(message || 'Đang xử lý...', { busy: true });
      return;
    }

    if (type === 'ANALYZE_DONE') {
      state.isAnalyzing = false;
      state.dictReady = true;
      setAnalyzeBusy(false);
      setInlineStatus(
        `Hoàn tất: ${formatNumberVi(result.kpis?.totalTokens, 0)} lượt từ · ${formatNumberVi(result.kpis?.totalTypes, 0)} từ vựng.`
      );
      handleAnalysisResult(result);
      return;
    }

    if (type === 'ERROR') {
      state.isAnalyzing = false;
      setAnalyzeBusy(false);
      setInlineStatus(message || 'Không thể hoàn tất phân tích văn bản.', { isError: true });
    }
  };

  state.worker.onerror = (err) => {
    state.isAnalyzing = false;
    setAnalyzeBusy(false);
    setInlineStatus(`Lỗi Web Worker: ${err.message || 'Không xác định'}`, { isError: true });
  };

  setInlineStatus('Đang nạp siêu dữ liệu VanhFreq8D...', { busy: true });
  state.worker.postMessage({
    type: 'INIT',
    dataBaseUrl: DATA_BASE_URL,
  });
}

function populateDomainOptions(meta) {
  if (!dom.optDomain || !Array.isArray(meta?.domains)) return;
  const current = dom.optDomain.value || '0';
  const optionsHtml = ['<option value="0">0 – Toàn ngữ liệu (8 miền)</option>'];
  meta.domains.forEach((d) => {
    optionsHtml.push(`<option value="${escapeHtml(d.id)}">${escapeHtml(d.id)} – ${escapeHtml(d.name)}</option>`);
  });
  dom.optDomain.innerHTML = optionsHtml.join('');
  dom.optDomain.value = current;
}

function setAnalyzeBusy(busy) {
  if (!dom.btnAnalyze) return;
  dom.btnAnalyze.disabled = busy;
  dom.btnAnalyze.innerHTML = busy
    ? '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Đang phân tích...'
    : '<i class="bi bi-play-fill me-1"></i>Phân tích văn bản';
}

function runAnalysis() {
  const text = dom.inputText?.value || '';
  if (!text.trim()) {
    dom.inputText?.focus();
    return;
  }
  if (!state.worker || state.isAnalyzing) return;

  state.isAnalyzing = true;
  setAnalyzeBusy(true);
  setInlineStatus(
    state.dictReady ? 'Đang tách từ và tính toán chỉ số...' : 'Đang tải chỉ mục từ vựng VanhFreq8D...',
    { busy: true }
  );

  state.worker.postMessage({
    type: 'ANALYZE',
    dataBaseUrl: DATA_BASE_URL,
    payload: {
      text,
      grouping: dom.optGrouping?.value || 'rank',
      rankMetric: dom.optRankMetric?.value || 'u',
      domainId: Number(dom.optDomain?.value || 0),
      hideNpFw: Boolean(dom.optHideNpFw?.checked),
      presegmented: Boolean(dom.optPresegmented?.checked),
    },
  });
}

// ============================================================================
// 5. HIỂN THỊ KẾT QUẢ PHÂN TÍCH
// ============================================================================

function updateInputLiveStats() {
  const text = dom.inputText?.value || '';
  const charCount = text.length;
  const sylEst = text.trim() ? text.trim().split(/\s+/).length : 0;
  if (dom.inputLiveStats) {
    dom.inputLiveStats.textContent = `${formatNumberVi(charCount, 0)} ký tự · ${formatNumberVi(sylEst, 0)} âm tiết ước tính`;
  }
}

function handleAnalysisResult(result) {
  state.result = result;
  state.wordByKey = new Map();
  (result.wordList || []).forEach((item) => {
    state.wordByKey.set(item.key, item);
  });

  state.activeBandFilters.clear();
  state.searchQuery = '';
  state.sortKey = 'cnt';
  state.sortDir = 'desc';
  state.currentPage = 1;

  if (dom.wordTableSearch) dom.wordTableSearch.value = '';
  if (dom.emptyResultState) dom.emptyResultState.classList.add('d-none');
  if (dom.resultSection) dom.resultSection.classList.remove('d-none');
  if (dom.btnExportCsv) dom.btnExportCsv.disabled = (result.wordList?.length || 0) === 0;

  renderKpis(result.kpis);
  renderBandMultiMenu(result.bandSummary);
  renderDomainProfileChart(result.domainProfileByBand);
  renderAnnotatedText(result.annotatedSegments, result.annotatedTruncated);
  updateBandFilterIndicators();
  renderWordTable();
}

function renderKpis(kpis = {}) {
  const pct = (v) => (v !== null && v !== undefined ? `${formatNumberVi(v, 1)}%` : '–');

  if (dom.kpiTokens) dom.kpiTokens.textContent = formatNumberVi(kpis.totalTokens, 0);
  if (dom.kpiTypes) dom.kpiTypes.textContent = formatNumberVi(kpis.totalTypes, 0);
  if (dom.kpiTtr) dom.kpiTtr.textContent = kpis.ttr !== null ? formatNumberVi(kpis.ttr, 3) : '–';
  if (dom.kpiCov3k) dom.kpiCov3k.textContent = pct(kpis.cov3kPct);
  if (dom.kpiInDict) dom.kpiInDict.textContent = pct(kpis.inDictPct);
  if (dom.kpiOov) {
    dom.kpiOov.textContent = formatNumberVi(kpis.oovTokens, 0);
    dom.kpiOov.title = `${formatNumberVi(kpis.oovTypes, 0)} từ vựng ngoài từ điển`;
  }

  if (dom.kpiMattr) dom.kpiMattr.textContent = kpis.mattr100 !== null ? formatNumberVi(kpis.mattr100, 3) : '–';
  if (dom.kpiGuiraud) dom.kpiGuiraud.textContent = kpis.guiraudR !== null ? formatNumberVi(kpis.guiraudR, 2) : '–';
  if (dom.kpiSentLen) dom.kpiSentLen.textContent = kpis.avgSentLen !== null ? formatNumberVi(kpis.avgSentLen, 1) : '–';
  if (dom.kpiMultiSyl) dom.kpiMultiSyl.textContent = pct(kpis.multiSylPct);
  if (dom.kpiAvgZipf) dom.kpiAvgZipf.textContent = kpis.avgZipf !== null ? formatNumberVi(kpis.avgZipf, 2) : '–';
  if (dom.kpiTopDomain) {
    dom.kpiTopDomain.textContent = kpis.topDomainName || '–';
    dom.kpiTopDomain.title = kpis.topDomainName || '';
  }
}

function renderBandSummaryTable(bandSummary = []) {
  if (!dom.bandSummaryTbody) return;
  dom.bandSummaryTbody.innerHTML = bandSummary
    .map((b) => {
      const isSelected = state.activeBandFilters.has(b.id);
      const activeCls = isSelected ? 'table-primary' : '';
      const tokWidth = Math.min(100, Math.max(0, b.tokenPct)).toFixed(1);
      const typWidth = Math.min(100, Math.max(0, b.typePct)).toFixed(1);
      return `
        <tr class="${activeCls}" data-band-id="${escapeHtml(b.id)}" style="cursor:pointer;">
          <td>
            <span class="band-swatch me-1" style="background-color:${escapeHtml(b.color)};"></span>
            ${escapeHtml(b.label)}
          </td>
          <td class="text-end num-col">${formatNumberVi(b.tokens, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(b.tokenPct, 1)}%</td>
          <td class="text-end num-col">${formatNumberVi(b.types, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(b.typePct, 1)}%</td>
          <td>
            <div class="band-bar-stack" title="% lượt từ: ${formatNumberVi(b.tokenPct, 1)}% · % từ vựng: ${formatNumberVi(b.typePct, 1)}%">
              <div class="band-bar-track">
                <div class="band-bar-fill" style="width:${tokWidth}%; background-color:${escapeHtml(b.color)};"></div>
              </div>
              <div class="band-bar-track">
                <div class="band-bar-fill" style="width:${typWidth}%; background-color:${escapeHtml(b.color)}66;"></div>
              </div>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  dom.bandSummaryTbody.querySelectorAll('tr[data-band-id]').forEach((tr) => {
    tr.addEventListener('click', () => {
      toggleBandFilter(tr.getAttribute('data-band-id'));
    });
  });
}

function renderBandLegendChips(bandSummary = []) {
  if (!dom.bandLegendChips) return;
  dom.bandLegendChips.innerHTML = bandSummary
    .map((b) => {
      const isActive = state.activeBandFilters.has(b.id);
      const cls = isActive ? 'btn-primary' : 'btn-outline-secondary';
      return `
        <button type="button" class="btn btn-sm ${cls} py-0 px-2 d-inline-flex align-items-center gap-1" data-band-id="${escapeHtml(b.id)}">
          <span class="band-swatch" style="background-color:${escapeHtml(b.color)};"></span>
          <span>${escapeHtml(b.label)}</span>
        </button>
      `;
    })
    .join('');

  dom.bandLegendChips.querySelectorAll('button[data-band-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleBandFilter(btn.getAttribute('data-band-id'));
    });
  });
}

function renderBandMultiMenu(bandSummary = []) {
  if (!dom.wordTableBandMenu) return;
  dom.wordTableBandMenu.innerHTML = bandSummary
    .map((b) => {
      const checked = state.activeBandFilters.has(b.id) ? 'checked' : '';
      const inputId = `band-chk-${escapeHtml(b.id)}`;
      return `
        <div class="form-check mb-1">
          <input class="form-check-input" type="checkbox" id="${inputId}" data-band-id="${escapeHtml(b.id)}" ${checked} />
          <label class="form-check-label small d-flex justify-content-between align-items-center gap-2 w-100" for="${inputId}" style="cursor:pointer;">
            <span>
              <span class="band-swatch me-1" style="background-color:${escapeHtml(b.color)};"></span>
              ${escapeHtml(b.label)}
            </span>
            <span class="text-body-secondary num-col">${formatNumberVi(b.types, 0)}</span>
          </label>
        </div>
      `;
    })
    .join('');

  dom.wordTableBandMenu.querySelectorAll('input[data-band-id]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const bandId = chk.getAttribute('data-band-id');
      if (chk.checked) state.activeBandFilters.add(bandId);
      else state.activeBandFilters.delete(bandId);
      state.currentPage = 1;
      updateBandFilterIndicators();
      renderWordTable();
    });
  });
}

function renderDomainProfileChart(profileData) {
  state.domainChart = destroyChart(state.domainChart);
  if (!dom.domainCanvas || typeof Chart === 'undefined' || !profileData) return;
  if (dom.root?.getAttribute('data-ui-mode') !== 'advanced') return;
  if (!state.panels.domain) return;

  const { domainNames = [], rows = [] } = profileData;
  const labels = rows.map((r) => r.label);

  const datasets = domainNames.map((name, domIdx) => ({
    label: name,
    data: rows.map((r) => (r.hasData ? Number((r.shares[domIdx] || 0).toFixed(2)) : 0)),
    backgroundColor: getSeriesColor(domIdx, 0.85),
    borderWidth: 0.5,
    borderColor: '#ffffff',
  }));

  state.domainChart = new Chart(dom.domainCanvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
          labels: {
            boxWidth: 10,
            padding: 8,
            font: { size: 11 },
          },
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatNumberVi(ctx.parsed.x, 1)}%`,
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          beginAtZero: true,
          max: 100,
          ticks: {
            font: { size: 11 },
            callback: (v) => `${v}%`,
          },
        },
        y: {
          stacked: true,
          ticks: {
            font: { size: 11 },
          },
        },
      },
    },
  });
}

function renderAnnotatedText(segments = [], truncated = false) {
  if (!dom.annotatedOutput) return;
  const parts = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg.w) {
      if (seg.np) {
        parts.push(`<span class="text-body-tertiary" title="Đã bỏ qua (Np/FW)">${escapeHtml(seg.t)}</span>`);
      } else {
        parts.push(escapeHtml(seg.t));
      }
      continue;
    }

    parts.push(
      `<span class="tok-span ${escapeHtml(seg.c)}" data-word-key="${escapeHtml(seg.k)}" data-band-id="${escapeHtml(seg.b)}">${escapeHtml(seg.t)}</span>`
    );
  }

  if (truncated) {
    parts.push('\n\n<span class="badge text-bg-secondary">Đã rút gọn hiển thị tô màu cho văn bản quá 50.000 phần tử (thống kê bảng vẫn tính đủ 100%).</span>');
  }

  dom.annotatedOutput.innerHTML = parts.join('');
}

function inspectWord(wordKey) {
  if (!dom.tokenInspectorBar) return;
  const item = state.wordByKey.get(wordKey);
  if (!item) return;

  if (!item.inDict) {
    dom.tokenInspectorBar.innerHTML =
      `<strong>${escapeHtml(item.w)}</strong> · Xuất hiện <strong>${formatNumberVi(item.cnt, 0)}</strong> lần (${formatNumberVi(item.pct, 2)}%) · <span class="badge text-bg-secondary">Ngoài từ điển</span>`;
    return;
  }

  const href = buildMainProfileHref({
    word: item.w,
    mode: 'merged',
    rootPrefix: ROOT_PREFIX,
  });

  const parts = [
    `<strong>${escapeHtml(item.w)}</strong>`,
    `SL: <strong>${formatNumberVi(item.cnt, 0)}</strong> (${formatNumberVi(item.pct, 2)}%)`,
    `Hạng: <strong>${item.rank ? `#${formatNumberVi(item.rank, 0)}` : '–'}</strong>`,
    `Ngưỡng: <strong>${escapeHtml(item.bandLabel)}</strong>`,
  ];
  if (item.u !== null) parts.push(`U: <strong>${formatNumberVi(item.u, 2)}</strong>`);
  if (item.zb !== null) parts.push(`Zipf: <strong>${formatNumberVi(item.zb, 2)}</strong>`);

  dom.tokenInspectorBar.innerHTML =
    `${parts.join(' · ')} · <a href="${escapeHtml(href)}" target="_blank" rel="noopener">Mở hồ sơ chi tiết <i class="bi bi-box-arrow-up-right"></i></a>`;
}

// ============================================================================
// 6. LỌC ĐA NGƯỠNG, SẮP XẾP & PHÂN TRANG BẢNG TỪ VỰNG
// ============================================================================

function toggleBandFilter(bandId) {
  if (!bandId) return;
  if (state.activeBandFilters.has(bandId)) {
    state.activeBandFilters.delete(bandId);
  } else {
    state.activeBandFilters.add(bandId);
  }
  state.currentPage = 1;
  updateBandFilterIndicators();
  renderWordTable();
}

function clearBandFilters() {
  state.activeBandFilters.clear();
  state.currentPage = 1;
  updateBandFilterIndicators();
  renderWordTable();
}

function updateBandFilterIndicators() {
  const bandSummary = state.result?.bandSummary || [];
  const activeCount = state.activeBandFilters.size;
  const activeLabels = bandSummary
    .filter((b) => state.activeBandFilters.has(b.id))
    .map((b) => b.label);

  if (dom.wordTableBandBtn) {
    if (activeCount === 0) dom.wordTableBandBtn.textContent = 'Mọi ngưỡng';
    else if (activeCount === 1) dom.wordTableBandBtn.textContent = activeLabels[0] || '1 ngưỡng';
    else dom.wordTableBandBtn.textContent = `Ngưỡng: ${activeCount} đã chọn`;
  }

  if (dom.btnClearBandFilter) {
    dom.btnClearBandFilter.classList.toggle('d-none', activeCount === 0);
  }

  if (dom.highlightFilterLabel) {
    dom.highlightFilterLabel.textContent =
      activeCount > 0
        ? `Đang lọc: ${activeLabels.join(', ')}`
        : 'Đang hiện tất cả ngưỡng';
  }

  if (dom.wordTableBandMenu) {
    dom.wordTableBandMenu.querySelectorAll('input[data-band-id]').forEach((chk) => {
      chk.checked = state.activeBandFilters.has(chk.getAttribute('data-band-id'));
    });
  }

  if (dom.annotatedOutput) {
    const dimOthers = activeCount > 0;
    dom.annotatedOutput.querySelectorAll('.tok-span').forEach((el) => {
      const match = state.activeBandFilters.has(el.getAttribute('data-band-id'));
      el.classList.toggle('tok-dim', dimOthers && !match);
    });
  }

  renderBandSummaryTable(bandSummary);
  renderBandLegendChips(bandSummary);
}

function getFilteredSortedWords() {
  const source = state.result?.wordList || [];
  const q = state.searchQuery.trim().toLowerCase();
  const hasBandFilter = state.activeBandFilters.size > 0;

  const filtered = source.filter((item) => {
    if (hasBandFilter && !state.activeBandFilters.has(item.bandId)) {
      return false;
    }
    if (q && !item.w.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const dir = state.sortDir === 'asc' ? 1 : -1;
  const key = state.sortKey;

  filtered.sort((a, b) => {
    if (key === 'w') return a.w.localeCompare(b.w, 'vi') * dir;
    if (key === 'band') return a.bandLabel.localeCompare(b.bandLabel, 'vi') * dir;

    const va = a[key];
    const vb = b[key];
    const na = va === null || va === undefined || Number.isNaN(Number(va));
    const nb = vb === null || vb === undefined || Number.isNaN(Number(vb));
    if (na && nb) return 0;
    if (na) return 1;
    if (nb) return -1;
    return (Number(va) - Number(vb)) * dir;
  });

  return filtered;
}

function renderWordTable() {
  if (!dom.wordListTbody) return;

  dom.wordListTable?.querySelectorAll('th.sortable-col').forEach((th) => {
    const colKey = th.getAttribute('data-sort');
    const baseLabel = th.getAttribute('data-base-label') || th.textContent.replace(/[▲▼]\s*$/, '').trim();
    th.setAttribute('data-base-label', baseLabel);
    if (colKey === state.sortKey) {
      th.textContent = `${baseLabel} ${state.sortDir === 'asc' ? '▲' : '▼'}`;
    } else {
      th.textContent = baseLabel;
    }
  });

  const items = getFilteredSortedWords();
  const { safePage } = renderPagination({
    totalItems: items.length,
    currentPage: state.currentPage,
    pageSize: PAGE_SIZE,
    onPageChange: (nextPage) => {
      state.currentPage = nextPage;
      renderWordTable();
    },
  });
  state.currentPage = safePage;

  if (items.length === 0) {
    dom.wordListTbody.innerHTML = '<tr><td colspan="10" class="text-center text-body-secondary py-3">Không có từ vựng nào khớp bộ lọc hiện tại.</td></tr>';
    return;
  }

  const start = (safePage - 1) * PAGE_SIZE;
  const pageItems = items.slice(start, start + PAGE_SIZE);
  const legendItems = state.meta?.flag_legend || [];

  dom.wordListTbody.innerHTML = pageItems
    .map((item) => {
      const wordHtml = item.inDict
        ? `<a class="word-link" href="${escapeHtml(buildMainProfileHref({ word: item.w, mode: 'merged', rootPrefix: ROOT_PREFIX }))}" target="_blank" rel="noopener">${escapeHtml(item.w)}</a>`
        : escapeHtml(item.w);

      const flagsHtml = item.inDict ? renderCompactFlagCellHtml(item.fl, legendItems) : '';

      return `
        <tr>
          <td>${wordHtml}</td>
          <td class="text-end num-col">${formatNumberVi(item.cnt, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(item.pct, 2)}%</td>
          <td class="text-end num-col">${item.rank ? formatNumberVi(item.rank, 0) : '–'}</td>
          <td><span class="tok-span ${escapeHtml(item.bandCss)}">${escapeHtml(item.bandLabel)}</span></td>
          <td class="text-end num-col adv-only">${item.u !== null ? formatNumberVi(item.u, 2) : '–'}</td>
          <td class="text-end num-col adv-only">${item.zb !== null ? formatNumberVi(item.zb, 2) : '–'}</td>
          <td class="text-end num-col adv-only">${item.dd !== null ? formatNumberVi(item.dd, 3) : '–'}</td>
          <td class="text-end num-col adv-only">${item.jd !== null ? formatNumberVi(item.jd, 3) : '–'}</td>
          <td class="adv-only">${flagsHtml}</td>
        </tr>
      `;
    })
    .join('');

  if (window.bootstrap?.Popover) {
    dom.wordListTbody.querySelectorAll('[data-bs-toggle="popover"]').forEach((el) => {
      new window.bootstrap.Popover(el, { container: 'body' });
    });
  }
}

// ============================================================================
// 7. XUẤT CSV
// ============================================================================

function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function exportWordListCsv() {
  const items = getFilteredSortedWords();
  if (items.length === 0) return;

  const header = ['Tu', 'So_luong', 'Ty_le_pct', 'Hang', 'Nguong', 'Diem_U', 'Zipf', 'D_domain', 'Juilland_D', 'Trong_tu_dien'];
  const lines = [header.join(',')];

  items.forEach((it) => {
    lines.push(
      [
        it.w,
        it.cnt,
        it.pct.toFixed(4),
        it.rank ?? '',
        it.bandLabel,
        it.u !== null ? it.u.toFixed(4) : '',
        it.zb !== null ? it.zb.toFixed(4) : '',
        it.dd !== null ? it.dd.toFixed(4) : '',
        it.jd !== null ? it.jd.toFixed(4) : '',
        it.inDict ? 1 : 0,
      ]
        .map(csvEscape)
        .join(',')
    );
  });

  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'vanhfreq8d_phan_tich_van_ban.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================================
// 8. GẮN SỰ KIỆN & KHỞI CHẠY
// ============================================================================

function bindEvents() {
  dom.uiModeBasic?.addEventListener('change', () => {
    if (dom.uiModeBasic.checked) applyUiMode('basic');
  });
  dom.uiModeAdvanced?.addEventListener('change', () => {
    if (dom.uiModeAdvanced.checked) applyUiMode('advanced');
  });

  dom.inputText?.addEventListener('input', updateInputLiveStats);

  dom.btnClearText?.addEventListener('click', () => {
    if (dom.inputText) {
      dom.inputText.value = '';
      updateInputLiveStats();
      dom.inputText.focus();
    }
  });

  dom.btnAnalyze?.addEventListener('click', runAnalysis);
  dom.btnExportCsv?.addEventListener('click', exportWordListCsv);

  // Tự chạy lại khi đổi tùy chọn nếu đã có kết quả trước đó
  [dom.optGrouping, dom.optRankMetric, dom.optDomain, dom.optHideNpFw, dom.optPresegmented].forEach((el) => {
    el?.addEventListener('change', () => {
      if (el === dom.optGrouping) syncRankMetricVisibility();
      if (state.result && dom.inputText?.value.trim()) {
        runAnalysis();
      }
    });
  });

  // Bật/tắt các khối thống kê
  dom.togglePanelKpi?.addEventListener('change', () => {
    state.panels.kpi = dom.togglePanelKpi.checked;
    applyPanelVisibility();
    savePanelsState();
  });
  dom.togglePanelBands?.addEventListener('change', () => {
    state.panels.bands = dom.togglePanelBands.checked;
    applyPanelVisibility();
    savePanelsState();
  });
  dom.togglePanelDomain?.addEventListener('change', () => {
    state.panels.domain = dom.togglePanelDomain.checked;
    applyPanelVisibility();
    savePanelsState();
    if (state.panels.domain && state.result) {
      requestAnimationFrame(() => renderDomainProfileChart(state.result.domainProfileByBand));
    }
  });
  dom.btnToggleAllStats?.addEventListener('click', () => {
    const isAdv = dom.root?.getAttribute('data-ui-mode') === 'advanced';
    const anyVisible = state.panels.kpi || state.panels.bands || (isAdv && state.panels.domain);
    const next = !anyVisible;
    state.panels.kpi = next;
    state.panels.bands = next;
    state.panels.domain = next;
    applyPanelVisibility();
    savePanelsState();
    if (next && isAdv && state.result) {
      requestAnimationFrame(() => renderDomainProfileChart(state.result.domainProfileByBand));
    }
  });

  // Bộ lọc bảng từ vựng
  dom.wordTableSearch?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value || '';
    state.currentPage = 1;
    renderWordTable();
  });
  dom.btnClearBandFilter?.addEventListener('click', clearBandFilters);

  // Sắp xếp cột
  dom.wordListTable?.querySelectorAll('th.sortable-col').forEach((th) => {
    th.addEventListener('click', () => {
      const colKey = th.getAttribute('data-sort');
      if (!colKey) return;
      if (state.sortKey === colKey) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortKey = colKey;
        state.sortDir = colKey === 'w' || colKey === 'band' || colKey === 'rank' ? 'asc' : 'desc';
      }
      state.currentPage = 1;
      renderWordTable();
    });
  });

  // Bấm vào từ trên văn bản tô màu để xem nhanh chỉ số
  dom.annotatedOutput?.addEventListener('click', (e) => {
    const span = e.target.closest('.tok-span[data-word-key]');
    if (!span) return;
    inspectWord(span.getAttribute('data-word-key'));
  });
}

function boot() {
  cacheDom();
  restorePanelsState();
  restoreUiMode();
  bindEvents();
  updateInputLiveStats();
  loadSharedFooter();
  initWorker();
}

document.addEventListener('DOMContentLoaded', boot);