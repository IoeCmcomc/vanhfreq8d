/**
 * web/assets/js/table_view.js
 * Hiển thị Bảng tần suất chính, thanh chú giải nhãn phân loại và điều khiển phân trang
 * cho từ điển tần suất VanhFreq8D (vanhfreq8d).
 */

import {
  escapeHtml,
  formatDominantDomain,
  formatMetricBySpec,
  formatNumberVi,
  formatPosTooltip,
  getMetricValueForView,
  isEffectiveHideNpFw,
  isItemInCompare,
  renderCompactFlagCellHtml,
} from './common.js';

import {
  buildProfileUrl,
  shouldHandleClientNavigation,
} from './router.js';

let activeFlagPopovers = [];
let popoverOutsideHandlerBound = false;

function disposeFlagPopovers() {
  for (let i = 0; i < activeFlagPopovers.length; i += 1) {
    activeFlagPopovers[i].dispose();
  }
  activeFlagPopovers = [];
}

function initFlagPopovers(containerEl) {
  disposeFlagPopovers();
  if (!containerEl || typeof window.bootstrap?.Popover !== 'function') return;

  if (!popoverOutsideHandlerBound) {
    document.addEventListener('click', (e) => {
      if (activeFlagPopovers.length === 0) return;
      const clickedBtn = e.target.closest('.lex-flag-more-btn');
      const clickedPopover = e.target.closest('.popover');
      if (clickedPopover) return;

      activeFlagPopovers.forEach((pop) => {
        if (!clickedBtn || pop._element !== clickedBtn) {
          pop.hide();
        }
      });
    });
    popoverOutsideHandlerBound = true;
  }

  containerEl.querySelectorAll('[data-bs-toggle="popover"]').forEach((btn) => {
    const instance = new window.bootstrap.Popover(btn, {
      container: 'body',
      sanitize: false,
    });
    activeFlagPopovers.push(instance);
  });
}

function formatMergedMembersTitle(mm) {
  if (!mm) return '';
  if (Array.isArray(mm)) {
    return mm.length > 0 ? `Biến thể gộp: ${mm.join(', ')}` : '';
  }
  return String(mm).trim() ? `Biến thể gộp: ${mm}` : '';
}

// ============================================================================
// 2. TIÊU ĐỀ CỘT & NỘI DUNG BẢNG TẦN SUẤT
// ============================================================================

// function getActiveColumnKeys(domainId, mode) {
  // const scopePrefix = domainId === 0 ? 'global' : 'domain';
  // const modeSuffix = mode === 'merged' ? 'merged' : 'split';
  // return COLUMN_LAYOUTS[`${scopePrefix}_${modeSuffix}`];
// }

// function buildSchemaLookup(meta) {
  // const map = new Map();
  // const list = meta?.metrics_schema || [];
  // for (let i = 0; i < list.length; i += 1) {
    // map.set(list[i].key, list[i]);
  // }
  // return map;
// }

function getAlignClassFromSpec(colKey, spec) {
  if (colKey === 'cmp') return 'text-center';
  if (colKey === 'fl') return 'text-start';
  if (spec?.align === 'right') return 'text-end';
  if (spec?.align === 'center') return 'text-center';
  return 'text-start';
}

function renderTableHeader(theadEl, colKeys, filters, schemaRegistry, onSortChange) {
  const { domainId, mode, sortKey, sortDir } = filters;

  const thHtml = colKeys.map((colKey) => {
    if (colKey === 'cmp') {
      return '<th class="text-center" style="width:38px" title="Chọn đối chiếu tối đa 8 từ"><i class="bi bi-columns-gap"></i></th>';
    }
    if (colKey === 'fl') {
      return '<th style="min-width:130px" title="Nhãn từ điển và phân loại từ vựng">Nhãn phân loại</th>';
    }

    const spec = schemaRegistry.getSpec(colKey, mode) || {};
    const label = spec.table_header || colKey;
    const desc = spec.description || label;
    const alignClass = getAlignClassFromSpec(colKey, spec);
    const minW = spec.min_width ? `min-width:${spec.min_width}px;` : '';

    if (!schemaRegistry.isSortable(colKey, domainId, mode)) {
      return `<th class="${alignClass}" style="${minW}" title="${escapeHtml(desc)}">${escapeHtml(label)}</th>`;
    }

    const isSorted = sortKey === colKey;
    const sortIcon = isSorted
      ? sortDir === 'asc'
        ? '<i class="bi bi-sort-up ms-1 text-primary"></i>'
        : '<i class="bi bi-sort-down ms-1 text-primary"></i>'
      : '<i class="bi bi-arrow-down-up ms-1 opacity-25"></i>';

    return `<th class="${alignClass} sortable-col" data-sort-key="${colKey}" style="${minW}" title="${escapeHtml(desc)}">${escapeHtml(label)}${sortIcon}</th>`;
  });

  theadEl.innerHTML = `<tr>${thHtml.join('')}</tr>`;

  theadEl.querySelectorAll('th.sortable-col').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort-key');
      if (key && typeof onSortChange === 'function') {
        onSortChange(key);
      }
    });
  });
}

function renderCellByKey(colKey, entry, filters, meta, schemaRegistry) {
  const { rank, item } = entry;
  const { domainId, mode } = filters;
  const legendItems = meta?.flag_legend || [];

  switch (colKey) {
    case 'rank':
      return `<td class="text-end num-col text-body-secondary">${rank.toLocaleString('vi-VN')}</td>`;

    case 'cmp': {
      const posForCmp = mode === 'split' ? item.p : null;
      const inCmp = isItemInCompare(item.w, mode, posForCmp);
      const btnClass = inCmp ? 'btn-primary' : 'btn-outline-secondary';
      const iconClass = inCmp ? 'bi-check2' : 'bi-plus-lg';
      const title = inCmp ? 'Bỏ khỏi danh sách so sánh' : 'Thêm vào danh sách so sánh';
      return `<td class="text-center">
        <button type="button" class="btn ${btnClass} btn-sm py-0 px-1 btn-row-compare" title="${title}">
          <i class="bi ${iconClass}"></i>
        </button>
      </td>`;
    }

    case 'w': {
      const starBadge =
        item.st === 1
          ? ' <span class="badge text-bg-warning fw-normal ms-1" title="Mục từ đánh dấu cần rà soát (*)">*</span>'
          : '';
      const mmTitle = formatMergedMembersTitle(item.mm);
      const mmBadge = mmTitle
        ? ` <span class="text-body-secondary small ms-1" title="${escapeHtml(mmTitle)}"><i class="bi bi-layers"></i></span>`
        : '';
      const posForUrl = mode === 'split' ? item.p : null;
      const profileHref = buildProfileUrl(item.w, mode, posForUrl);
      return `<td>
        <a href="${escapeHtml(profileHref)}" class="word-link" data-word="${escapeHtml(item.w)}" data-pos="${escapeHtml(item.p)}">${escapeHtml(item.w)}</a>${starBadge}${mmBadge}
      </td>`;
    }

    case 'p':
      if (mode === 'split') {
        const posTip = formatPosTooltip(item.p, meta);
        return `<td class="text-center"><span class="badge text-bg-light border text-body fw-medium" title="${escapeHtml(posTip)}">${escapeHtml(item.p)}</span></td>`;
      }
      return `<td class="text-center small text-body-secondary">${escapeHtml(item.p)}</td>`;

    case 'fl': {
      const compactHtml = renderCompactFlagCellHtml(item.fl, legendItems);
      return compactHtml
        ? `<td>${compactHtml}</td>`
        : '<td><span class="text-body-tertiary">–</span></td>';
    }

    case 'dom': {
      const domVal = getMetricValueForView(item, 'dom', domainId);
      const formatted = formatDominantDomain(domVal, meta);
      return formatted === '—'
        ? '<td class="small"><span class="text-body-tertiary">—</span></td>'
        : `<td class="small">${escapeHtml(formatted)}</td>`;
    }

    default: {
      const spec = schemaRegistry.getSpec(colKey, mode) || {};
      const val = getMetricValueForView(item, colKey, domainId);
      const formatted = formatMetricBySpec(val, spec, meta);
      const isNumeric = ['int', 'float1', 'float2', 'float4', 'pct1', 'lift'].includes(spec.format_type);
      return `<td class="${isNumeric ? 'text-end num-col' : 'text-start'}">${formatted}</td>`;
    }
  }
}

// ============================================================================
// 3. PHÂN TRANG & TÓM TẮT KẾT QUẢ
// ============================================================================

function buildPageWindow(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);

  const result = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push('...');
    }
    result.push(sorted[i]);
  }
  return result;
}

function renderPagination(totalRows, currentPage, pageSize, onPageChange) {
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const infoEl = document.getElementById('pagination-info');
  if (infoEl) {
    infoEl.textContent = `Trang ${safePage.toLocaleString('vi-VN')} / ${totalPages.toLocaleString('vi-VN')}`;
  }

  const jumpForm = document.getElementById('page-jump-form');
  const jumpInput = document.getElementById('page-jump-input');
  if (jumpForm && jumpInput) {
    if (totalPages <= 1) {
      jumpForm.classList.add('d-none');
      jumpForm.onsubmit = null;
    } else {
      jumpForm.classList.remove('d-none');
      jumpInput.max = String(totalPages);
      jumpInput.value = '';
      jumpInput.placeholder = `1–${totalPages}`;

      jumpForm.onsubmit = (e) => {
        e.preventDefault();
        const rawVal = Number(jumpInput.value);
        if (!Number.isFinite(rawVal) || rawVal < 1) {
          jumpInput.focus();
          return;
        }
        const targetPage = Math.min(Math.max(1, Math.trunc(rawVal)), totalPages);
        jumpInput.value = '';
        if (targetPage !== safePage) {
          onPageChange?.(targetPage);
        }
      };
    }
  }

  const controlsEl = document.getElementById('pagination-controls');
  if (!controlsEl) return;

  if (totalPages <= 1) {
    controlsEl.innerHTML = '';
    return;
  }

  const windowItems = buildPageWindow(safePage, totalPages);
  const itemsHtml = [];

  itemsHtml.push(`
    <li class="page-item ${safePage === 1 ? 'disabled' : ''}">
      <button class="page-link" type="button" data-page="${safePage - 1}" aria-label="Trang trước">«</button>
    </li>
  `);

  for (let i = 0; i < windowItems.length; i += 1) {
    const token = windowItems[i];
    if (token === '...') {
      itemsHtml.push('<li class="page-item disabled"><span class="page-link">…</span></li>');
    } else {
      const activeCls = token === safePage ? 'active' : '';
      itemsHtml.push(`
        <li class="page-item ${activeCls}">
          <button class="page-link" type="button" data-page="${token}">${token}</button>
        </li>
      `);
    }
  }

  itemsHtml.push(`
    <li class="page-item ${safePage === totalPages ? 'disabled' : ''}">
      <button class="page-link" type="button" data-page="${safePage + 1}" aria-label="Trang sau">»</button>
    </li>
  `);

  controlsEl.innerHTML = itemsHtml.join('');

  controlsEl.querySelectorAll('button.page-link[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPage = Number(btn.getAttribute('data-page'));
      if (targetPage >= 1 && targetPage <= totalPages && targetPage !== safePage) {
        onPageChange?.(targetPage);
      }
    });
  });
}

function updateResultSummary(totalRows, startIdx, endIdx, filters, meta) {
  const summaryEl = document.getElementById('table-result-summary');
  if (!summaryEl) return;

  const modeLabel = filters.mode === 'split' ? 'Tách POS' : 'Gộp POS';
  const notes = [modeLabel];

  const starredTotal =
    filters.mode === 'split'
      ? Number(meta?.lexicon_counts?.split_starred || 0)
      : Number(meta?.lexicon_counts?.merged_starred || 0);

  if (starredTotal > 0) {
    notes.push(
      filters.showStarred
        ? `hiện cả ${starredTotal.toLocaleString('vi-VN')} mục (*)`
        : `ẩn ${starredTotal.toLocaleString('vi-VN')} mục (*)`
    );
  }

  if (isEffectiveHideNpFw(filters)) {
    notes.push('ẩn Np & FW');
  }

  if (filters.mode === 'merged' && filters.posFilter !== 'ALL') {
    notes.push(`đang hiện số liệu gộp cả từ có chứa ${filters.posFilter} – chuyển sang Tách POS để xem riêng`);
  }

  const noteStr = ` (${notes.join(' · ')})`;

  if (totalRows === 0) {
    summaryEl.textContent = `Không có mục từ nào khớp bộ lọc${noteStr}`;
    return;
  }

  summaryEl.textContent =
    `Hiển thị ${(startIdx + 1).toLocaleString('vi-VN')}–${endIdx.toLocaleString('vi-VN')} ` +
    `trong tổng số ${totalRows.toLocaleString('vi-VN')} mục từ${noteStr}`;
}

// ============================================================================
// 4. HÀM DỰNG BẢNG TẦN SUẤT CHÍNH (EXPORT)
// ============================================================================

/**
 * Dựng toàn bộ Bảng tần suất chính theo trạng thái `appState`.
 * @param {object} appState
 * @param {object} callbacks { onSortChange, onPageChange, onOpenProfile, onToggleCompare }
 */
export function renderLexiconTable(appState, callbacks = {}) {
  const theadEl = document.getElementById('lexicon-thead');
  const tbodyEl = document.getElementById('lexicon-tbody');
  if (!theadEl || !tbodyEl) return;

  const { meta, schemaRegistry, filters, rankedRows, pageSize } = appState;
  const colKeys = schemaRegistry.getMasterColumns(filters.domainId, filters.mode);

  // 1. Dựng hàng tiêu đề cột
  renderTableHeader(theadEl, colKeys, filters, schemaRegistry, callbacks.onSortChange);

  // 2. Tính phân trang & cắt lát dữ liệu hiển thị
  const totalRows = rankedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(Math.max(1, appState.currentPage), totalPages);
  appState.currentPage = safePage;

  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalRows);
  const pageEntries = rankedRows.slice(startIdx, endIdx);

  updateResultSummary(totalRows, startIdx, endIdx, filters, meta);
  renderPagination(totalRows, safePage, pageSize, callbacks.onPageChange);

  // 3. Dựng thân bảng
  disposeFlagPopovers();
  if (pageEntries.length === 0) {
    tbodyEl.innerHTML = `
      <tr>
        <td colspan="${colKeys.length}" class="text-center text-body-secondary py-4">
          Không tìm thấy mục từ phù hợp với điều kiện lọc hiện tại.
        </td>
      </tr>
    `;
    return;
  }

  const rowsHtml = pageEntries.map((entry, idx) => {
    const cells = colKeys
      .map((ck) => renderCellByKey(ck, entry, filters, meta, schemaRegistry))
      .join('');
    return `<tr data-page-idx="${idx}">${cells}</tr>`;
  });

  tbodyEl.innerHTML = rowsHtml.join('');
  initFlagPopovers(tbodyEl);

  // 4. Gắn sự kiện mở Hồ sơ chi tiết và nút So sánh trên từng hàng
  tbodyEl.querySelectorAll('a.word-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (!shouldHandleClientNavigation(e)) return;
      e.preventDefault();
      const word = link.getAttribute('data-word');
      const pos = filters.mode === 'split' ? link.getAttribute('data-pos') : null;
      if (word && typeof callbacks.onOpenProfile === 'function') {
        callbacks.onOpenProfile(word, filters.mode, pos);
      }
    });
  });

  tbodyEl.querySelectorAll('button.btn-row-compare').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tr = btn.closest('tr');
      const pageIdx = Number(tr?.getAttribute('data-page-idx'));
      const entry = pageEntries[pageIdx];
      if (entry && typeof callbacks.onToggleCompare === 'function') {
        callbacks.onToggleCompare(entry.item);
      }
    });
  });
}