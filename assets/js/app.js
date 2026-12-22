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
import {
  fetchJson,
  hideTopicBanner,
  showTopicBannerError,
  showTopicBannerLoading,
} from './ui_utils.js';
import { hydrateWordProfile } from './metrics.js';
import { filterAndRankLexicon } from './search_filter.js';
import { renderLexiconTable } from './table_view.js';
import { renderWordProfile } from './profile_view.js';
import { renderCompareView, renderAboutView } from './compare_view.js';

// ============================================================================
// 1. NẠP DỮ LIỆU JSON & BỘ NHỚ ĐỆM MẢNH HỒ SƠ
// ============================================================================
const MAIN_BANNER_IDS = Object.freeze({
  bannerId: 'loading-banner',
  msgId: 'loading-message',
});

const _datasetLoaders = {
  split: { headPromise: null, fullPromise: null, headRows: null },
  merged: { headPromise: null, fullPromise: null, headRows: null },
};

function getIndexChunkUrls(mode) {
  const configured = AppState.meta?.index_chunks?.[mode];
  if (Array.isArray(configured) && configured.length >= 2) {
    return { headUrl: configured[0], tailUrl: configured[1] };
  }
  return {
    headUrl: `data/lexicon_${mode}_head.json`,
    tailUrl: `data/lexicon_${mode}_tail.json`,
  };
}

function hydrateChunkPayload(raw) {
  const hydrate = createRowHydrator(
    raw.columns,
    raw.domain_tuple_schema,
    AppState.meta
  );
  return raw.rows.map((r) => hydrate(r));
}

function needsFullDataset(appState) {
  const filters = appState?.filters;
  if (!filters) return false;
  if (
    filters.query?.trim() ||
    filters.domainId !== 0 ||
    filters.posFilter !== 'ALL' ||
    filters.flagFilter !== 'ALL' ||
    filters.showStarred ||
    !filters.hideNpFw ||
    filters.sortKey !== 'u' ||
    filters.sortDir !== 'desc'
  ) {
    return true;
  }

  const headLen = _datasetLoaders[filters.mode]?.headRows?.length ?? 2500;
  const neededRows = (Number(appState.currentPage) || 1) * (Number(appState.pageSize) || 10);
  return neededRows > headLen;
}

/**
 * Nạp dữ liệu bảng chỉ mục theo chế độ ('split' hoặc 'merged'):
 * - Mặc định (`requireFull = false`): trả về ngay mảnh `head` để hiển thị tức thì và tự tải ngầm `tail` sau đó.
 * - Khi lọc/tìm kiếm/đổi sắp xếp/mở trang sâu (`requireFull = true`): chờ nạp đủ cả `head` + `tail`.
 * @param {'split'|'merged'} mode
 * @param {{ requireFull?: boolean }} options
 * @returns {Promise<object[]>}
 */
export async function ensureDatasetLoaded(mode, { requireFull = false } = {}) {
  if (AppState.datasetStatus[mode] === 'full_ready' && Array.isArray(AppState.datasets[mode])) {
    return AppState.datasets[mode];
  }

  const loader = _datasetLoaders[mode];
  const { headUrl, tailUrl } = getIndexChunkUrls(mode);
  const modeLabel = mode === 'split' ? 'Tách POS' : 'Gộp POS';

  if (!loader.headPromise) {
    AppState.datasetStatus[mode] = 'head_loading';
    showTopicBannerLoading(
      `Đang nạp danh sách từ vựng phổ biến (${modeLabel})...`,
      MAIN_BANNER_IDS
    );

    loader.headPromise = fetchJson(headUrl)
      .then((rawHead) => {
        const headRows = hydrateChunkPayload(rawHead);
        loader.headRows = headRows;
        if (AppState.datasetStatus[mode] !== 'full_ready') {
          AppState.datasets[mode] = headRows;
          AppState.datasetStatus[mode] = 'head_ready';
        }
        return headRows;
      })
      .catch((err) => {
        loader.headPromise = null;
        AppState.datasetStatus[mode] = 'empty';
        throw new Error(`Không thể tải ${headUrl} (${err.message})`);
      })
      .finally(() => {
        if (!requireFull) hideTopicBanner(MAIN_BANNER_IDS);
      });
  }

  if (!loader.fullPromise) {
    const fetchTail = () =>
      fetchJson(tailUrl).catch((err) => {
        throw new Error(`Không thể tải ${tailUrl} (${err.message})`);
      });

    // Nếu requireFull = true thì tải song song ngay; ngược lại chờ head tải xong mới tải ngầm tail
    const startTailFetch = requireFull
      ? Promise.all([loader.headPromise, fetchTail()])
      : loader.headPromise.then(async (headRows) => [headRows, await fetchTail()]);

    loader.fullPromise = startTailFetch
      .then(([headRows, rawTail]) => {
        const tailRows = hydrateChunkPayload(rawTail);
        const combinedRows = headRows.concat(tailRows);
        AppState.datasets[mode] = combinedRows;
        AppState.datasetStatus[mode] = 'full_ready';

        if (AppState.activeView === 'table' && AppState.filters.mode === mode) {
          refreshLexiconTable(false, { replaceUrl: true });
        }
        return combinedRows;
      })
      .catch((err) => {
        loader.fullPromise = null;
        if (loader.headRows) {
          AppState.datasetStatus[mode] = 'head_only';
          if (AppState.activeView === 'table' && AppState.filters.mode === mode) {
            renderLexiconTable(AppState, getTableCallbacks());
          }
        }
        throw err;
      })
      .finally(() => {
        hideTopicBanner(MAIN_BANNER_IDS);
      });

    // Tránh Unhandled Promise Rejection khi tải ngầm thất bại
    loader.fullPromise.catch(() => {});
  }

  if (requireFull) {
    if (AppState.datasetStatus[mode] !== 'full_ready') {
      showTopicBannerLoading(
        `Đang nạp đầy đủ bảng từ vựng (${modeLabel})...`,
        MAIN_BANNER_IDS
      );
    }
    return loader.fullPromise;
  }

  return loader.headPromise;
}

async function fetchProfileShardCached(shardName) {
  let shardData = AppState.shardCache.get(shardName);
  if (!shardData) {
    const shardUrl = `data/profiles/${shardName}`;
    const promise = fetchJson(shardUrl)
      .then((data) => {
        AppState.shardCache.set(shardName, data);
        return data;
      })
      .catch((err) => {
        AppState.shardCache.delete(shardName);
        throw new Error(`Không thể tải ${shardUrl} (${err.message})`);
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
    return {
      profile: null,
      availableSplitPos: [],
      splitPosWords: {},
      hasMerged: false,
      nonNfMergedWord: null,
    };
  }

  const splitMap = entry.split || {};
  const availableSplitPos = Object.keys(splitMap);
  const splitPosWords = {};
  for (let i = 0; i < availableSplitPos.length; i += 1) {
    const pCode = availableSplitPos[i];
    splitPosWords[pCode] = String(splitMap[pCode]?.w || word);
  }
  const hasMerged = Boolean(entry.merged || entry.merged_variants);

  const pickMergedFromEntry = (targetEntry) => {
    if (!targetEntry) return { raw: null, nonNfWord: null, variantWords: [] };
    const variants = targetEntry.merged_variants || null;
    let nonNfWord = null;
    const variantWords = [];
    if (variants) {
      for (const [wKey, vObj] of Object.entries(variants)) {
        if (wKey) variantWords.push(wKey);
        if (!nonNfWord && vObj && vObj.only_nf !== 1) {
          nonNfWord = wKey;
        }
      }
      if (variants[word]) {
        return { raw: variants[word], nonNfWord, variantWords };
      }
    }
    const baseMerged = targetEntry.merged || null;
    if (baseMerged && baseMerged.only_nf !== 1 && baseMerged.w) {
      nonNfWord = String(baseMerged.w);
    }
    return { raw: baseMerged, nonNfWord, variantWords };
  };

  let rawProfile = null;
  let nonNfMergedWord = null;
  let mergedVariantWords = [];

  if (mode === 'merged') {
    let picked = pickMergedFromEntry(entry);
    rawProfile = picked.raw;
    nonNfMergedWord = picked.nonNfWord;
    mergedVariantWords = picked.variantWords;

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
      picked = pickMergedFromEntry(refShardData?.[refKey]);
      rawProfile = picked.raw;
      nonNfMergedWord = picked.nonNfWord;
      mergedVariantWords = picked.variantWords;
    }
  } else if (posCode && splitMap[posCode]) {
    rawProfile = splitMap[posCode];
    const mPicked = pickMergedFromEntry(entry);
    nonNfMergedWord = mPicked.nonNfWord;
    mergedVariantWords = mPicked.variantWords;
  } else if (availableSplitPos.length > 0) {
    rawProfile = splitMap[availableSplitPos[0]];
    const mPicked = pickMergedFromEntry(entry);
    nonNfMergedWord = mPicked.nonNfWord;
    mergedVariantWords = mPicked.variantWords;
  }

  const profile = hydrateWordProfile(rawProfile, AppState.meta);
  return {
    profile,
    availableSplitPos,
    splitPosWords,
    hasMerged,
    nonNfMergedWord,
    mergedVariantWords,
  };
}

// ============================================================================
// 2. ĐIỀU HƯỚNG KHUNG NHÌN & CẬP NHẬT BẢNG TẦN SUẤT
// ============================================================================

export function switchMainView(viewName, options = {}) {
  hideTopicBanner(MAIN_BANNER_IDS);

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
  }
}

/**
 * Lọc, xếp hạng lại và vẽ lại Bảng tần suất chính.
 * @param {boolean} resetPage
 * @param {{ replaceUrl?: boolean }} options
 */
export async function refreshLexiconTable(resetPage = true, options = {}) {
  const token = ++AppState.requestToken;
  if (resetPage) {
    AppState.currentPage = 1;
  }
  const requireFull = needsFullDataset(AppState);
  const rows = await ensureDatasetLoaded(AppState.filters.mode, { requireFull });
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
  const noticeEl = document.getElementById('profile-notice');
  const contentEl = document.getElementById('profile-content');

  noticeEl?.classList.add('d-none');
  if (loadingEl) {
    loadingEl.className = 'alert alert-light border';
    loadingEl.innerHTML =
      '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Đang tải dữ liệu chi tiết từ vựng...';
  }
  contentEl?.classList.add('opacity-50');

  try {
    const bundle = await loadWordProfileData(word, mode, posCode);
    const hideNpFw = Boolean(AppState.filters?.hideNpFw);
    const effectiveProfile =
      bundle.profile?.merge_pos && hideNpFw && bundle.profile?.merged_no_nf
        ? bundle.profile.merged_no_nf
        : bundle.profile;

    if (effectiveProfile?.word) {
      AppState.currentProfileTarget = {
        word: effectiveProfile.word,
        mode: effectiveProfile.merge_pos ? 'merged' : 'split',
        pos: effectiveProfile.merge_pos ? null : effectiveProfile.pos_label,
      };
    }

    loadingEl?.classList.add('d-none');
    contentEl?.classList.remove('opacity-50');
    renderWordProfile(AppState, bundle, {
      onSwitchProfileVariant: (nextMode, nextPos, targetWord = word) => {
        openWordProfile(targetWord, nextMode, nextPos);
      },
      onToggleHideNpFw: (nextHideNpFw) => {
        AppState.filters.hideNpFw = Boolean(nextHideNpFw);
        const hideNpFwEl = document.getElementById('toggle-hide-np-fw');
        if (hideNpFwEl) hideNpFwEl.checked = AppState.filters.hideNpFw;
        AppState.rankedRows = [];
        openWordProfile(word, mode, posCode, { replaceUrl: true });
      },
      onAddCompare: () => {
        if (!effectiveProfile) return;
        addToCompare({
          word: effectiveProfile.word,
          mode: effectiveProfile.merge_pos ? 'merged' : 'split',
          pos: effectiveProfile.merge_pos ? null : effectiveProfile.pos_label,
        });
        syncNavCompareHref();
      },
      onOpenPartnerWord: (partnerWord, partnerPos) => {
        openWordProfile(partnerWord, 'split', partnerPos);
      },
    });
    syncUrlFromAppState(AppState, { replace: true, profile: effectiveProfile });
  } catch (err) {
    loadingEl?.classList.add('d-none');
    noticeEl?.classList.add('d-none');
    contentEl?.classList.remove('opacity-50');
    showTopicBannerError(
      `Lỗi khi tải chi tiết từ "${word}": ${err.message}`,
      MAIN_BANNER_IDS
    );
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
    AppState.pageSize = Number(e.target.value) || 10;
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
      hideNpFw: true,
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
    if (hideNpFwEl) hideNpFwEl.checked = true;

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
  if (!f.hideNpFw) activeCount += 1;

  badgeEl.textContent = String(activeCount);
  badgeEl.classList.toggle('d-none', activeCount === 0);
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
  } else {
    switchMainView('table', { skipUrlSync: true, skipTableLoad: true });
    await refreshLexiconTable(false, { replaceUrl: true });
    if (route.scrollToAbout) {
      document.getElementById('section-about-guide')?.scrollIntoView({ behavior: 'smooth' });
    }
  }
}

async function loadExternalFooterFragment() {
  const footerEl = document.getElementById('site-footer');
  if (!footerEl || footerEl.getAttribute('data-footer-default') !== '1') {
    return;
  }
  const src = footerEl.getAttribute('data-footer-src') || 'part/footer.html';
  try {
    const res = await fetch(src);
    if (!res.ok) return;
    const html = (await res.text()).trim();
    if (html) {
      footerEl.innerHTML = html;
      footerEl.removeAttribute('data-footer-default');
    }
  } catch {
    // Giữ nguyên chân trang mặc định nếu chưa có tệp mảnh bên ngoài
  }
}

async function initApp() {
  loadExternalFooterFragment();
  bindUIEvents();
  
  bindPopStateListener(async (route) => {
    await applyRouteToAppStateAndDom(route);
  });

  try {
    showTopicBannerLoading(
      'Đang nạp siêu dữ liệu và bảng chỉ mục từ vựng VanhFreq8D...',
      MAIN_BANNER_IDS
    );
    AppState.meta = await fetchJson('data/meta.json').catch((err) => {
      throw new Error(`Không thể tải data/meta.json (${err.message})`);
    });
    AppState.schemaRegistry = buildSchemaRegistry(AppState.meta);
    populateControlsFromMeta(AppState.meta);
    renderAboutView(AppState);

    const initialRoute = parseUrlRoute();
    await applyRouteToAppStateAndDom(initialRoute);
    hideTopicBanner(MAIN_BANNER_IDS);
  } catch (err) {
    console.error(err);
    showTopicBannerError(
      `Không thể khởi tạo dữ liệu VanhFreq8D: ${err.message}. Hãy kiểm tra thư mục web/data/ hoặc chạy máy chủ HTTP tĩnh.`,
      MAIN_BANNER_IDS
    );
  }
}

document.addEventListener('DOMContentLoaded', initApp);