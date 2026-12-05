/**
 * web/assets/js/common.js
 * Tầng dùng chung duy nhất cho từ điển tần suất VanhFreq8D (vanhfreq8d):
 * - Trạng thái toàn cục (AppState) & quản lý danh sách so sánh (cắt phụ thuộc vòng)
 * - Chuẩn hóa chuỗi tiếng Việt & băm FNV-1a 32-bit
 * - Giải nén dữ liệu chỉ mục và ánh xạ lược đồ cột động từ meta.json
 * - Tiện ích định dạng số, tên miền, chỉ số và dựng huy hiệu nhãn phân loại
 */

import {
  IYNormalizer,
  normalizeTonePlacementNewStyle,
} from '../../thuvien/ctnx_misc_trimmed.js';
import {
  computeDomainMetricFromTuple,
  computeGlobalDerivedMetric,
} from './metrics.js';

export const MAX_COMPARE_ITEMS = 8;
export const DEFAULT_NUM_SHARDS = 256;

// ============================================================================
// 1. TRẠNG THÁI TOÀN CỤC & QUẢN LÝ DANH SÁCH SO SÁNH
// ============================================================================

export const AppState = {
  meta: null,
  schemaRegistry: null, // Được khởi tạo từ buildSchemaRegistry(meta)
  datasets: {
    split: null,
    merged: null,
  },
  shardCache: new Map(), // shardName -> Promise<object> | object

  activeView: 'table', // 'table' | 'profile' | 'compare' | 'about'
  previousView: 'table',

  filters: {
    mode: 'split', // 'split' | 'merged'
    domainId: 0, // 0 = Toàn ngữ liệu, 1..8 = Miền cụ thể
    posFilter: 'ALL',
    flagFilter: 'ALL',
    showStarred: false,
    hideNpFw: false,
    query: '',
    matchMode: 'exact',
    sortKey: 'u',
    sortDir: 'desc',
  },

  requestToken: 0,
  rankedRows: [],
  currentPage: 1,
  pageSize: 50,

  currentProfileTarget: null, // { word, mode: 'split'|'merged', pos: string|null }
  compareList: [], // [{ id, word, mode, pos, label }]
};

export function makeCompareId(word, mode, pos) {
  const norm = makeProfileLookupKey(word);
  return mode === 'merged' ? `merged:${norm}` : `split:${norm}:${pos || ''}`;
}

export function isItemInCompare(word, mode, pos) {
  const cid = makeCompareId(word, mode, pos);
  return AppState.compareList.some((x) => x.id === cid);
}

export function updateCompareBadge() {
  const badge = document.getElementById('compare-count-badge');
  if (badge) {
    badge.textContent = String(AppState.compareList.length);
  }
}

export function addToCompare({ word, mode, pos }) {
  const cid = makeCompareId(word, mode, pos);
  if (AppState.compareList.some((x) => x.id === cid)) {
    return false;
  }
  if (AppState.compareList.length >= MAX_COMPARE_ITEMS) {
    alert(`Chỉ có thể so sánh tối đa ${MAX_COMPARE_ITEMS} từ cùng lúc.`);
    return false;
  }

  const label = mode === 'merged' ? `${word} [Gộp POS]` : `${word} (${pos})`;
  AppState.compareList.push({ id: cid, word, mode, pos, label });
  updateCompareBadge();
  return true;
}

export function removeCompareItemById(cid) {
  const prevLen = AppState.compareList.length;
  AppState.compareList = AppState.compareList.filter((x) => x.id !== cid);
  if (AppState.compareList.length !== prevLen) {
    updateCompareBadge();
    return true;
  }
  return false;
}

export function clearCompareItems() {
  AppState.compareList = [];
  updateCompareBadge();
}

export function setCompareItems(items) {
  AppState.compareList = Array.isArray(items) ? items.slice(0, MAX_COMPARE_ITEMS) : [];
  updateCompareBadge();
}

// ============================================================================
// 2. CHUẨN HÓA TIẾNG VIỆT & HÀM BĂM FNV-1a 32-BIT
// ============================================================================

const _defaultIYNormalizer = IYNormalizer.fromPresetStyle('sinoviet_hklmqt_y', {
  ignoreLikelyProperNouns: false,
  maxReplCacheSize: 4096,
});

/**
 * Hàm băm tất định FNV-1a 32-bit trên chuỗi UTF-8 (khớp 100% với Python).
 * @param {string} text
 * @returns {number}
 */
export function fnv1a32Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Trả về tên tệp mảnh hồ sơ (`00.json` .. `ff.json`) từ khóa chuẩn hóa.
 * @param {string} normKey
 * @param {number} numShards
 * @returns {string}
 */
export function getProfileShardName(normKey, numShards = DEFAULT_NUM_SHARDS) {
  const shardIdx = fnv1a32Utf8(normKey) % numShards;
  const hexWidth = Math.max(2, (numShards - 1).toString(16).length);
  return `${shardIdx.toString(16).padStart(hexWidth, '0')}.json`;
}

/**
 * Tạo khóa tra cứu hồ sơ chi tiết (NFC, chuẩn dấu thanh mới, đồng nhất Đ/Ð, giữ i/y).
 * @param {string} word
 * @returns {string}
 */
export function makeProfileLookupKey(word) {
  if (!word) return '';
  const cleaned = String(word)
    .normalize('NFC')
    .replace(/Ð/g, 'Đ')
    .replace(/ð/g, 'đ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return normalizeTonePlacementNewStyle(cleaned);
}

/**
 * Chuẩn hóa chuỗi tìm kiếm từ vựng thông thường (đồng nhất dấu thanh & quy tắc i/y).
 * @param {string} text
 * @returns {string}
 */
export function normalizeGeneralQuery(text) {
  if (!text) return '';
  const cleaned = String(text)
    .normalize('NFC')
    .replace(/Ð/g, 'Đ')
    .replace(/ð/g, 'đ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return '';
  return _defaultIYNormalizer.replace(normalizeTonePlacementNewStyle(cleaned));
}

// ============================================================================
// 3. LƯỢC ĐỒ CỘT ĐỘNG & GIẢI NÉN DỮ LIỆU CHỈ MỤC
// ============================================================================

const DEFAULT_DOMAIN_TUPLE_SCHEMA = Object.freeze(['f', 'jd', 'dc']);
const NF_TUPLE_KEYS = Object.freeze(['f', 'pb', 'dd', 'jd', 'u', 'p', 'mm', 'd']);
const FALLBACK_SHORT_KEY = Object.freeze({
  rank: 'rank',
  word: 'w',
  pos: 'p',
  pos_list: 'p',
  usage_score: 'u',
  raw_count: 'f',
  f_adj: 'fa',
  pmw: 'pmw',
  pmw_bal: 'pb',
  zipf_bal: 'zb',
  keyness: 'keyness',
  d_domain: 'dd',
  dominant_domain: 'dom',
  juilland_d: 'jd',
  doc_count: 'dc',
  tf_per_doc: 'tpd',
  logic_unit_count: 'lu',
});

/**
 * Xây dựng bộ tra cứu lược đồ từ `meta.metrics_schema` làm nguồn chân lý duy nhất.
 * @param {object} meta
 */
export function buildSchemaRegistry(meta) {
  const byKey = new Map();
  const byShortKey = new Map();
  const specs = Array.isArray(meta?.metrics_schema) ? meta.metrics_schema : [];

  for (let i = 0; i < specs.length; i += 1) {
    const raw = specs[i];
    const shortKey = raw.short_key || FALLBACK_SHORT_KEY[raw.key] || raw.key;
    const spec = { ...raw, short_key: shortKey };
    byKey.set(spec.key, spec);
    if (!byShortKey.has(shortKey)) {
      byShortKey.set(shortKey, spec);
    }
  }

  return {
    specs,
    byKey,
    byShortKey,
    getSpec(keyOrShortKey, mode = 'split') {
      if (keyOrShortKey === 'p') {
        return byKey.get(mode === 'merged' ? 'pos_list' : 'pos') || byShortKey.get('p');
      }
      return byKey.get(keyOrShortKey) || byShortKey.get(keyOrShortKey) || null;
    },
    getMasterColumns(domainId, mode) {
      const scope = domainId === 0 ? 'global' : 'domain';
      const mergePos = mode === 'merged';
      const cols = ['rank', 'cmp'];

      for (let i = 0; i < specs.length; i += 1) {
        const s = specs[i];
        if (!Array.isArray(s.views) || !s.views.includes('master')) continue;
        if (s.key === 'rank') continue;
        if (Array.isArray(s.allowed_scopes) && !s.allowed_scopes.includes(scope)) continue;
        if (mergePos && s.pos_mode === 'split_only') continue;
        if (!mergePos && s.pos_mode === 'merged_only') continue;

        const sk = s.short_key || FALLBACK_SHORT_KEY[s.key] || s.key;
        cols.push(sk);
        if (sk === 'p') {
          cols.push('fl');
        }
      }
      return cols;
    },
    isSortable(shortKey, domainId, mode) {
      if (shortKey === 'w' || shortKey === 'p') return true;
      const spec = this.getSpec(shortKey, mode);
      if (!spec || !spec.sortable) return false;
      const scope = domainId === 0 ? 'global' : 'domain';
      const mergePos = mode === 'merged';
      if (Array.isArray(spec.allowed_scopes) && !spec.allowed_scopes.includes(scope)) return false;
      if (mergePos && spec.pos_mode === 'split_only') return false;
      if (!mergePos && spec.pos_mode === 'merged_only') return false;
      return true;
    },
  };
}

/**
 * Tạo hàm giải nén một hàng mảng JSON sang đối tượng chuẩn hóa dựa theo mảng `columns` của tệp JSON.
 * @param {string[]} columns
 * @param {string[]} domainTupleSchema
 * @param {object} meta
 */
export function createRowHydrator(
  columns,
  domainTupleSchema = DEFAULT_DOMAIN_TUPLE_SCHEMA,
  meta = null
) {
  const domainTupleIndex = {};
  (domainTupleSchema || DEFAULT_DOMAIN_TUPLE_SCHEMA).forEach((k, idx) => {
    domainTupleIndex[k] = idx;
  });

  const posIdToCode = new Map();
  (meta?.pos_tags || []).forEach((t) => {
    posIdToCode.set(Number(t.id), t.code);
  });

  const colNames = Array.isArray(columns) ? columns : [];

  return function hydrateRow(rawRow) {
    const obj = {
      pid: null,
      dc: null,
      tpd: null,
      lu: null,
      d: {},
      nf: null,
      _domainIdx: domainTupleIndex,
    };

    for (let i = 0; i < colNames.length; i += 1) {
      obj[colNames[i]] = rawRow[i];
    }
    if (!obj.d || typeof obj.d !== 'object') {
      obj.d = {};
    }

    if (obj.p === undefined && obj.pid !== null) {
      obj.p = posIdToCode.get(Number(obj.pid)) || 'X';
    }

    const word = String(obj.w ?? '');
    obj.w = word;
    obj.p = String(obj.p ?? '—');
    obj._npKey = makeProfileLookupKey(word);
    obj._genKey = normalizeGeneralQuery(word);
    return obj;
  };
}

/**
 * Trích xuất hoặc tự tính giá trị chỉ số theo phạm vi miền (0 = toàn ngữ liệu, 1..8 = miền cụ thể).
 * @param {object} item Bản ghi đã hydrate
 * @param {string} metricKey Khóa rút gọn ('u', 'f', 'pmw', 'keyness'...)
 * @param {number} domainId
 */
export function getMetricValueForView(item, metricKey, domainId) {
  if (metricKey === 'w' || metricKey === 'p') {
    return item[metricKey];
  }
  if (domainId === 0) {
    const direct = item[metricKey];
    if (direct !== undefined && direct !== null) {
      return direct;
    }
    return computeGlobalDerivedMetric(item, metricKey, AppState.meta);
  }
  return computeDomainMetricFromTuple(item, metricKey, domainId, AppState.meta);
}

/**
 * Kiểm tra trạng thái ẩn Np & FW có hiệu lực trên bảng tần suất hay không
 * (tự động tạm tắt nếu người dùng đang lọc riêng Np hoặc FW).
 * @param {object} filters
 * @returns {boolean}
 */
export function isEffectiveHideNpFw(filters) {
  return Boolean(
    filters?.hideNpFw &&
      filters?.posFilter !== 'Np' &&
      filters?.posFilter !== 'FW'
  );
}

/**
 * Trả về bản ghi chỉ số hiệu lực cho một dòng ở chế độ Gộp POS
 * (bung nhánh mảng `item.nf` nếu đang ẩn Np/FW và từ có thành phần thường).
 * @param {object} item
 * @param {'split'|'merged'} mode
 * @param {boolean} hideNpFw
 * @returns {object}
 */
export function resolveRowView(item, mode, hideNpFw) {
  if (mode !== 'merged' || !hideNpFw || !item?.nf || item.nf.only) {
    return item;
  }
  if (!item._noNfView) {
    const nfObj = {};
    if (Array.isArray(item.nf)) {
      for (let i = 0; i < NF_TUPLE_KEYS.length; i += 1) {
        nfObj[NF_TUPLE_KEYS[i]] = item.nf[i];
      }
      if (!nfObj.d || typeof nfObj.d !== 'object') {
        nfObj.d = {};
      }
    } else if (typeof item.nf === 'object') {
      Object.assign(nfObj, item.nf);
    }

    item._noNfView = {
      ...item,
      ...nfObj,
      _domComputed: undefined,
    };
  }
  return item._noNfView;
}

/**
 * Tra cứu thông tin nhãn từ loại (POS) từ `meta.pos_tags`.
 * @param {string} posCode
 * @param {object} meta
 * @returns {object|null}
 */
export function getPosTagInfo(posCode, meta) {
  if (!posCode || !Array.isArray(meta?.pos_tags)) return null;
  return meta.pos_tags.find((p) => p.code === posCode) || null;
}

/**
 * Tạo chuỗi chú giải ngắn gọn cho thuộc tính `title` của nhãn từ loại.
 * @param {string} posCode
 * @param {object} meta
 * @returns {string}
 */
export function formatPosTooltip(posCode, meta) {
  const info = getPosTagInfo(posCode, meta);
  if (!info) return posCode || '';
  const header = info.group ? `${info.name} (${info.group})` : info.name;
  return info.description ? `${header}: ${info.description}` : header;
}

// ============================================================================
// 4. TIỆN ÍCH ĐỊNH DẠNG HIỂN THỊ & AN TOÀN HTML
// ============================================================================

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&' + 'amp;')
    .replace(/</g, '&' + 'lt;')
    .replace(/>/g, '&' + 'gt;')
    .replace(/"/g, '&' + 'quot;')
    .replace(/'/g, '&' + '#39;');
}

export function formatNumberVi(val, decimals = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) {
    return '—';
  }
  return Number(val).toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDominantDomain(domVal, meta) {
  if (domVal === null || domVal === undefined || domVal === '') {
    return '—';
  }
  if (typeof domVal === 'number') {
    const domObj = (meta?.domains || []).find((d) => Number(d.id) === domVal);
    return domObj ? domObj.name : `Miền ${domVal}`;
  }
  return String(domVal);
}

/**
 * Định dạng một giá trị dựa trên `format_type` của MetricSpec.
 * @param {any} rawVal
 * @param {object} spec
 * @param {object} meta
 * @returns {string} HTML đã escape sẵn sàng chèn vào ô bảng
 */
export function formatMetricBySpec(rawVal, spec, meta) {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return '—';
  }
  const fmt = spec?.format_type || 'string';
  switch (fmt) {
    case 'int':
      return formatNumberVi(rawVal, 0);
    case 'float1':
      return formatNumberVi(rawVal, 1);
    case 'float2':
      return formatNumberVi(rawVal, 2);
    case 'float4':
      return formatNumberVi(rawVal, 4);
    case 'pct1':
      return `${formatNumberVi(rawVal, 1)}%`;
    case 'lift':
      return `${formatNumberVi(rawVal, 2)}×`;
    default: {
      if (spec?.key === 'dominant_domain') {
        return escapeHtml(formatDominantDomain(rawVal, meta));
      }
      return escapeHtml(String(rawVal));
    }
  }
}

// ============================================================================
// 5. DỰNG HUY HIỆU NHÃN PHÂN LOẠI TỪ VỰNG (LEXICON FLAG)
// ============================================================================

export function buildFlagInlineStyle(flagItem) {
  const styles = [
    flagItem.bg_color
      ? `background-color:${flagItem.bg_color}`
      : 'background-color:var(--bs-tertiary-bg)',
    flagItem.fg_color
      ? `color:${flagItem.fg_color}`
      : 'color:var(--bs-body-color)',
  ];

  const decorations = [];
  if (String(flagItem.underline) === '1') decorations.push('underline');
  if (String(flagItem.strikeout) === '1') decorations.push('line-through');
  if (decorations.length > 0) {
    styles.push(`text-decoration:${decorations.join(' ')}`);
  }
  if (String(flagItem.italic) === '1') styles.push('font-style:italic');
  if (String(flagItem.bold) === '1') styles.push('font-weight:700');

  return styles.join(';');
}

export function renderSingleFlagBadge(flagItem) {
  const styleAttr = buildFlagInlineStyle(flagItem);
  const emoji = flagItem.suffix_emoji ? ` ${escapeHtml(flagItem.suffix_emoji)}` : '';
  const title = escapeHtml(flagItem.description || flagItem.label || '');
  const cls = escapeHtml(flagItem.css_class || '');
  return `<span class="lex-flag-badge ${cls}" style="${styleAttr}" title="${title}">${escapeHtml(flagItem.label)}${emoji}</span>`;
}

export function getMatchedFlagItems(flagMask, legendItems) {
  if (!flagMask || !Array.isArray(legendItems) || legendItems.length === 0) {
    return [];
  }
  const matched = [];
  for (let i = 0; i < legendItems.length; i += 1) {
    const f = legendItems[i];
    const bit = Number(f.flag_value);
    if (bit > 0 && (flagMask & bit) !== 0) {
      matched.push(f);
    }
  }
  return matched;
}

export function renderFlagBadgesHtml(flagMask, legendItems, emptyFallback = '') {
  const matched = getMatchedFlagItems(flagMask, legendItems);
  if (matched.length === 0) {
    return emptyFallback;
  }
  return matched.map((f) => renderSingleFlagBadge(f)).join('');
}

export function renderCompactFlagCellHtml(flagMask, legendItems) {
  const matched = getMatchedFlagItems(flagMask, legendItems);
  if (matched.length === 0) {
    return '';
  }

  const primaryBadge = renderSingleFlagBadge(matched[0]);
  if (matched.length === 1) {
    return `<div class="d-inline-flex align-items-center gap-1">${primaryBadge}</div>`;
  }

  const extraCount = matched.length - 1;
  const popoverBody = `<div class="lex-flag-popover-list">${matched
    .map(
      (f) =>
        `<div class="lex-flag-popover-item">` +
        `<div>${renderSingleFlagBadge(f)}</div>` +
        `<div class="small text-body-secondary mt-1">${escapeHtml(f.description || '')}</div>` +
        `</div>`
    )
    .join('')}</div>`;

  return `<div class="d-inline-flex align-items-center gap-1">` +
    `${primaryBadge}` +
    `<button type="button" class="btn btn-outline-secondary btn-sm lex-flag-more-btn" ` +
    `data-bs-toggle="popover" data-bs-trigger="click" data-bs-html="true" data-bs-placement="auto" ` +
    `data-bs-title="Tất cả nhãn phân loại (${matched.length})" ` +
    `data-bs-content="${escapeHtml(popoverBody)}" ` +
    `title="Xem tất cả ${matched.length} nhãn phân loại">+${extraCount}</button>` +
    `</div>`;
}