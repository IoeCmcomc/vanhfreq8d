/**
 * web/assets/js/app.js
 * Điểm vào chính & bộ điều phối trạng thái toàn cục cho từ điển tần suất VanhFreq8D.
 */

import {
  AppState,
  DEFAULT_NUM_SHARDS,
  addToCompare,
  buildSchemaRegistry,
  clearCompareItems,
  createRowHydrator,
  getProfileShardName,
  isItemInCompare,
  makeProfileLookupKey,
  normalizeGeneralQuery,
  removeCompareItemById,
  setCompareItems,
} from './common.js';
import {
  bindPopStateListener,
  buildCompareUrl,
  parseUrlRoute,
  shouldHandleClientNavigation,
  syncUrlFromAppState,
} from './router.js';
import { hydrateWordProfile } from './metrics.js';
import { filterAndRankLexicon } from './search_filter.js';
import { renderLexiconTable } from './table_view.js';
import { renderWordProfile } from './profile_view.js';
import { renderCompareView, renderAboutView } from './compare_view.js';

// ============================================================================
// 1. NẠP DỮ LIỆU JSON & BỘ NHỚ ĐỆM MẢNH HỒ SƠ
// ============================================================================

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Không thể tải ${url} (HTTP ${res.status})`);
  }
  return res.json();
}

/**
 * Nạp dữ liệu bảng chỉ mục theo chế độ ('split' hoặc 'merged') và hydrate vào RAM.
 * @param {'split'|'merged'} mode
 * @returns {Promise<object[]>}
 */
export async function ensureDatasetLoaded(mode) {
  if (AppState.datasets[mode]) return AppState.datasets[mode];

  const filename = mode === 'split' ? 'data/lexicon_split.json' : 'data/lexicon_merged.json';
  showLoadingBanner(`Đang nạp bảng từ vựng (${mode === 'split' ? 'Tách POS' : 'Gộp POS'})...`);

  const loadPromise = fetchJson(filename)
    .then((raw) => {
      const hydrate = createRowHydrator(
        raw.columns,
        raw.domain_tuple_schema,
        AppState.meta
      );
      const rows = raw.rows.map((r) => hydrate(r));
      AppState.datasets[mode] = rows;
      return rows;
    })
    .catch((err) => {
      delete AppState.datasets[mode];
      throw err;
    })
    .finally(() => hideLoadingBanner());

  AppState.datasets[mode] = loadPromise;
  return loadPromise;
}

async function fetchProfileShardCached(shardName) {
  let shardData = AppState.shardCache.get(shardName);
  if (!shardData) {
    const promise = fetchJson(`data/profiles/${shardName}`)
      .then((data) => {
        AppState.shardCache.set(shardName, data);
        return data;
      })
      .catch((err) => {
        AppState.shardCache.delete(shardName);
        throw err;
      });
    AppState.shardCache.set(shardName, promise);
    shardData = await promise;
  } else if (shardData instanceof Promise) {
    shardData = await shardData;
  }
  return shardData;
}

/**
 * Tải mảnh hồ sơ JSON (`data/profiles/<shard>.json`) có đệm kết quả trên RAM
 * và trả về hồ sơ chi tiết của một từ.
 * @param {string} word
 * @param {'split'|'merged'} mode
 * @param {string|null} posCode
 * @returns {Promise<{ profile: object|null, availableSplitPos: string[], hasMerged: boolean }>}
 */
export async function loadWordProfileData(word, mode = 'split', posCode = null) {
  const lookupKey = makeProfileLookupKey(word);
  const numShards = AppState.meta?.sharding?.num_shards || DEFAULT_NUM_SHARDS;
  const shardName = getProfileShardName(lookupKey, numShards);
  const shardData = await fetchProfileShardCached(shardName);

  const hasRequestedVariant = (ent) => {
    if (!ent) return false;
    if (mode === 'merged') return Boolean(ent.merged);
    const splitMap = ent.split || {};
    return posCode ? Boolean(splitMap[posCode]) : Object.keys(splitMap).length > 0;
  };

  let activeShardData = shardData;
  let entry = shardData[lookupKey];
  if (!hasRequestedVariant(entry)) {
    const altKey = normalizeGeneralQuery(word);
    if (altKey && altKey !== lookupKey) {
      const altShard = getProfileShardName(altKey, numShards);
      const altData =
        altShard === shardName ? shardData : await fetchProfileShardCached(altShard);
      if (hasRequestedVariant(altData?.[altKey])) {
        entry = altData[altKey];
        activeShardData = altData;
      }
    }
  }

  if (!entry) {
    return { profile: null, availableSplitPos: [], hasMerged: false };
  }

  const splitMap = entry.split || {};
  const availableSplitPos = Object.keys(splitMap);
  const hasMerged = Boolean(entry.merged);

  let rawProfile = null;
  if (mode === 'merged') {
    rawProfile = entry.merged || null;
    if (rawProfile && typeof rawProfile === 'object' && rawProfile.$ref) {
      const refKey = rawProfile.$ref;
      const refShardName = getProfileShardName(refKey, numShards);
      const refShardData =
        refShardName === getProfileShardName(
          activeShardData === shardData ? lookupKey : normalizeGeneralQuery(word),
          numShards
        )
          ? activeShardData
          : await fetchProfileShardCached(refShardName);
      rawProfile = refShardData?.[refKey]?.merged || null;
    }
  } else if (posCode && splitMap[posCode]) {
    rawProfile = splitMap[posCode];
  } else if (availableSplitPos.length > 0) {
    rawProfile = splitMap[availableSplitPos[0]];
  }

  const profile = hydrateWordProfile(rawProfile, AppState.meta);
  return { profile, availableSplitPos, hasMerged };
}

// ============================================================================
// 2. ĐIỀU HƯỚNG KHUNG NHÌN & CẬP NHẬT BẢNG TẦN SUẤT
// ============================================================================

export function switchMainView(viewName, options = {}) {
  hideLoadingBanner();

  if (viewName !== AppState.activeView) {
    AppState.previousView = AppState.activeView;
    AppState.activeView = viewName;
  }

  document.querySelectorAll('.app-view').forEach((sec) => {
    sec.classList.toggle('d-none', sec.id !== `view-${viewName}`);
  });

  document.querySelectorAll('#main-nav-tabs .nav-link').forEach((btn) => {
    const target = btn.getAttribute('data-view');
    const isActive =
      target === viewName || (viewName === 'profile' && target === 'table');
    btn.classList.toggle('active', isActive);
  });

  if (!options.skipUrlSync) {
    syncUrlFromAppState(AppState, { replace: Boolean(options.replaceUrl) });
  }

  if (viewName === 'table') {
    if (AppState.rankedRows.length > 0) {
      renderLexiconTable(AppState, getTableCallbacks());
    } else if (!options.skipTableLoad) {
      refreshLexiconTable(false, { replaceUrl: true });
    }
  } else if (viewName === 'compare') {
    renderCompareView(AppState, {
      loadWordProfileData,
      onRemoveCompare: removeFromCompare,
      onOpenProfile: openWordProfile,
    });
  } else if (viewName === 'about') {
    renderAboutView(AppState);
  }
}

/**
 * Lọc, xếp hạng lại và vẽ lại Bảng tần suất chính.
 * @param {boolean} resetPage
 * @param {{ replaceUrl?: boolean }} options
 */
export async function refreshLexiconTable(resetPage = true, options = {}) {
  const token = ++AppState.requestToken;
  const rows = await ensureDatasetLoaded(AppState.filters.mode);
  if (token !== AppState.requestToken) return;

  // Đặt lại cột sắp xếp về Điểm sử dụng (`u`) nếu cột hiện tại không khả dụng ở chế độ đang chọn
  const { domainId, mode, sortKey } = AppState.filters;
  if (!AppState.schemaRegistry?.isSortable(sortKey, domainId, mode)) {
    AppState.filters.sortKey = 'u';
    AppState.filters.sortDir = 'desc';
  }

  const visibleFlagsMask = (AppState.meta?.flag_legend || []).reduce((m, x) => m | x.flag_value, 0);
  AppState.rankedRows = filterAndRankLexicon(rows, { ...AppState.filters, visibleFlagsMask });
  updateActiveFilterBadge();
  if (resetPage) {
    AppState.currentPage = 1;
  }

  renderLexiconTable(AppState, getTableCallbacks());

  if (AppState.activeView === 'table') {
    syncUrlFromAppState(AppState, { replace: options.replaceUrl ?? true });
  }
}

function getTableCallbacks() {
  return {
    onSortChange: (colKey) => {
      if (AppState.filters.sortKey === colKey) {
        AppState.filters.sortDir = AppState.filters.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        AppState.filters.sortKey = colKey;
        AppState.filters.sortDir = colKey === 'w' || colKey === 'p' ? 'asc' : 'desc';
      }
      refreshLexiconTable(true, { replaceUrl: true });
    },
    onPageChange: (newPage) => {
      AppState.currentPage = newPage;
      renderLexiconTable(AppState, getTableCallbacks());
      syncUrlFromAppState(AppState, { replace: false });
    },
    onOpenProfile: (word, entryMode, posCode) => {
      openWordProfile(word, entryMode, posCode);
    },
    onToggleCompare: (item) => {
      toggleCompareItem(item);
    },
  };
}

/**
 * Mở khung Chi tiết từ vựng (Khung 2) cho một mục từ cụ thể.
 * @param {string} word
 * @param {'split'|'merged'} mode
 * @param {string|null} posCode
 * @param {{ replaceUrl?: boolean }} options
 */
export async function openWordProfile(word, mode = 'split', posCode = null, options = {}) {
  AppState.currentProfileTarget = { word, mode, pos: posCode };
  switchMainView('profile', { skipUrlSync: true });
  syncUrlFromAppState(AppState, { replace: Boolean(options.replaceUrl) });

  const loadingEl = document.getElementById('profile-loading');
  const contentEl = document.getElementById('profile-content');
  loadingEl?.classList.remove('d-none');
  contentEl?.classList.add('opacity-50');

  try {
    const bundle = await loadWordProfileData(word, mode, posCode);
    renderWordProfile(AppState, bundle, {
      onSwitchProfileVariant: (nextMode, nextPos) => {
        openWordProfile(word, nextMode, nextPos);
      },
      onAddCompare: () => {
        if (!bundle.profile) return;
        addToCompare({
          word: bundle.profile.word,
          mode: bundle.profile.merge_pos ? 'merged' : 'split',
          pos: bundle.profile.merge_pos ? null : bundle.profile.pos_label,
        });
        syncNavCompareHref();
      },
      onOpenPartnerWord: (partnerWord, partnerPos) => {
        openWordProfile(partnerWord, 'split', partnerPos);
      },
    });
    syncUrlFromAppState(AppState, { replace: true, profile: bundle.profile });
  } catch (err) {
    showErrorBanner(`Lỗi khi tải chi tiết từ "${word}": ${err.message}`);
  } finally {
    loadingEl?.classList.add('d-none');
    contentEl?.classList.remove('opacity-50');
  }
}

// ============================================================================
// 3. QUẢN LÝ DANH SÁCH SO SÁNH (ĐIỀU PHỐI CẬP NHẬT GIAO DIỆN)
// ============================================================================

function syncNavCompareHref() {
  const navCmp = document.getElementById('nav-tab-compare');
  if (navCmp) {
    navCmp.setAttribute('href', buildCompareUrl(AppState.compareList));
  }
}

export function removeFromCompare(cid) {
  if (!removeCompareItemById(cid)) return;
  syncNavCompareHref();
  if (AppState.activeView === 'compare') {
    syncUrlFromAppState(AppState, { replace: true });
    renderCompareView(AppState, {
      loadWordProfileData,
      onRemoveCompare: removeFromCompare,
      onOpenProfile: openWordProfile,
    });
  } else if (AppState.activeView === 'table') {
    renderLexiconTable(AppState, getTableCallbacks());
  }
}

export function toggleCompareItem(item) {
  const mode = AppState.filters.mode;
  const pos = mode === 'split' ? item.p : null;

  if (isItemInCompare(item.w, mode, pos)) {
    const cid = mode === 'merged'
      ? `merged:${makeProfileLookupKey(item.w)}`
      : `split:${makeProfileLookupKey(item.w)}:${pos || ''}`;
    removeFromCompare(cid);
  } else if (addToCompare({ word: item.w, mode, pos })) {
    syncNavCompareHref();
    if (AppState.activeView === 'table') {
      renderLexiconTable(AppState, getTableCallbacks());
    }
  }
}

// ============================================================================
// 4. ĐỔ SIÊU DỮ LIỆU VÀO CÁC ĐIỀU KHIỂN & GẮN SỰ KIỆN
// ============================================================================

function populateControlsFromMeta(meta) {
  // 1. Tóm tắt quy mô ngữ liệu trên thanh đầu trang
  const headerSummary = document.getElementById('header-corpus-summary');
  if (headerSummary && meta.corpus) {
    const totalTok = Number(meta.corpus.global_tokens || 0).toLocaleString('vi-VN');
    const totalDoc = Number(meta.corpus.global_docs || 0).toLocaleString('vi-VN');
    const stdSplit = Number(meta.lexicon_counts?.split_standard || 0).toLocaleString('vi-VN');
    headerSummary.textContent = `${totalDoc} tài liệu · ${totalTok} từ tố · ${stdSplit} mục từ chuẩn`;
  }

  // 2. Danh mục miền ngữ liệu (cho Bảng chính & Biểu đồ năm trong Hồ sơ)
  const filterDomainEl = document.getElementById('filter-domain');
  const profYearlyDomainEl = document.getElementById('prof-yearly-domain-select');
  if (Array.isArray(meta.domains)) {
    if (filterDomainEl) {
      filterDomainEl.innerHTML = meta.domains
        .map((d) => `<option value="${d.id}">${d.id} – ${d.name}</option>`)
        .join('');
    }
    if (profYearlyDomainEl) {
      profYearlyDomainEl.innerHTML = meta.domains
        .map((d) => `<option value="${d.id}">${d.id === 0 ? 'Toàn ngữ liệu' : `${d.id}. ${d.name}`}</option>`)
        .join('');
    }
  }

  // 3. Danh mục từ loại (POS) gom nhóm theo `group`
  const filterPosEl = document.getElementById('filter-pos');
  if (filterPosEl && Array.isArray(meta.pos_tags)) {
    const grouped = new Map();
    for (const p of meta.pos_tags) {
      const grp = p.group || 'Khác';
      if (!grouped.has(grp)) grouped.set(grp, []);
      grouped.get(grp).push(p);
    }

    const opts = ['<option value="ALL" selected>Tất cả từ loại</option>'];
    for (const [grpLabel, items] of grouped.entries()) {
      const children = items
        .map((p) => `<option value="${p.code}">${p.code} – ${p.name || p.code}</option>`)
        .join('');
      opts.push(`<optgroup label="${grpLabel}">${children}</optgroup>`);
    }
    filterPosEl.innerHTML = opts.join('');
  }

  // 4. Danh mục nhãn cờ hiệu (LexiconFlag) & thanh chú giải
  const filterFlagEl = document.getElementById('filter-flag');
  if (filterFlagEl && Array.isArray(meta.flag_legend)) {
    const opts = [
      '<option value="ALL" selected>Tất cả nhãn</option>',
      '<option value="NONE">Không gắn cờ đặc biệt</option>',
    ];
    for (const item of meta.flag_legend) {
      opts.push(`<option value="${item.flag_value}">${item.label}</option>`);
    }
    filterFlagEl.innerHTML = opts.join('');
  }
}

function bindUIEvents() {
  // Điều hướng tab chính (hỗ trợ cả thẻ <a> lẫn <button>, cho phép mở tab mới)
  document.querySelectorAll('#main-nav-tabs .nav-link').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (btn.tagName === 'A' && !shouldHandleClientNavigation(e)) return;
      e.preventDefault();
      const targetView = btn.getAttribute('data-view');
      if (targetView) switchMainView(targetView);
    });
  });

  document.getElementById('brand-home')?.addEventListener('click', (e) => {
    if (!shouldHandleClientNavigation(e)) return;
    e.preventDefault();
    switchMainView('table');
  });

  document.getElementById('btn-profile-back')?.addEventListener('click', (e) => {
    if (e.currentTarget?.tagName === 'A' && !shouldHandleClientNavigation(e)) return;
    e.preventDefault();
    switchMainView('table');
  });

  // Ô tìm kiếm từ vựng (debounce 160ms để gõ mượt)
  let searchTimer = null;
  const searchInput = document.getElementById('filter-search');
  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      AppState.filters.query = searchInput.value;
      refreshLexiconTable(true);
    }, 160);
  });

  // Chế độ khớp từ
  document.getElementById('filter-match-mode')?.addEventListener('change', (e) => {
    AppState.filters.matchMode = e.target.value;
    if (AppState.filters.query.trim()) {
      refreshLexiconTable(true);
    }
  });

  // Chuyển đổi Tách POS / Gộp POS
  document.querySelectorAll('input[name="posMode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      if (!e.target.checked) return;
      AppState.filters.mode = e.target.value;
      refreshLexiconTable(true);
    });
  });

  // Phạm vi miền ngữ liệu
  document.getElementById('filter-domain')?.addEventListener('change', (e) => {
    AppState.filters.domainId = Number(e.target.value);
    refreshLexiconTable(true);
  });

  // Lọc từ loại (POS)
  document.getElementById('filter-pos')?.addEventListener('change', (e) => {
    AppState.filters.posFilter = e.target.value;
    refreshLexiconTable(true);
  });

  // Lọc nhãn cờ hiệu
  document.getElementById('filter-flag')?.addEventListener('change', (e) => {
    AppState.filters.flagFilter = e.target.value;
    refreshLexiconTable(true);
  });

  // Công tắc hiện/ẩn mục từ cần rà soát (*)
  document.getElementById('toggle-starred')?.addEventListener('change', (e) => {
    AppState.filters.showStarred = Boolean(e.target.checked);
    refreshLexiconTable(true);
  });
  
  // Công tắc ẩn/hiện danh từ riêng (Np) & từ ngoại ngữ (FW)
  document.getElementById('toggle-hide-np-fw')?.addEventListener('change', (e) => {
    AppState.filters.hideNpFw = Boolean(e.target.checked);
    refreshLexiconTable(true);
  });

  // Số dòng mỗi trang
  document.getElementById('page-size-select')?.addEventListener('change', (e) => {
    AppState.pageSize = Number(e.target.value) || 50;
    AppState.currentPage = 1;
    renderLexiconTable(AppState, getTableCallbacks());
  });

  // Nút đặt lại bộ lọc
  document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
    AppState.filters = {
      mode: AppState.filters.mode,
      domainId: 0,
      posFilter: 'ALL',
      flagFilter: 'ALL',
      showStarred: false,
      hideNpFw: false,
      query: '',
      matchMode: 'exact',
      sortKey: 'u',
      sortDir: 'desc',
    };

    if (searchInput) searchInput.value = '';
    const matchModeEl = document.getElementById('filter-match-mode');
    if (matchModeEl) matchModeEl.value = 'exact';
    const domEl = document.getElementById('filter-domain');
    if (domEl) domEl.value = '0';
    const posEl = document.getElementById('filter-pos');
    if (posEl) posEl.value = 'ALL';
    const flagEl = document.getElementById('filter-flag');
    if (flagEl) flagEl.value = 'ALL';
    const starEl = document.getElementById('toggle-starred');
    if (starEl) starEl.checked = false;
    const hideNpFwEl = document.getElementById('toggle-hide-np-fw');
    if (hideNpFwEl) hideNpFwEl.checked = false;

    refreshLexiconTable(true);
  });

  // Xóa danh sách so sánh
  document.getElementById('btn-compare-clear')?.addEventListener('click', () => {
    clearCompareItems();
    syncNavCompareHref();
    if (AppState.activeView === 'compare') {
      syncUrlFromAppState(AppState, { replace: true });
    }
    renderCompareView(AppState, {
      loadWordProfileData,
      onRemoveCompare: removeFromCompare,
      onOpenProfile: openWordProfile,
    });
  });
}

function updateActiveFilterBadge() {
  const badgeEl = document.getElementById('active-filter-count');
  if (!badgeEl) return;

  const f = AppState.filters;
  let activeCount = 0;
  if (f.mode !== 'split') activeCount += 1;
  if (f.domainId !== 0) activeCount += 1;
  if (f.posFilter !== 'ALL') activeCount += 1;
  if (f.flagFilter !== 'ALL') activeCount += 1;
  if (f.showStarred) activeCount += 1;
  if (f.hideNpFw) activeCount += 1;

  badgeEl.textContent = String(activeCount);
  badgeEl.classList.toggle('d-none', activeCount === 0);
}

function showLoadingBanner(message) {
  const banner = document.getElementById('loading-banner');
  const msgEl = document.getElementById('loading-message');
  if (banner) {
    banner.className = 'alert alert-light border d-flex align-items-center gap-2 mt-3 mb-0';
  }
  if (msgEl) msgEl.textContent = message;
}

function hideLoadingBanner() {
  const banner = document.getElementById('loading-banner');
  banner?.classList.add('d-none');
}

function showErrorBanner(message) {
  const banner = document.getElementById('loading-banner');
  const msgEl = document.getElementById('loading-message');
  if (banner) {
    banner.className = 'alert alert-danger d-flex align-items-center gap-2 mt-3 mb-0';
  }
  if (msgEl) msgEl.textContent = message;
}

// ============================================================================
// 5. KHỞI CHẠY ỨNG DỤNG
// ============================================================================

async function applyRouteToAppStateAndDom(route) {
  AppState.filters = { ...route.filters };
  AppState.currentPage = route.page;
  AppState.pageSize = route.pageSize;
  setCompareItems(route.compareItems);
  syncNavCompareHref();

  // Đồng bộ trạng thái vào các ô điều khiển trên giao diện
  const searchInput = document.getElementById('filter-search');
  if (searchInput) searchInput.value = AppState.filters.query;

  const matchModeEl = document.getElementById('filter-match-mode');
  if (matchModeEl) matchModeEl.value = AppState.filters.matchMode;

  document.querySelectorAll('input[name="posMode"]').forEach((radio) => {
    radio.checked = radio.value === AppState.filters.mode;
  });

  const domEl = document.getElementById('filter-domain');
  if (domEl) domEl.value = String(AppState.filters.domainId);

  const posEl = document.getElementById('filter-pos');
  if (posEl) posEl.value = AppState.filters.posFilter;

  const flagEl = document.getElementById('filter-flag');
  if (flagEl) flagEl.value = AppState.filters.flagFilter;

  const starEl = document.getElementById('toggle-starred');
  if (starEl) starEl.checked = AppState.filters.showStarred;

  const hideNpFwEl = document.getElementById('toggle-hide-np-fw');
  if (hideNpFwEl) hideNpFwEl.checked = AppState.filters.hideNpFw;

  const pageSizeEl = document.getElementById('page-size-select');
  if (pageSizeEl) pageSizeEl.value = String(AppState.pageSize);

  if (route.view === 'profile' && route.profileTarget) {
    await openWordProfile(
      route.profileTarget.word,
      route.profileTarget.mode,
      route.profileTarget.pos,
      { replaceUrl: true }
    );
  } else if (route.view === 'compare') {
    switchMainView('compare', { replaceUrl: true });
  } else if (route.view === 'about') {
    switchMainView('about', { replaceUrl: true });
  } else {
    switchMainView('table', { skipUrlSync: true, skipTableLoad: true });
    await refreshLexiconTable(false, { replaceUrl: true });
  }
}

async function initApp() {
  bindUIEvents();
  bindPopStateListener(async (route) => {
    await applyRouteToAppStateAndDom(route);
  });

  try {
    showLoadingBanner('Đang nạp siêu dữ liệu và bảng chỉ mục từ vựng VanhFreq8D...');
    AppState.meta = await fetchJson('data/meta.json');
    AppState.schemaRegistry = buildSchemaRegistry(AppState.meta);
    populateControlsFromMeta(AppState.meta);

    const initialRoute = parseUrlRoute();
    await applyRouteToAppStateAndDom(initialRoute);
    hideLoadingBanner();
  } catch (err) {
    console.error(err);
    showErrorBanner(
      `Không thể khởi tạo dữ liệu VanhFreq8D: ${err.message}. Hãy kiểm tra thư mục web/data/ hoặc chạy máy chủ HTTP tĩnh.`
    );
  }
}

document.addEventListener('DOMContentLoaded', initApp);