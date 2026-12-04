/**
 * web/assets/js/search_filter.js
 * Bộ lọc và xếp hạng động cho từ điển tần suất VanhFreq8D (vanhfreq8d).
 */

import {
  getMetricValueForView,
  isEffectiveHideNpFw,
  makeProfileLookupKey,
  normalizeGeneralQuery,
  resolveRowView,
} from './common.js';

/**
 * Tính và lưu đệm thứ hạng gốc theo Điểm sử dụng (`u`) giảm dần
 * chỉ phụ thuộc vào chế độ POS (`rows` của split/merged) và `domainId`.
 * @param {object[]} rows
 * @param {number} domainId
 * @returns {Map<number, number>} Ánh xạ `item.id -> rank`
 */
function getBaseRankMap(rows, domainId, mode, hideNpFw) {
  if (!rows._baseRankCache) {
    rows._baseRankCache = new Map();
  }
  const cacheKey = `${domainId}:${hideNpFw ? 1 : 0}`;
  if (rows._baseRankCache.has(cacheKey)) {
    return rows._baseRankCache.get(cacheKey);
  }

  const scopeItems = [];
  for (let i = 0; i < rows.length; i += 1) {
    const rawItem = rows[i];
    if (hideNpFw) {
      if (mode === 'split' && (rawItem.p === 'Np' || rawItem.p === 'FW')) {
        continue;
      }
      if (mode === 'merged' && rawItem.nf?.only === 1) {
        continue;
      }
    }

    const effItem = resolveRowView(rawItem, mode, hideNpFw);
    if (domainId > 0) {
      const domFreq = getMetricValueForView(effItem, 'f', domainId);
      if (domFreq === null || domFreq <= 0) continue;
    }
    scopeItems.push(effItem);
  }

  scopeItems.sort((a, b) => {
    const uA = Number(getMetricValueForView(a, 'u', domainId) ?? 0);
    const uB = Number(getMetricValueForView(b, 'u', domainId) ?? 0);
    if (uA !== uB) return uB - uA;

    const fA = Number(getMetricValueForView(a, 'f', domainId) ?? 0);
    const fB = Number(getMetricValueForView(b, 'f', domainId) ?? 0);
    if (fA !== fB) return fB - fA;

    return a.id - b.id;
  });

  const rankMap = new Map();
  for (let idx = 0; idx < scopeItems.length; idx += 1) {
    rankMap.set(scopeItems[idx].id, idx + 1);
  }

  rows._baseRankCache.set(cacheKey, rankMap);
  return rankMap;
}

/**
 * Lọc, sắp xếp và gắn thứ hạng gốc (`rank`) theo chế độ POS và Miền hiện tại.
 * @param {object[]} rows Danh sách mục từ đã hydrate
 * @param {object} filterState Trạng thái bộ lọc
 * @returns {object[]} Danh sách bản ghi kèm thuộc tính `rank` cố định theo (POS mode, domainId)
 */
export function filterAndRankLexicon(rows, filterState) {
  const {
    mode = 'split',
    domainId = 0,
    posFilter = 'ALL',
    flagFilter = 'ALL',
    showStarred = false,
    visibleFlagsMask = ~0,
    query = '',
    matchMode = 'contains',
    sortKey = 'u',
    sortDir = 'desc',
  } = filterState;

  const effectiveHideNpFw = isEffectiveHideNpFw(filterState);
  const baseRankMap = getBaseRankMap(rows, domainId, mode, effectiveHideNpFw);

  const trimmedQuery = query.trim();
  const normQueryGen = trimmedQuery ? normalizeGeneralQuery(trimmedQuery) : '';
  const normQueryNp = trimmedQuery ? makeProfileLookupKey(trimmedQuery) : '';

  const flagMask =
    flagFilter !== 'ALL' && flagFilter !== 'NONE' ? Number(flagFilter) : 0;

  const filtered = [];

  for (let i = 0; i < rows.length; i += 1) {
    const rawItem = rows[i];

    // 1. Lọc mục từ cần rà soát (*)
    if (!showStarred && rawItem.st === 1) {
      continue;
    }

    // 2. Ẩn Np & FW (bỏ qua nếu người dùng đang chủ động chọn lọc riêng Np hoặc FW)
    if (effectiveHideNpFw) {
      if (mode === 'split' && (rawItem.p === 'Np' || rawItem.p === 'FW')) {
        continue;
      }
      if (mode === 'merged' && rawItem.nf?.only === 1) {
        continue;
      }
    }

    const item = resolveRowView(rawItem, mode, effectiveHideNpFw);

    // 3. Lọc theo phạm vi miền (nếu chọn 1 miền cụ thể, chỉ giữ từ có xuất hiện trong miền đó)
    if (domainId > 0) {
      const domFreq = getMetricValueForView(item, 'f', domainId);
      if (domFreq === null || domFreq <= 0) {
        continue;
      }
    }

    // 4. Lọc theo nhãn từ loại (POS)
    if (posFilter !== 'ALL') {
      if (mode === 'split') {
        if (item.p !== posFilter) continue;
      } else {
        // Trong chế độ Gộp POS, item.p có dạng "V, N"
        const posParts = item.p.split(',').map((s) => s.trim());
        if (!posParts.includes(posFilter)) continue;
      }
    }

    // 5. Lọc theo nhãn cờ hiệu (LexiconFlag bitmask)
    if (flagFilter === 'NONE') {
      if ((item.fl & visibleFlagsMask) !== 0) continue;
    } else if (flagMask > 0) {
      if ((item.fl & flagMask) === 0) continue;
    }

    // 6. Lọc theo từ khóa tìm kiếm đã chuẩn hóa
    if (trimmedQuery) {
      const isSplitNp = mode === 'split' && item.p === 'Np';
      const targetKey = isSplitNp ? item._npKey : item._genKey;
      const needle = isSplitNp ? normQueryNp : normQueryGen;

      if (matchMode === 'exact') {
        if (targetKey !== needle) continue;
      } else if (matchMode === 'starts') {
        if (!targetKey.startsWith(needle)) continue;
      } else if (!targetKey.includes(needle)) {
        continue;
      }
    }

    filtered.push(item);
  }

  // Sắp xếp theo cột đang chọn
  const dirFactor = sortDir === 'asc' ? 1 : -1;
  const collator = new Intl.Collator('vi', { sensitivity: 'base' });

  filtered.sort((a, b) => {
    const valA = getMetricValueForView(a, sortKey, domainId);
    const valB = getMetricValueForView(b, sortKey, domainId);

    if (sortKey === 'w' || sortKey === 'p') {
      const cmp = collator.compare(String(valA ?? ''), String(valB ?? ''));
      if (cmp !== 0) return cmp * dirFactor;
    } else {
      const numA = valA === null || valA === undefined ? -Infinity : Number(valA);
      const numB = valB === null || valB === undefined ? -Infinity : Number(valB);
      if (numA !== numB) {
        return (numA - numB) * dirFactor;
      }
    }

    // Tiêu chí phụ ổn định thứ hạng khi đồng điểm: điểm sử dụng -> tần suất thô -> ID
    const uA = Number(getMetricValueForView(a, 'u', domainId) ?? 0);
    const uB = Number(getMetricValueForView(b, 'u', domainId) ?? 0);
    if (uA !== uB) return uB - uA;

    const fA = Number(getMetricValueForView(a, 'f', domainId) ?? 0);
    const fB = Number(getMetricValueForView(b, 'f', domainId) ?? 0);
    if (fA !== fB) return fB - fA;

    return a.id - b.id;
  });

  // Gắn thứ hạng gốc theo (Chế độ POS, Miền, Ẩn Np/FW)
  const ranked = new Array(filtered.length);
  for (let idx = 0; idx < filtered.length; idx += 1) {
    const item = filtered[idx];
    ranked[idx] = {
      rank: baseRankMap.get(item.id) ?? idx + 1,
      item,
    };
  }

  return ranked;
}