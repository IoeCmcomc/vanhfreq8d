// classifier_noun_topic.js
// Xử lý nạp dữ liệu nén và tính toán động cho chuyên đề Thống kê kết hợp loại từ (Nc).

import { normalizeGeneralQuery } from '../../assets/js/common.js';
import { computeLogDice } from '../../assets/js/metrics.js';
import {
  escapeHtml,
  fetchJson,
  formatNumberVi,
  getSeriesColor,
  hideTopicBanner,
  renderPagination,
  showTopicBannerError,
  showTopicBannerLoading,
} from '../../assets/js/ui_utils.js';

const DATA_URL = './data/classifier_noun_data.json';
const POS_LABELS = { N: 'Danh từ (N)', V: 'Động từ (V)', A: 'Tính từ (A)' };

const state = {
  raw: null,
  // Chỉ mục hỗ trợ tìm kiếm nhanh
  ncByNorm: new Map(),      // norm -> [ncIdx, ...]
  wordByNorm: new Map(),    // norm -> [wIdx, ...]
  mergedMeta: new Map(),    // mid -> { w, posCode, posLabel, posSet, raw }
  // Dữ liệu đã lọc theo thanh bộ lọc dùng chung
  filtered: null,

  // Trạng thái từng bảng
  lookup: {
    dir: 'nc_to_w',
    rows: [],
    page: 1,
    pageSize: 50,
  },
  overview: {
    rows: [],
    sortKey: 'total_colloc',
    sortDir: 'desc',
    page: 1,
    pageSize: 50,
    search: '',
  },
  compete: {
    rows: [],
    page: 1,
    pageSize: 50,
    search: '',
  },
  va: {
    rows: [],
    page: 1,
    pageSize: 50,
    search: '',
    posFilter: 'ALL',
  },
  jaccard: {
    rows: [],
    page: 1,
    pageSize: 50,
    search: '',
  },
};

// ============================================================================
// 1. TIỆN ÍCH CHUNG
// ============================================================================
const fmtInt = (n) => formatNumberVi(n ?? 0, 0);
const fmtDec = (n, d = 2) => formatNumberVi(n ?? 0, d);
const fmtPct = (n, d = 1) => `${formatNumberVi((Number(n) || 0) * 100, d)}%`;

function debounce(fn, ms = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function el(id) {
  return document.getElementById(id);
}

function readGlobalFilters() {
  const tierMode = el('global-nc-tier')?.value || 'std';
  const posMode = document.querySelector('input[name="global-pos-mode"]:checked')?.value || 'split';
  const minCount = Math.max(1, parseInt(el('global-min-count')?.value || '5', 10) || 1);
  const minDocs = Math.max(1, parseInt(el('global-min-docs')?.value || '3', 10) || 1);
  const includeKin = Boolean(el('global-include-kin')?.checked);
  const includeCommon = Boolean(el('global-include-common')?.checked);
  const blockKinVA = Boolean(el('global-block-kin-va')?.checked);
  return { tierMode, posMode, minCount, minDocs, includeKin, includeCommon, blockKinVA };
}

function isNcAllowed(tierCode, flags, f) {
  if (f.tierMode === 'std' && tierCode !== 0) return false;
  if (f.tierMode === 'std_starred' && tierCode > 1) return false;
  if (!f.includeKin && (flags & 1)) return false;
  if (!f.includeCommon && (flags & 2)) return false;
  return true;
}

function xLogX(x) {
  return x > 0 ? x * Math.log(x) : 0;
}

/**
 * Kiểm định log-likelihood G² và log(odds ratio) có làm trơn Haldane-Anscombe (+0.5)
 * cho bảng 2×2: [[a, b], [c, d]]
 */
function calcG2AndLogOR(a, b, c, d) {
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const c2 = b + d;
  const n = r1 + r2;
  if (n <= 0) return { g2: 0, logOR: 0 };

  const g2 = 2 * (
    xLogX(a) + xLogX(b) + xLogX(c) + xLogX(d)
    - xLogX(r1) - xLogX(r2) - xLogX(c1) - xLogX(c2)
    + xLogX(n)
  );
  const logOR = Math.log(((a + 0.5) * (d + 0.5)) / ((b + 0.5) * (c + 0.5)));
  return { g2: Math.max(0, g2), logOR };
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function syncPagination({ infoId, ulId, page, pageSize, total, onPage }) {
  const effSize = pageSize === 'ALL' ? Math.max(1, total) : Math.max(1, Number(pageSize) || 50);
  renderPagination({
    totalItems: total,
    currentPage: page,
    pageSize: effSize,
    onPageChange: onPage,
    controlsId: ulId,
    infoId,
    jumpFormId: null,
    jumpInputId: null,
  });
}

// ============================================================================
// 2. XÂY DỰNG CHỈ MỤC & ÁP DỤNG BỘ LỌC TOÀN CỤC
// ============================================================================
function buildStaticIndices(raw) {
  const ncList = raw.nc;
  const wWords = raw.w.s;
  const wPos = raw.w.p;
  const wRaw = raw.w.r;
  const wMid = raw.w.m;

  state.ncByNorm.clear();
  state.wordByNorm.clear();
  state.mergedMeta.clear();

  const datalist = el('datalist-nc');
  const frag = document.createDocumentFragment();

  for (let i = 0; i < ncList.length; i += 1) {
    const word = ncList[i][0];
    const key = normalizeGeneralQuery(word);
    if (!state.ncByNorm.has(key)) state.ncByNorm.set(key, []);
    state.ncByNorm.get(key).push(i);

    if (datalist && ncList[i][1] <= 1) {
      const opt = document.createElement('option');
      opt.value = word;
      frag.appendChild(opt);
    }
  }
  if (datalist) {
    datalist.innerHTML = '';
    datalist.appendChild(frag);
  }

  for (let i = 0; i < wWords.length; i += 1) {
    const word = wWords[i];
    const pos = wPos[i];
    const rawCnt = wRaw[i] || 0;
    const mid = wMid[i];

    const key = normalizeGeneralQuery(word);
    if (!state.wordByNorm.has(key)) state.wordByNorm.set(key, []);
    state.wordByNorm.get(key).push(i);

    if (!state.mergedMeta.has(mid)) {
      state.mergedMeta.set(mid, { w: word, raw: 0, posSet: new Set() });
    }
    const mm = state.mergedMeta.get(mid);
    mm.raw += rawCnt;
    mm.posSet.add(pos);
  }

  for (const mm of state.mergedMeta.values()) {
    const order = ['N', 'V', 'A'].filter((p) => mm.posSet.has(p));
    mm.posCode = order.length === 1 ? order[0] : order.join('/');
    mm.posLabel = order.map((p) => POS_LABELS[p] || p).join(' / ');
  }
}

function rebuildFilteredData() {
  const f = readGlobalFilters();
  const { nc, w, e } = state.raw;
  const wPos = w.p;
  const wMid = w.m;
  const wWords = w.s;
  const wRaw = w.r;
  const isMerged = f.posMode === 'merged';

  document.querySelectorAll('.col-doc-only').forEach((node) => {
    node.classList.toggle('d-none', isMerged);
  });

  const ncTotals = new Float64Array(nc.length);
  const ncEdges = new Array(nc.length);
  const targetTotals = new Map();
  const targetEdges = new Map();
  let grandTotal = 0;
  let edgeCount = 0;

  for (let ncIdx = 0; ncIdx < nc.length; ncIdx += 1) {
    const [, tierCode, flags] = nc[ncIdx];
    if (!isNcAllowed(tierCode, flags, f)) continue;

    const isKin = (flags & 1) !== 0;
    const flat = e[ncIdx];
    if (!flat || flat.length === 0) continue;

    const mergedMap = isMerged ? new Map() : null;
    const list = [];

    for (let k = 0; k < flat.length; k += 3) {
      const wIdx = flat[k];
      const cnt = flat[k + 1];
      const doc = flat[k + 2];
      if (cnt < f.minCount || doc < f.minDocs) continue;

      const pos = wPos[wIdx];
      if (f.blockKinVA && isKin && (pos === 'V' || pos === 'A')) continue;

      if (isMerged) {
        const mid = wMid[wIdx];
        let acc = mergedMap.get(mid);
        if (!acc) {
          const mm = state.mergedMeta.get(mid);
          acc = {
            tid: mid,
            cnt: 0,
            doc: 0,
            pos: mm.posCode,
            posLabel: mm.posLabel,
            w: mm.w,
            raw: mm.raw,
          };
          mergedMap.set(mid, acc);
        }
        acc.cnt += cnt;
      } else {
        list.push({
          tid: wIdx,
          cnt,
          doc,
          pos,
          posLabel: POS_LABELS[pos] || pos,
          w: wWords[wIdx],
          raw: wRaw[wIdx] || 0,
        });
      }
    }

    const finalEdges = isMerged ? Array.from(mergedMap.values()) : list;
    if (finalEdges.length === 0) continue;

    let sum = 0;
    for (let i = 0; i < finalEdges.length; i += 1) {
      const edge = finalEdges[i];
      sum += edge.cnt;
      edgeCount += 1;
      targetTotals.set(edge.tid, (targetTotals.get(edge.tid) || 0) + edge.cnt);
      if (!targetEdges.has(edge.tid)) targetEdges.set(edge.tid, []);
      targetEdges.get(edge.tid).push({ ncIdx, cnt: edge.cnt, doc: edge.doc });
    }

    ncTotals[ncIdx] = sum;
    ncEdges[ncIdx] = finalEdges;
    grandTotal += sum;
  }

  state.filtered = {
    filters: f,
    isMerged,
    ncTotals,
    ncEdges,
    targetTotals,
    targetEdges,
    grandTotal,
    edgeCount,
  };

  renderKpiCards();
  computeOverviewRows();
  computeCompeteRows();
  computeVaRows();
  computeJaccardRows();
  runLookup();
}

// ============================================================================
// 3. THẺ KPI TỔNG QUAN
// ============================================================================
function renderKpiCards() {
  const row = el('kpi-cards-row');
  if (!row || !state.raw || !state.filtered) return;

  const s = state.raw.summary;
  const f = state.filtered;
  const activeNc = f.ncEdges.reduce((acc, x) => acc + (x ? 1 : 0), 0);

  const cards = [
    {
      label: 'Loại từ đang xét',
      value: fmtInt(activeNc),
      sub: `Chuẩn: ${fmtInt(s.nc_std_count)} · Chờ duyệt: ${fmtInt(s.nc_starred_count)}`,
    },
    {
      label: 'Thực từ đích',
      value: fmtInt(f.targetTotals.size),
      sub: f.isMerged ? 'Đang gộp từ loại' : 'Đang tách từ loại',
    },
    {
      label: 'Cặp kết hợp',
      value: fmtInt(f.edgeCount),
      sub: `Gốc xuất: ${fmtInt(s.edge_total)} cặp`,
    },
    {
      label: 'Tổng lượt kết hợp',
      value: fmtInt(f.grandTotal),
      sub: `Ngưỡng lọc: ≥ ${fmtInt(f.filters.minCount)} lần, ≥ ${fmtInt(f.filters.minDocs)} tài liệu`,
    },
    {
      label: 'Độ phủ N / V / A (gốc)',
      value: `${fmtInt(s.pos_edge_counts.N)} N`,
      sub: `${fmtInt(s.pos_edge_counts.V)} động từ · ${fmtInt(s.pos_edge_counts.A)} tính từ`,
    },
  ];

  row.innerHTML = cards.map((c) => `
    <div class="col">
      <div class="card h-100">
        <div class="card-body py-2 px-3">
          <div class="small text-body-secondary">${escapeHtml(c.label)}</div>
          <div class="h5 fw-bold mb-0 kpi-value">${escapeHtml(c.value)}</div>
          <div class="small text-body-secondary text-truncate" title="${escapeHtml(c.sub)}">${escapeHtml(c.sub)}</div>
        </div>
      </div>
    </div>
  `).join('');
}

// ============================================================================
// 4. MỤC 1 — TRA CỨU TƯƠNG TÁC & NGỮ VỊ PHÂN BIỆT
// ============================================================================
function resolveNcIndices(rawInput) {
  const parts = String(rawInput || '').split(',').map(normalizeGeneralQuery).filter(Boolean);
  const seen = new Set();
  const out = [];
  const missing = [];
  for (const p of parts) {
    const idxs = state.ncByNorm.get(p);
    if (!idxs || idxs.length === 0) {
      missing.push(p);
      continue;
    }
    const valid = idxs.find((idx) => state.filtered.ncEdges[idx]);
    if (valid === undefined) {
      missing.push(p);
      continue;
    }
    if (!seen.has(valid)) {
      seen.add(valid);
      out.push(valid);
    }
  }
  return { indices: out, missing };
}

function resolveTargetIds(rawInput, posFilter) {
  const parts = String(rawInput || '').split(',').map(normalizeGeneralQuery).filter(Boolean);
  const out = new Set();
  const missing = [];
  const wPos = state.raw.w.p;
  const wMid = state.raw.w.m;
  const { isMerged, targetEdges } = state.filtered;

  for (const p of parts) {
    const wIdxs = state.wordByNorm.get(p);
    if (!wIdxs || wIdxs.length === 0) {
      missing.push(p);
      continue;
    }
    let matched = false;
    for (const wIdx of wIdxs) {
      if (posFilter !== 'ALL' && wPos[wIdx] !== posFilter) continue;
      const tid = isMerged ? wMid[wIdx] : wIdx;
      if (targetEdges.has(tid)) {
        out.add(tid);
        matched = true;
      }
    }
    if (!matched) missing.push(p);
  }
  return { tids: Array.from(out), missing };
}

function runLookup() {
  if (!state.filtered) return;
  const dir = document.querySelector('input[name="lookup-direction"]:checked')?.value || 'nc_to_w';
  state.lookup.dir = dir;
  state.lookup.page = 1;

  const collexBox = el('collex-box');
  if (collexBox) collexBox.classList.add('d-none');

  const summaryEl = el('lookup-summary-text');
  if (dir === 'nc_to_w') {
    const rawInput = el('lookup-nc-input')?.value || '';
    const op = el('lookup-nc-op')?.value || 'AND';
    const posFilter = el('lookup-pos-filter')?.value || 'ALL';
    if (!rawInput.trim()) {
      state.lookup.rows = [];
      if (summaryEl) summaryEl.textContent = 'Nhập 1 hoặc nhiều loại từ rồi nhấn Tra cứu.';
      renderLookupTable();
      return;
    }

    const { indices, missing } = resolveNcIndices(rawInput);
    if (indices.length === 0) {
      state.lookup.rows = [];
      if (summaryEl) summaryEl.textContent = `Không tìm thấy loại từ phù hợp với bộ lọc hiện tại: ${missing.join(', ')}.`;
      renderLookupTable();
      return;
    }

    const tidMap = new Map();
    const { ncEdges, ncTotals, isMerged } = state.filtered;
    for (const ncIdx of indices) {
      const edges = ncEdges[ncIdx] || [];
      for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        if (posFilter !== 'ALL') {
          const matchesPos = isMerged
            ? edge.pos.split('/').includes(posFilter)
            : edge.pos === posFilter;
          if (!matchesPos) continue;
        }
        let rec = tidMap.get(edge.tid);
        if (!rec) {
          rec = { tid: edge.tid, w: edge.w, posLabel: edge.posLabel, counts: {}, docs: {}, total: 0 };
          tidMap.set(edge.tid, rec);
        }
        rec.counts[ncIdx] = (rec.counts[ncIdx] || 0) + edge.cnt;
        rec.docs[ncIdx] = (rec.docs[ncIdx] || 0) + edge.doc;
        rec.total += edge.cnt;
      }
    }

    let rows = Array.from(tidMap.values());
    if (op === 'AND' && indices.length >= 2) {
      rows = rows.filter((r) => indices.every((idx) => (r.counts[idx] || 0) > 0));
    }
    rows.sort((a, b) => b.total - a.total);
    state.lookup.rows = rows.map((r) => ({ ...r, ncIndices: indices }));

    const labels = indices.map((i) => state.raw.nc[i][0]).join(op === 'AND' ? ' và ' : ' hoặc ');
    const missNote = missing.length ? ` (Không tìm thấy: ${missing.join(', ')})` : '';
    if (summaryEl) {
      summaryEl.textContent = `Tìm thấy ${fmtInt(rows.length)} thực từ cho [${labels}]${missNote}.`;
    }

    if (op === 'AND' && indices.length === 2) {
      renderCollexemeTable(indices[0], indices[1], posFilter, ncTotals);
    }
  } else {
    const rawInput = el('lookup-w-input')?.value || '';
    const posFilter = el('lookup-w-pos-filter')?.value || 'ALL';
    if (!rawInput.trim()) {
      state.lookup.rows = [];
      if (summaryEl) summaryEl.textContent = 'Nhập 1 hoặc nhiều thực từ chính rồi nhấn Tra cứu.';
      renderLookupTable();
      return;
    }

    const { tids, missing } = resolveTargetIds(rawInput, posFilter);
    if (tids.length === 0) {
      state.lookup.rows = [];
      if (summaryEl) summaryEl.textContent = `Không tìm thấy thực từ phù hợp: ${missing.join(', ')}.`;
      renderLookupTable();
      return;
    }

    const { targetEdges, targetTotals, ncTotals, grandTotal, isMerged } = state.filtered;
    const rows = [];
    for (const tid of tids) {
      const edges = targetEdges.get(tid) || [];
      const wTotal = targetTotals.get(tid) || 0;
      const meta = isMerged
        ? state.mergedMeta.get(tid)
        : { w: state.raw.w.s[tid], posLabel: POS_LABELS[state.raw.w.p[tid]] || state.raw.w.p[tid] };

      for (const edge of edges) {
        const ncWord = state.raw.nc[edge.ncIdx][0];
        const ncTot = ncTotals[edge.ncIdx];
        rows.push({
          ncWord,
          w: meta.w,
          posLabel: meta.posLabel,
          cnt: edge.cnt,
          doc: edge.doc,
          shareInW: wTotal > 0 ? edge.cnt / wTotal : 0,
          logDice: computeLogDice(edge.cnt, ncTot, wTotal),
          globalShare: grandTotal > 0 ? edge.cnt / grandTotal : 0,
        });
      }
    }
    rows.sort((a, b) => b.cnt - a.cnt);
    state.lookup.rows = rows;
    const missNote = missing.length ? ` (Không tìm thấy: ${missing.join(', ')})` : '';
    if (summaryEl) {
      summaryEl.textContent = `Tìm thấy ${fmtInt(rows.length)} kết hợp loại từ cho ${fmtInt(tids.length)} thực từ${missNote}.`;
    }
  }

  renderLookupTable();
}

function renderCollexemeTable(idxA, idxB, posFilter, ncTotals) {
  const box = el('collex-box');
  const tbody = el('collex-tbody');
  if (!box || !tbody) return;

  const wordA = state.raw.nc[idxA][0];
  const wordB = state.raw.nc[idxB][0];
  const { ncEdges, isMerged } = state.filtered;

  const pairMap = new Map();
  let sumA = 0;
  let sumB = 0;

  const collect = (edges, side) => {
    for (const edge of edges || []) {
      if (posFilter !== 'ALL') {
        const ok = isMerged ? edge.pos.split('/').includes(posFilter) : edge.pos === posFilter;
        if (!ok) continue;
      }
      let rec = pairMap.get(edge.tid);
      if (!rec) {
        rec = { w: edge.w, posLabel: edge.posLabel, a: 0, b: 0 };
        pairMap.set(edge.tid, rec);
      }
      if (side === 'a') {
        rec.a += edge.cnt;
        sumA += edge.cnt;
      } else {
        rec.b += edge.cnt;
        sumB += edge.cnt;
      }
    }
  };

  collect(ncEdges[idxA], 'a');
  collect(ncEdges[idxB], 'b');

  const rows = [];
  for (const rec of pairMap.values()) {
    const { g2, logOR } = calcG2AndLogOR(rec.a, sumA - rec.a, rec.b, sumB - rec.b);
    rows.push({ ...rec, g2, logOR });
  }
  rows.sort((x, y) => y.g2 - x.g2);

  el('collex-pair-label').textContent = `A: "${wordA}" (${fmtInt(ncTotals[idxA])}) vs B: "${wordB}" (${fmtInt(ncTotals[idxB])})`;
  el('collex-th-a').textContent = `Tần suất "${wordA}"`;
  el('collex-th-b').textContent = `Tần suất "${wordB}"`;

  const top = rows.slice(0, 80);
  tbody.innerHTML = top.map((r) => {
    const tot = r.a + r.b;
    const pctA = tot > 0 ? (r.a / tot) * 100 : 0;
    const pctB = 100 - pctA;
    const lean = r.logOR >= 0
      ? `<span class="badge text-bg-primary">${escapeHtml(wordA)}</span>`
      : `<span class="badge text-bg-warning text-dark">${escapeHtml(wordB)}</span>`;
    return `
      <tr>
        <td class="fw-semibold">${escapeHtml(r.w)}</td>
        <td>${escapeHtml(r.posLabel)}</td>
        <td class="text-end num-col">${fmtInt(r.a)}</td>
        <td class="text-end num-col">${fmtInt(r.b)}</td>
        <td>
          <div class="collex-bar-wrap" title="${escapeHtml(wordA)}: ${pctA.toFixed(1)}% · ${escapeHtml(wordB)}: ${pctB.toFixed(1)}%">
            <div class="collex-bar-a" style="width:${pctA.toFixed(1)}%"></div>
            <div class="collex-bar-b" style="width:${pctB.toFixed(1)}%"></div>
          </div>
        </td>
        <td class="text-end num-col">${fmtDec(r.g2, 2)}</td>
        <td class="text-end num-col">${fmtDec(r.logOR, 2)}</td>
        <td>${lean}</td>
      </tr>
    `;
  }).join('');

  box.classList.remove('d-none');
}

function renderLookupTable() {
  const thead = el('lookup-thead');
  const tbody = el('lookup-tbody');
  if (!thead || !tbody) return;

  const { dir, rows, page, pageSize } = state.lookup;
  const isMerged = state.filtered?.isMerged;

  if (dir === 'nc_to_w') {
    const indices = rows[0]?.ncIndices || [];
    const colHeaders = indices.map((i) => `<th class="text-end num-col">${escapeHtml(state.raw.nc[i][0])}</th>`).join('');
    thead.innerHTML = `
      <tr>
        <th class="text-end num-col">#</th>
        <th>Thực từ chính</th>
        <th>Từ loại</th>
        ${colHeaders}
        <th class="text-end num-col">Tổng lượt</th>
      </tr>
    `;
  } else {
    thead.innerHTML = `
      <tr>
        <th class="text-end num-col">#</th>
        <th>Thực từ chính</th>
        <th>Từ loại</th>
        <th>Loại từ (<code>Nc</code>)</th>
        <th class="text-end num-col">Tần suất</th>
        ${isMerged ? '' : '<th class="text-end num-col">Số tài liệu</th>'}
        <th class="text-end num-col" title="Tỷ trọng lượt xuất hiện của loại từ này trước thực từ">Tỷ trọng</th>
        <th class="text-end num-col" title="Điểm gắn kết đối xứng logDice (thang tối đa 14)">logDice</th>
      </tr>
    `;
  }

  const effSize = pageSize === 'ALL' ? Math.max(1, rows.length) : Number(pageSize);
  const startIdx = (page - 1) * effSize;
  const slice = rows.slice(startIdx, startIdx + effSize);

  if (slice.length === 0) {
    tbody.innerHTML = '<tr><td colspan="12" class="text-center text-body-secondary py-3">Chưa có dữ liệu hiển thị.</td></tr>';
  } else if (dir === 'nc_to_w') {
    tbody.innerHTML = slice.map((r, i) => {
      const cells = r.ncIndices.map((idx) => `<td class="text-end num-col">${fmtInt(r.counts[idx] || 0)}</td>`).join('');
      return `
        <tr>
          <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
          <td class="fw-semibold">${escapeHtml(r.w)}</td>
          <td>${escapeHtml(r.posLabel)}</td>
          ${cells}
          <td class="text-end num-col fw-semibold">${fmtInt(r.total)}</td>
        </tr>
      `;
    }).join('');
  } else {
    tbody.innerHTML = slice.map((r, i) => `
      <tr>
        <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
        <td class="fw-semibold">${escapeHtml(r.w)}</td>
        <td>${escapeHtml(r.posLabel)}</td>
        <td class="fw-semibold">${escapeHtml(r.ncWord)}</td>
        <td class="text-end num-col">${fmtInt(r.cnt)}</td>
        ${isMerged ? '' : `<td class="text-end num-col">${fmtInt(r.doc)}</td>`}
        <td class="text-end num-col">${fmtPct(r.shareInW, 1)}</td>
        <td class="text-end num-col">${fmtDec(r.logDice, 2)}</td>
      </tr>
    `).join('');
  }

  syncPagination({
    infoId: 'lookup-pagination-info',
    ulId: 'lookup-pagination',
    page,
    pageSize,
    total: rows.length,
    onPage: (p) => {
      state.lookup.page = p;
      renderLookupTable();
    },
  });
}

// ============================================================================
// 5. MỤC 2 — TỔNG QUAN NĂNG SẢN LOẠI TỪ
// ============================================================================
function computeOverviewRows() {
  const { ncEdges, filters, isMerged } = state.filtered;
  const lowThresh = filters.minCount + 2;
  const rows = [];

  for (let ncIdx = 0; ncIdx < ncEdges.length; ncIdx += 1) {
    const edges = ncEdges[ncIdx];
    if (!edges || edges.length === 0) continue;

    let total = 0;
    let cntN = 0;
    let cntV = 0;
    let cntA = 0;
    let lowCount = 0;
    const tfDocs = [];

    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      total += e.cnt;
      if (e.cnt <= lowThresh) lowCount += 1;
      if (!isMerged && e.doc > 0) tfDocs.push(e.cnt / e.doc);

      if (e.pos === 'N') cntN += e.cnt;
      else if (e.pos === 'V') cntV += e.cnt;
      else if (e.pos === 'A') cntA += e.cnt;
    }

    let entropy = 0;
    if (total > 0) {
      for (let i = 0; i < edges.length; i += 1) {
        const p = edges[i].cnt / total;
        if (p > 0) entropy -= p * Math.log2(p);
      }
    }

    const numTargets = edges.length;
    rows.push({
      ncIdx,
      w: state.raw.nc[ncIdx][0],
      num_targets: numTargets,
      total_colloc: total,
      entropy,
      ttr: total > 0 ? numTargets / total : 0,
      tail_ratio: numTargets > 0 ? lowCount / numTargets : 0,
      pct_n: total > 0 ? cntN / total : 0,
      pct_v: total > 0 ? cntV / total : 0,
      pct_a: total > 0 ? cntA / total : 0,
      med_tf_doc: median(tfDocs),
    });
  }

  state.overview.rows = rows;
  state.overview.page = 1;
  renderOverviewTable();
}

function renderOverviewTable() {
  const tbody = el('overview-tbody');
  if (!tbody) return;

  const { rows, sortKey, sortDir, page, pageSize, search } = state.overview;
  const q = normalizeGeneralQuery(search);
  const filtered = q ? rows.filter((r) => normalizeGeneralQuery(r.w).includes(q)) : rows.slice();

  filtered.sort((a, b) => {
    const va = a[sortKey];
    const vb = b[sortKey];
    const cmp = typeof va === 'string' ? va.localeCompare(vb, 'vi') : va - vb;
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const summaryEl = el('overview-summary-text');
  if (summaryEl) summaryEl.textContent = `Tổng số: ${fmtInt(filtered.length)} loại từ.`;

  const isMerged = state.filtered.isMerged;
  const effSize = pageSize === 'ALL' ? Math.max(1, filtered.length) : Number(pageSize);
  const startIdx = (page - 1) * effSize;
  const slice = filtered.slice(startIdx, startIdx + effSize);

  tbody.innerHTML = slice.map((r, i) => `
    <tr>
      <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
      <td class="fw-semibold">${escapeHtml(r.w)}</td>
      <td class="text-end num-col">${fmtInt(r.num_targets)}</td>
      <td class="text-end num-col">${fmtInt(r.total_colloc)}</td>
      <td class="text-end num-col">${fmtDec(r.entropy, 2)}</td>
      <td class="text-end num-col">${fmtDec(r.ttr, 4)}</td>
      <td class="text-end num-col">${fmtPct(r.tail_ratio, 1)}</td>
      <td class="text-end num-col">${fmtPct(r.pct_n, 1)}</td>
      <td class="text-end num-col">${fmtPct(r.pct_v, 1)}</td>
      <td class="text-end num-col">${fmtPct(r.pct_a, 1)}</td>
      <td class="text-end num-col col-doc-only ${isMerged ? 'd-none' : ''}">${fmtDec(r.med_tf_doc, 2)}</td>
    </tr>
  `).join('') || '<tr><td colspan="11" class="text-center text-body-secondary py-3">Không có dữ liệu phù hợp.</td></tr>';

  syncPagination({
    infoId: 'overview-pagination-info',
    ulId: 'overview-pagination',
    page,
    pageSize,
    total: filtered.length,
    onPage: (p) => {
      state.overview.page = p;
      renderOverviewTable();
    },
  });
}

// ============================================================================
// 6. MỤC 3 — CẠNH TRANH LOẠI TỪ TRƯỚC DANH TỪ (CHỈ Nc + N)
// ============================================================================
function computeCompeteRows() {
  const { targetEdges, isMerged } = state.filtered;
  const minTotal = Math.max(1, parseInt(el('compete-min-total')?.value || '2000', 10) || 1);
  const minP2 = Math.max(0, parseFloat(el('compete-min-p2')?.value || '0.15') || 0);
  const wPos = state.raw.w.p;
  const wWords = state.raw.w.s;

  const rows = [];
  for (const [tid, edges] of targetEdges.entries()) {
    if (edges.length < 2) continue;
    const isNoun = isMerged
      ? state.mergedMeta.get(tid).posSet.has('N')
      : wPos[tid] === 'N';
    if (!isNoun) continue;

    let total = 0;
    for (let i = 0; i < edges.length; i += 1) total += edges[i].cnt;
    if (total < minTotal) continue;

    const sorted = edges.slice().sort((a, b) => b.cnt - a.cnt);
    const p1 = sorted[0].cnt / total;
    const p2 = sorted[1].cnt / total;
    if (p2 < minP2) continue;

    const compScore = p1 > 0 ? total * (p2 / p1) : 0;
    const word = isMerged ? state.mergedMeta.get(tid).w : wWords[tid];
    const top = sorted.slice(0, 5).map((item) => ({
      w: state.raw.nc[item.ncIdx][0],
      cnt: item.cnt,
      pct: item.cnt / total,
    }));

    rows.push({ w: word, total, p1, p2, compScore, top });
  }

  rows.sort((a, b) => b.compScore - a.compScore);
  state.compete.rows = rows;
  state.compete.page = 1;
  renderCompeteTable();
}

function renderCompeteTable() {
  const tbody = el('compete-tbody');
  if (!tbody) return;

  const { rows, page, pageSize, search } = state.compete;
  const q = normalizeGeneralQuery(search);
  const filtered = q ? rows.filter((r) => normalizeGeneralQuery(r.w).includes(q)) : rows;

  const effSize = Number(pageSize) || 50;
  const startIdx = (page - 1) * effSize;
  const slice = filtered.slice(startIdx, startIdx + effSize);

  tbody.innerHTML = slice.map((r, i) => {
    const bar = r.top.map((t, idx) =>
      `<div class="comp-bar-seg" style="width:${(t.pct * 100).toFixed(1)}%;background-color:${getSeriesColor(idx)}" title="${escapeHtml(t.w)}: ${fmtPct(t.pct, 1)}"></div>`
    ).join('');
    const labels = r.top.slice(0, 3).map((t, idx) =>
      `<span class="me-2 text-nowrap"><span class="d-inline-block rounded-circle me-1" style="width:8px;height:8px;background:${getSeriesColor(idx)}"></span>${escapeHtml(t.w)} (${fmtPct(t.pct, 0)})</span>`
    ).join('');

    return `
      <tr>
        <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
        <td class="fw-semibold">${escapeHtml(r.w)}</td>
        <td class="text-end num-col">${fmtInt(r.total)}</td>
        <td><div class="comp-bar-wrap">${bar}</div></td>
        <td class="text-end num-col">${fmtPct(r.p1, 1)}</td>
        <td class="text-end num-col">${fmtPct(r.p2, 1)}</td>
        <td class="text-end num-col fw-semibold">${fmtInt(Math.round(r.compScore))}</td>
        <td class="small">${labels}</td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="8" class="text-center text-body-secondary py-3">Không có danh từ nào đạt ngưỡng cạnh tranh hiện tại.</td></tr>';

  syncPagination({
    infoId: 'compete-pagination-info',
    ulId: 'compete-pagination',
    page,
    pageSize,
    total: filtered.length,
    onPage: (p) => {
      state.compete.page = p;
      renderCompeteTable();
    },
  });
}

// ============================================================================
// 7. MỤC 4 — KẾT HỢP Nc + V/A (logDice, xác suất có điều kiện, ΔP)
// ============================================================================
function computeVaRows() {
  const { ncEdges, ncTotals, targetTotals, grandTotal, isMerged } = state.filtered;
  const minCount = Math.max(1, parseInt(el('va-min-count')?.value || '20', 10) || 1);
  const posFilter = el('va-pos-filter')?.value || 'ALL';
  const rows = [];

  for (let ncIdx = 0; ncIdx < ncEdges.length; ncIdx += 1) {
    const edges = ncEdges[ncIdx];
    if (!edges) continue;
    const ncWord = state.raw.nc[ncIdx][0];
    const ncTot = ncTotals[ncIdx];

    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      if (e.cnt < minCount) continue;

      const isV = isMerged ? e.pos.includes('V') : e.pos === 'V';
      const isA = isMerged ? e.pos.includes('A') : e.pos === 'A';
      if (!isV && !isA) continue;
      if (posFilter === 'V' && !isV) continue;
      if (posFilter === 'A' && !isA) continue;

      const wTot = targetTotals.get(e.tid) || 0;
      const pWGivenNc = ncTot > 0 ? e.cnt / ncTot : 0;
      const pNcGivenW = wTot > 0 ? e.cnt / wTot : 0;

      const notNcTot = grandTotal - ncTot;
      const notWTot = grandTotal - wTot;
      const pWGivenNotNc = notNcTot > 0 ? (wTot - e.cnt) / notNcTot : 0;
      const pNcGivenNotW = notWTot > 0 ? (ncTot - e.cnt) / notWTot : 0;

      rows.push({
        ncWord,
        w: e.w,
        posLabel: e.posLabel,
        cnt: e.cnt,
        doc: e.doc,
        tfDoc: e.doc > 0 ? e.cnt / e.doc : 0,
        logDice: computeLogDice(e.cnt, ncTot, wTot),
        pWGivenNc,
        pNcGivenW,
        dpNcToW: pWGivenNc - pWGivenNotNc,
        dpWToNc: pNcGivenW - pNcGivenNotW,
      });
    }
  }

  rows.sort((a, b) => b.logDice - a.logDice || b.cnt - a.cnt);
  state.va.rows = rows;
  state.va.page = 1;
  renderVaTable();
}

function renderVaTable() {
  const tbody = el('va-tbody');
  if (!tbody) return;

  const { rows, page, pageSize, search } = state.va;
  const q = normalizeGeneralQuery(search);
  const filtered = q
    ? rows.filter((r) => normalizeGeneralQuery(r.ncWord).includes(q) || normalizeGeneralQuery(r.w).includes(q))
    : rows;

  const isMerged = state.filtered.isMerged;
  const effSize = Number(pageSize) || 50;
  const startIdx = (page - 1) * effSize;
  const slice = filtered.slice(startIdx, startIdx + effSize);

  tbody.innerHTML = slice.map((r, i) => `
    <tr>
      <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
      <td class="fw-semibold">${escapeHtml(r.ncWord)}</td>
      <td class="fw-semibold">${escapeHtml(r.w)}</td>
      <td>${escapeHtml(r.posLabel)}</td>
      <td class="text-end num-col">${fmtInt(r.cnt)}</td>
      <td class="text-end num-col col-doc-only ${isMerged ? 'd-none' : ''}">${fmtInt(r.doc)}</td>
      <td class="text-end num-col col-doc-only ${isMerged ? 'd-none' : ''}">${fmtDec(r.tfDoc, 2)}</td>
      <td class="text-end num-col fw-semibold">${fmtDec(r.logDice, 2)}</td>
      <td class="text-end num-col">${fmtPct(r.pWGivenNc, 2)}</td>
      <td class="text-end num-col">${fmtPct(r.pNcGivenW, 2)}</td>
      <td class="text-end num-col">${fmtDec(r.dpNcToW, 4)}</td>
      <td class="text-end num-col">${fmtDec(r.dpWToNc, 4)}</td>
    </tr>
  `).join('') || '<tr><td colspan="12" class="text-center text-body-secondary py-3">Không có kết hợp động/tính từ nào phù hợp.</td></tr>';

  syncPagination({
    infoId: 'va-pagination-info',
    ulId: 'va-pagination',
    page,
    pageSize,
    total: filtered.length,
    onPage: (p) => {
      state.va.page = p;
      renderVaTable();
    },
  });
}

// ============================================================================
// 8. MỤC 5 — TƯƠNG ĐỒNG TẬP DANH TỪ CỦA Nc (JACCARD, CHỈ Nc + N)
// ============================================================================
function computeJaccardRows() {
  const { ncEdges, isMerged } = state.filtered;
  const topK = Math.max(10, parseInt(el('jaccard-top-k')?.value || '100', 10) || 100);
  const minShared = Math.max(1, parseInt(el('jaccard-min-shared')?.value || '8', 10) || 1);
  const minSetSize = Math.min(20, Math.max(minShared, 5));

  const active = [];
  for (let ncIdx = 0; ncIdx < ncEdges.length; ncIdx += 1) {
    const edges = ncEdges[ncIdx];
    if (!edges) continue;

    const nounEdges = [];
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      const isN = isMerged ? e.pos.split('/').includes('N') : e.pos === 'N';
      if (isN) nounEdges.push(e);
    }
    if (nounEdges.length < minSetSize) continue;

    nounEdges.sort((a, b) => b.cnt - a.cnt);
    const topSet = new Set(nounEdges.slice(0, topK).map((e) => e.tid));
    active.push({ ncIdx, word: state.raw.nc[ncIdx][0], set: topSet, size: topSet.size });
  }

  const pairs = [];
  for (let i = 0; i < active.length; i += 1) {
    const a = active[i];
    for (let j = i + 1; j < active.length; j += 1) {
      const b = active[j];
      const smaller = a.size <= b.size ? a.set : b.set;
      const larger = a.size <= b.size ? b.set : a.set;
      let shared = 0;
      for (const tid of smaller) {
        if (larger.has(tid)) shared += 1;
      }
      if (shared < minShared) continue;
      const union = a.size + b.size - shared;
      if (union <= 0) continue;
      pairs.push({
        w1: a.word,
        w2: b.word,
        shared,
        sz1: a.size,
        sz2: b.size,
        jaccard: shared / union,
      });
    }
  }

  pairs.sort((x, y) => y.jaccard - x.jaccard || y.shared - x.shared);
  state.jaccard.rows = pairs.slice(0, 500);
  state.jaccard.page = 1;
  renderJaccardTable();
}

function renderJaccardTable() {
  const tbody = el('jaccard-tbody');
  if (!tbody) return;

  const { rows, page, pageSize, search } = state.jaccard;
  const q = normalizeGeneralQuery(search);
  const filtered = q
    ? rows.filter((r) => normalizeGeneralQuery(r.w1).includes(q) || normalizeGeneralQuery(r.w2).includes(q))
    : rows;

  const effSize = Number(pageSize) || 50;
  const startIdx = (page - 1) * effSize;
  const slice = filtered.slice(startIdx, startIdx + effSize);

  tbody.innerHTML = slice.map((r, i) => `
    <tr>
      <td class="text-end num-col text-body-secondary">${fmtInt(startIdx + i + 1)}</td>
      <td class="fw-semibold">${escapeHtml(r.w1)}</td>
      <td class="fw-semibold">${escapeHtml(r.w2)}</td>
      <td class="text-end num-col">${fmtInt(r.shared)}</td>
      <td class="text-end num-col">${fmtInt(r.sz1)}</td>
      <td class="text-end num-col">${fmtInt(r.sz2)}</td>
      <td class="text-end num-col fw-semibold">${fmtDec(r.jaccard, 4)}</td>
      <td>
        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 btn-compare-pair"
                data-w1="${escapeHtml(r.w1)}" data-w2="${escapeHtml(r.w2)}">Đối chiếu</button>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="8" class="text-center text-body-secondary py-3">Không có cặp loại từ nào đạt ngưỡng tương đồng.</td></tr>';

  tbody.querySelectorAll('.btn-compare-pair').forEach((btn) => {
    btn.addEventListener('click', () => {
      const w1 = btn.getAttribute('data-w1');
      const w2 = btn.getAttribute('data-w2');
      el('lookup-dir-nc').checked = true;
      toggleLookupDirection();
      el('lookup-nc-input').value = `${w1}, ${w2}`;
      el('lookup-nc-op').value = 'AND';
      el('lookup-pos-filter').value = 'N';
      runLookup();
      el('sec-lookup')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  syncPagination({
    infoId: 'jaccard-pagination-info',
    ulId: 'jaccard-pagination',
    page,
    pageSize,
    total: filtered.length,
    onPage: (p) => {
      state.jaccard.page = p;
      renderJaccardTable();
    },
  });
}

// ============================================================================
// 9. GẮN SỰ KIỆN GIAO DIỆN & KHỞI ĐỘNG
// ============================================================================
function toggleLookupDirection() {
  const dir = document.querySelector('input[name="lookup-direction"]:checked')?.value || 'nc_to_w';
  el('lookup-controls-nc')?.classList.toggle('d-none', dir !== 'nc_to_w');
  el('lookup-controls-w')?.classList.toggle('d-none', dir !== 'w_to_nc');
}

function bindEvents() {
  // Bộ lọc toàn cục
  [
    'global-nc-tier',
    'global-min-count',
    'global-min-docs',
    'global-include-kin',
    'global-include-common',
    'global-block-kin-va',
  ].forEach((id) => el(id)?.addEventListener('change', rebuildFilteredData));
  document.querySelectorAll('input[name="global-pos-mode"]').forEach((r) =>
    r.addEventListener('change', rebuildFilteredData)
  );

  // Mục 1: Tra cứu
  document.querySelectorAll('input[name="lookup-direction"]').forEach((r) =>
    r.addEventListener('change', () => {
      toggleLookupDirection();
      runLookup();
    })
  );
  el('btn-run-lookup')?.addEventListener('click', runLookup);
  el('btn-run-lookup-w')?.addEventListener('click', runLookup);
  el('lookup-nc-op')?.addEventListener('change', runLookup);
  el('lookup-pos-filter')?.addEventListener('change', runLookup);
  el('lookup-w-pos-filter')?.addEventListener('change', runLookup);
  el('lookup-nc-input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runLookup(); });
  el('lookup-w-input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runLookup(); });
  el('lookup-page-size')?.addEventListener('change', (e) => {
    state.lookup.pageSize = e.target.value;
    state.lookup.page = 1;
    renderLookupTable();
  });

  // Mục 2: Tổng quan năng sản
  el('overview-search')?.addEventListener('input', debounce((e) => {
    state.overview.search = e.target.value;
    state.overview.page = 1;
    renderOverviewTable();
  }));
  el('overview-page-size')?.addEventListener('change', (e) => {
    state.overview.pageSize = e.target.value;
    state.overview.page = 1;
    renderOverviewTable();
  });
  el('overview-table')?.querySelectorAll('th.sortable-col').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (state.overview.sortKey === key) {
        state.overview.sortDir = state.overview.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.overview.sortKey = key;
        state.overview.sortDir = key === 'w' ? 'asc' : 'desc';
      }
      renderOverviewTable();
    });
  });

  // Mục 3: Cạnh tranh
  el('compete-search')?.addEventListener('input', debounce((e) => {
    state.compete.search = e.target.value;
    state.compete.page = 1;
    renderCompeteTable();
  }));
  el('compete-min-total')?.addEventListener('change', computeCompeteRows);
  el('compete-min-p2')?.addEventListener('change', computeCompeteRows);

  // Mục 4: Nc + V/A
  el('va-search')?.addEventListener('input', debounce((e) => {
    state.va.search = e.target.value;
    state.va.page = 1;
    renderVaTable();
  }));
  el('va-pos-filter')?.addEventListener('change', (e) => {
    state.va.posFilter = e.target.value;
    computeVaRows();
  });
  el('va-min-count')?.addEventListener('change', computeVaRows);

  // Mục 5: Jaccard
  el('jaccard-search')?.addEventListener('input', debounce((e) => {
    state.jaccard.search = e.target.value;
    state.jaccard.page = 1;
    renderJaccardTable();
  }));
  el('btn-recalc-jaccard')?.addEventListener('click', computeJaccardRows);
}

async function init() {
  bindEvents();
  toggleLookupDirection();
  showTopicBannerLoading('Đang nạp dữ liệu thống kê kết hợp loại từ (Nc)...');

  try {
    const data = await fetchJson(DATA_URL, { cache: 'no-cache' });
    state.raw = data;

    const metaEl = el('meta-generated-at');
    if (metaEl && data.summary?.generated_at) {
      metaEl.textContent = `Xuất lúc: ${data.summary.generated_at}`;
    }

    buildStaticIndices(data);
    rebuildFilteredData();
    hideTopicBanner();
  } catch (err) {
    console.error('Không thể tải dữ liệu loại từ:', err);
    showTopicBannerError(`Không thể nạp tệp dữ liệu ${DATA_URL} (${err.message}).`);
  }
}

document.addEventListener('DOMContentLoaded', init);