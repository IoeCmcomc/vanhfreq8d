/**
 * web/assets/js/router.js
 * Bộ điều phối URL, lịch sử trình duyệt (History API) và siêu dữ liệu SEO động
 * cho từ điển tần suất tiếng Việt 8 miền VanhFreq8D (vanhfreq8d).
 */

import {
  MAX_COMPARE_ITEMS,
  formatNumberVi,
  getPosTagInfo,
  makeCompareId,
  makeProfileLookupKey,
} from './common.js';

const VALID_VIEWS = new Set(['table', 'profile', 'compare', 'about']);
const VALID_MODES = new Set(['split', 'merged']);
const VALID_MATCH_MODES = new Set(['exact', 'starts', 'contains']);
const VALID_SORT_DIRS = new Set(['asc', 'desc']);

const DEFAULT_TABLE_STATE = Object.freeze({
  mode: 'split',
  domainId: 0,
  posFilter: 'ALL',
  flagFilter: 'ALL',
  showStarred: false,
  hideNpFw: false,
  query: '',
  matchMode: 'exact',
  sortKey: 'u',
  sortDir: 'desc',
  page: 1,
  pageSize: 50,
});

// ============================================================================
// 1. TIỆN ÍCH CHUYỂN ĐỔI & TẠO URL CHUẨN (DÙNG CHO THẺ <a href="...">)
// ============================================================================

/**
 * Lấy đường dẫn cơ sở tương đối của trang hiện tại (ví dụ: '/vanhfreq8d/' hoặc '/').
 * Đảm bảo luôn trỏ về tệp index mà không phá vỡ các đường dẫn tài nguyên tương đối.
 * @returns {string}
 */
export function getBasePathname() {
  return window.location.pathname || '/';
}

/**
 * Chuẩn hóa chuỗi tham số thành URL tương đối hoàn chỉnh từ pathname hiện tại.
 * @param {URLSearchParams} params
 * @returns {string}
 */
function formatRelativeUrl(params) {
  const qs = params.toString();
  const base = getBasePathname();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Mã hóa danh sách mục từ so sánh thành chuỗi gọn cho tham số `items`.
 * Định dạng: `s:từ:POS` (Tách POS) hoặc `m:từ` (Gộp POS), phân tách bằng dấu phẩy.
 * @param {Array<{ word: string, mode: 'split'|'merged', pos?: string|null }>} compareList
 * @returns {string}
 */
export function serializeCompareItems(compareList) {
  if (!Array.isArray(compareList) || compareList.length === 0) {
    return '';
  }
  return compareList
    .slice(0, MAX_COMPARE_ITEMS)
    .map((item) => {
      const cleanWord = String(item.word || '').trim().replace(/[,:]/g, ' ');
      if (!cleanWord) return '';
      if (item.mode === 'merged') {
        return `m:${cleanWord}`;
      }
      const cleanPos = String(item.pos || '').trim().replace(/[,:]/g, '');
      return `s:${cleanWord}:${cleanPos}`;
    })
    .filter(Boolean)
    .join(',');
}

/**
 * Giải mã tham số `items` từ URL thành mảng đối tượng dùng cho `AppState.compareList`.
 * @param {string|null} rawItems
 * @returns {Array<{ id: string, word: string, mode: 'split'|'merged', pos: string|null, label: string }>}
 */
export function parseCompareItems(rawItems) {
  if (!rawItems || typeof rawItems !== 'string') {
    return [];
  }

  const parts = rawItems.split(',');
  const result = [];
  const seenIds = new Set();

  for (let i = 0; i < parts.length; i += 1) {
    if (result.length >= MAX_COMPARE_ITEMS) break;
    const token = parts[i].trim();
    if (!token) continue;

    if (token.startsWith('m:')) {
      const word = token.slice(2).trim();
      if (!word) continue;
      const cid = makeCompareId(word, 'merged', null);
      if (seenIds.has(cid)) continue;
      seenIds.add(cid);
      result.push({
        id: cid,
        word,
        mode: 'merged',
        pos: null,
        label: `${word} [Gộp POS]`,
      });
    } else if (token.startsWith('s:')) {
      const rest = token.slice(2);
      const lastColon = rest.lastIndexOf(':');
      const word = (lastColon >= 0 ? rest.slice(0, lastColon) : rest).trim();
      const pos = (lastColon >= 0 ? rest.slice(lastColon + 1) : '').trim() || null;
      if (!word) continue;
      const cid = makeCompareId(word, 'split', pos);
      if (seenIds.has(cid)) continue;
      seenIds.add(cid);
      result.push({
        id: cid,
        word,
        mode: 'split',
        pos,
        label: pos ? `${word} (${pos})` : word,
      });
    }
  }

  return result;
}

/**
 * Tạo URL cho khung Bảng tần suất chính kèm trạng thái lọc/phân trang.
 * Các giá trị mặc định được lược bỏ để URL ngắn gọn nhất có thể.
 * @param {object} filters
 * @param {number} page
 * @param {number} pageSize
 * @returns {string}
 */
export function buildTableUrl(filters = {}, page = 1, pageSize = 50) {
  const params = new URLSearchParams();

  if (filters.mode === 'merged') params.set('m', 'merged');

  const domId = Number(filters.domainId || 0);
  if (domId >= 1 && domId <= 8) params.set('d', String(domId));

  if (filters.posFilter && filters.posFilter !== 'ALL') {
    params.set('pos', String(filters.posFilter));
  }
  if (filters.flagFilter && filters.flagFilter !== 'ALL') {
    params.set('fl', String(filters.flagFilter));
  }
  if (filters.showStarred) params.set('star', '1');
  if (filters.hideNpFw) params.set('nonf', '1');

  const q = String(filters.query || '').trim();
  if (q) {
    params.set('q', q);
    if (filters.matchMode && filters.matchMode !== 'exact' && VALID_MATCH_MODES.has(filters.matchMode)) {
      params.set('mm', filters.matchMode);
    }
  }

  if (filters.sortKey && filters.sortKey !== 'u') {
    params.set('sort', String(filters.sortKey));
  }
  if (filters.sortDir === 'asc') {
    params.set('dir', 'asc');
  }

  const safePage = Math.max(1, Number(page) || 1);
  if (safePage > 1) params.set('p', String(safePage));

  const safePageSize = Number(pageSize) || 50;
  if (safePageSize !== 50) params.set('ps', String(safePageSize));

  return formatRelativeUrl(params);
}

/**
 * Tạo URL điều hướng tới Hồ sơ chi tiết của một từ vựng (dùng cho thẻ <a> và SEO).
 * @param {string} word
 * @param {'split'|'merged'} mode
 * @param {string|null} posCode
 * @returns {string}
 */
export function buildProfileUrl(word, mode = 'split', posCode = null) {
  const params = new URLSearchParams();
  params.set('v', 'profile');
  params.set('w', String(word || '').trim());

  if (mode === 'merged') {
    params.set('m', 'merged');
  } else if (posCode) {
    params.set('pos', String(posCode).trim());
  }

  return formatRelativeUrl(params);
}

/**
 * Tạo URL điều hướng tới khung So sánh nhiều từ vựng.
 * @param {Array} compareList
 * @returns {string}
 */
export function buildCompareUrl(compareList = []) {
  const params = new URLSearchParams();
  params.set('v', 'compare');
  const serialized = serializeCompareItems(compareList);
  if (serialized) {
    params.set('items', serialized);
  }
  return formatRelativeUrl(params);
}

/**
 * Tạo URL điều hướng cho các tab chính ('table' | 'compare' | 'about').
 * @param {'table'|'compare'|'about'} viewName
 * @param {object} appState
 * @returns {string}
 */
export function buildViewUrl(viewName, appState = null) {
  if (viewName === 'about') {
    const params = new URLSearchParams();
    params.set('v', 'about');
    return formatRelativeUrl(params);
  }
  if (viewName === 'compare') {
    return buildCompareUrl(appState?.compareList || []);
  }
  if (viewName === 'profile' && appState?.currentProfileTarget?.word) {
    const t = appState.currentProfileTarget;
    return buildProfileUrl(t.word, t.mode, t.pos);
  }
  return buildTableUrl(
    appState?.filters || DEFAULT_TABLE_STATE,
    appState?.currentPage || 1,
    appState?.pageSize || 50
  );
}

/**
 * Kiểm tra xem sự kiện nhấp chuột vào thẻ <a> có nên xử lý nội bộ bằng SPA hay không
 * (trả về false nếu người dùng giữ Ctrl/Cmd/Shift hoặc bấm chuột giữa để mở tab mới).
 * @param {MouseEvent} event
 * @returns {boolean}
 */
export function shouldHandleClientNavigation(event) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

// ============================================================================
// 2. PHÂN TÍCH URL ĐẦU VÀO & ĐỒNG BỘ HISTORY API
// ============================================================================

/**
 * Đọc và hợp lệ hóa toàn bộ trạng thái ứng dụng từ chuỗi truy vấn URL.
 * @param {string} searchString
 * @returns {{
 *   view: 'table'|'profile'|'compare'|'about',
 *   profileTarget: { word: string, mode: 'split'|'merged', pos: string|null } | null,
 *   compareItems: Array,
 *   filters: object,
 *   page: number,
 *   pageSize: number
 * }}
 */
export function parseUrlRoute(searchString = window.location.search) {
  const params = new URLSearchParams(searchString || '');

  const rawView = (params.get('v') || 'table').trim().toLowerCase();
  let view = VALID_VIEWS.has(rawView) ? rawView : 'table';

  const rawMode = (params.get('m') || 'split').trim().toLowerCase();
  const mode = VALID_MODES.has(rawMode) ? rawMode : 'split';

  const rawDomain = Number(params.get('d'));
  const domainId = Number.isInteger(rawDomain) && rawDomain >= 0 && rawDomain <= 8 ? rawDomain : 0;

  const posFilter = (params.get('pos') || 'ALL').trim() || 'ALL';
  const flagFilter = (params.get('fl') || 'ALL').trim() || 'ALL';
  const showStarred = params.get('star') === '1';
  const hideNpFw = params.get('nonf') === '1';
  const query = params.get('q') || '';

  const rawMatch = (params.get('mm') || 'exact').trim().toLowerCase();
  const matchMode = VALID_MATCH_MODES.has(rawMatch) ? rawMatch : 'exact';

  const sortKey = (params.get('sort') || 'u').trim() || 'u';
  const rawDir = (params.get('dir') || 'desc').trim().toLowerCase();
  const sortDir = VALID_SORT_DIRS.has(rawDir) ? rawDir : 'desc';

  const rawPage = Number(params.get('p'));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawPageSize = Number(params.get('ps'));
  const allowedSizes = new Set([50, 100, 200, 500]);
  const pageSize = allowedSizes.has(rawPageSize) ? rawPageSize : 50;

  let profileTarget = null;
  if (view === 'profile') {
    const word = (params.get('w') || '').trim();
    if (word) {
      const profilePos = mode === 'merged' ? null : (params.get('pos') || '').trim() || null;
      profileTarget = { word, mode, pos: profilePos };
    } else {
      // Nếu URL ghi v=profile nhưng thiếu tham số từ `w`, tự động rơi về bảng tần suất
      view = 'table';
    }
  }

  const compareItems = parseCompareItems(params.get('items'));

  return {
    view,
    profileTarget,
    compareItems,
    filters: {
      mode,
      domainId,
      posFilter: view === 'table' ? posFilter : 'ALL',
      flagFilter,
      showStarred,
      hideNpFw,
      query,
      matchMode,
      sortKey,
      sortDir,
    },
    page,
    pageSize,
  };
}

let isRestoringPopState = false;

/**
 * Đồng bộ trạng thái `AppState` hiện tại lên thanh địa chỉ trình duyệt và cập nhật thẻ SEO.
 * @param {object} appState
 * @param {{ replace?: boolean, profile?: object|null }} options
 */
export function syncUrlFromAppState(appState, options = {}) {
  const { replace = false, profile = null } = options;
  const targetUrl = buildViewUrl(appState.activeView, appState);
  const currentUrl = `${window.location.pathname}${window.location.search}`;

  if (!isRestoringPopState && targetUrl !== currentUrl) {
    if (replace) {
      window.history.replaceState({ view: appState.activeView }, '', targetUrl);
    } else {
      window.history.pushState({ view: appState.activeView }, '', targetUrl);
    }
  }

  updateSeoMetadata(appState, profile);
}

/**
 * Lắng nghe sự kiện Quay lại / Tiến tới (Back / Forward) của trình duyệt.
 * @param {(route: ReturnType<typeof parseUrlRoute>) => void|Promise<void>} onRouteChange
 */
export function bindPopStateListener(onRouteChange) {
  window.addEventListener('popstate', async () => {
    const route = parseUrlRoute(window.location.search);
    isRestoringPopState = true;
    try {
      await onRouteChange(route);
    } finally {
      isRestoringPopState = false;
    }
  });
}

// ============================================================================
// 3. CẬP NHẬT SIÊU DỮ LIỆU SEO ĐỘNG (TITLE, META DESCRIPTION, CANONICAL, JSON-LD)
// ============================================================================

function upsertMetaTag(attrName, attrValue, content) {
  let el = document.querySelector(`meta[${attrName}="${attrValue}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href) {
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function updateStructuredData(schemaObj) {
  let script = document.getElementById('vanhfreq-jsonld');
  if (!script) {
    script = document.createElement('script');
    script.id = 'vanhfreq-jsonld';
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(schemaObj);
}

/**
 * Cập nhật tiêu đề trang, mô tả tìm kiếm, thẻ canonical và dữ liệu có cấu trúc JSON-LD
 * tương ứng với khung nhìn hiện tại.
 * @param {object} appState
 * @param {object|null} activeProfile Hồ sơ chi tiết của từ (nếu đang ở khung `profile`)
 */
export function updateSeoMetadata(appState, activeProfile = null) {
  const origin = window.location.origin || '';
  const baseUrl = `${origin}${getBasePathname()}`;
  const view = appState.activeView || 'table';
  const meta = appState.meta;

  let title = 'VanhFreq8D – Từ điển tần suất tiếng Việt 8 miền';
  let description =
    'Hệ thống tra cứu tần suất từ vựng tiếng Việt trên 8 miền ngữ liệu có trục lịch đại (Báo chí, Truyện dịch, Phụ đề phim, Pháp luật, Thơ, Bình luận mạng, Bách khoa, Truyện Việt).';
  let canonicalUrl = baseUrl;
  let structuredData = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'VanhFreq8D – Từ điển tần suất tiếng Việt 8 miền',
    description,
    url: baseUrl,
    inLanguage: 'vi',
    keywords: [
      'từ điển tần suất tiếng Việt',
      'ngôn ngữ học khối liệu',
      'tần suất từ vựng',
      'VanhFreq8D',
    ],
  };

  if (view === 'profile' && appState.currentProfileTarget?.word) {
    const target = appState.currentProfileTarget;
    const word = activeProfile?.word || target.word;
    const isMerged = activeProfile ? Boolean(activeProfile.merge_pos) : target.mode === 'merged';
    const posCode = isMerged ? null : activeProfile?.pos_label || target.pos;
    const posInfo = posCode ? getPosTagInfo(posCode, meta) : null;
    const posDesc = isMerged
      ? 'Gộp từ loại'
      : posInfo
        ? `${posInfo.name} (${posCode})`
        : posCode || '';

    title = posDesc
      ? `${word} (${posDesc}) – Tần suất & Phân bố | VanhFreq8D`
      : `${word} – Tần suất & Phân bố | VanhFreq8D`;

    if (activeProfile) {
      const freqStr = formatNumberVi(activeProfile.raw_count, 0);
      const pmwBalStr = formatNumberVi(activeProfile.pmw_bal, 2);
      const zipfStr = formatNumberVi(activeProfile.zipf_bal, 2);
      description = `Thống kê từ "${word}"${posDesc ? ` [${posDesc}]` : ''}: xuất hiện ${freqStr} lần, tần suất cân bằng 8 miền ${pmwBalStr} PMW (Zipf ${zipfStr}), kèm biểu đồ phân bố theo miền và diễn biến theo năm.`;
    } else {
      description = `Hồ sơ tần suất, độ phân bổ liên miền và diễn biến lịch đại của từ "${word}" trong ngữ liệu tiếng Việt 8 miền VanhFreq8D.`;
    }

    canonicalUrl = `${origin}${buildProfileUrl(word, isMerged ? 'merged' : 'split', posCode)}`;
    structuredData = {
      '@context': 'https://schema.org',
      '@type': 'DefinedTerm',
      name: word,
      termCode: posCode ? `${makeProfileLookupKey(word)}:${posCode}` : makeProfileLookupKey(word),
      description,
      url: canonicalUrl,
      inDefinedTermSet: baseUrl,
    };
  } else if (view === 'compare') {
    const list = appState.compareList || [];
    if (list.length > 0) {
      const wordsPreview = list.map((x) => x.label).join(', ');
      title = `So sánh tần suất: ${wordsPreview} | VanhFreq8D`;
      description = `Đối chiếu chỉ số tần suất, phân bố 8 miền và xu hướng sử dụng theo năm giữa các từ: ${wordsPreview}.`;
      canonicalUrl = `${origin}${buildCompareUrl(list)}`;
    } else {
      title = 'So sánh tần suất nhiều từ vựng | VanhFreq8D';
      description =
        'Công cụ đối chiếu trực quan chỉ số sử dụng, phân bố 8 miền và diễn biến theo năm của tối đa 8 từ vựng tiếng Việt.';
      canonicalUrl = `${origin}${buildCompareUrl([])}`;
    }
  } else if (view === 'about') {
    title = 'Ngữ liệu & Chú giải chỉ số thống kê | VanhFreq8D';
    description =
      'Thông tin quy mô hơn 24,7 triệu tài liệu (16,2 tỷ từ tố) trên 8 miền ngữ liệu tiếng Việt, hệ thống nhãn từ loại POS và công thức các chỉ số thống kê.';
    canonicalUrl = `${origin}${buildViewUrl('about')}`;
  } else {
    // Khung 'table': gom canonical về trang gốc để tránh trùng lặp chỉ mục khi lọc/phân trang
    const { domainId, query } = appState.filters || {};
    const domObj =
      domainId >= 1 && domainId <= 8
        ? (meta?.domains || []).find((d) => Number(d.id) === Number(domainId))
        : null;

    if (query && query.trim()) {
      title = `Tra cứu "${query.trim()}" – Từ điển tần suất VanhFreq8D`;
    } else if (domObj) {
      title = `Bảng tần suất miền ${domObj.name} – VanhFreq8D`;
    }
    canonicalUrl = baseUrl;
  }

  document.title = title;
  upsertMetaTag('name', 'description', description);
  upsertCanonicalLink(canonicalUrl);
  upsertMetaTag('property', 'og:title', title);
  upsertMetaTag('property', 'og:description', description);
  upsertMetaTag('property', 'og:url', canonicalUrl);
  updateStructuredData(structuredData);
}