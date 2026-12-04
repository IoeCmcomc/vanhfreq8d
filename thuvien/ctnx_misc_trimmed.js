/**
 * Bộ chuẩn hóa chính tả tiếng Việt (vị trí dấu thanh & quy tắc i/y).
 * Tương thích ES Module trên cả Browser và Node.js (v16+).
 */

export const BASE_TONE_PLACEMENT_REPLACE_PAIRS = [
  ['òa', 'oà'], ['óa', 'oá'], ['ỏa', 'oả'], ['õa', 'oã'], ['ọa', 'oạ'],
  ['òe', 'oè'], ['óe', 'oé'], ['ỏe', 'oẻ'], ['õe', 'oẽ'], ['ọe', 'oẹ'],
  ['ùy', 'uỳ'], ['úy', 'uý'], ['ủy', 'uỷ'], ['ũy', 'uỹ'], ['ụy', 'uỵ'],
  ['òo', 'oò'], ['óo', 'oó'], ['ỏo', 'oỏ'], ['õo', 'oõ'], ['ọo', 'oọ'],
  ['ồô', 'ôồ'], ['ốô', 'ôố'], ['ổô', 'ôổ'], ['ỗô', 'ôỗ'], ['ộô', 'ôộ'],
];

const REGEX_TRIE_END = Symbol('REGEX_TRIE_END');
const UNICODE_WORD_CHAR = '[\\p{L}\\p{N}_]';

// --- Các hàm tiện ích xử lý chuỗi & Regex tương đương Python ---

function escapeRegex(str) {
  return str
    .replaceAll('/', '\\/')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function capitalize(str) {
  if (!str) return '';
  return str[0].toUpperCase() + str.slice(1).toLowerCase();
}

function titleCase(str) {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/(^|[^\p{L}])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

function createTranslator(fromChars, toChars) {
  const map = new Map();
  for (let idx = 0; idx < fromChars.length; idx++) {
    map.set(fromChars[idx], toChars[idx]);
  }
  return (str) => {
    let out = '';
    for (const ch of str) {
      out += map.get(ch) ?? ch;
    }
    return out;
  };
}

function cartesianProduct(arrays) {
  return arrays.reduce(
    (acc, curr) => acc.flatMap((prev) => curr.map((item) => [...prev, item])),
    [[]]
  );
}

class SimpleLRUCache {
  constructor(maxSize) {
    this.maxSize = maxSize; // null/Infinity = không giới hạn
    this.cache = new Map();
  }

  get(key) {
    if (!this.cache.has(key)) return undefined;
    const val = this.cache.get(key);
    this.cache.delete(key);
    this.cache.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.maxSize != null && this.cache.size >= this.maxSize) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }
    this.cache.set(key, val);
  }
}

// --- Lớp thay thế chuỗi 1 lượt dựa trên Trie ---

export class DictBasedOnePassStrReplacer {
  constructor(dictionary = {}, { caseSensitive = true, wordBoundary = '' } = {}) {
    this.caseSensitive = caseSensitive;
    this.dictionary = dictionary instanceof Map
      ? dictionary
      : new Map(Object.entries(dictionary));

    let regexString = this._buildTrieRegexStr(this.dictionary);
    regexString = this._wrapWordBoundaries(regexString, wordBoundary);

    const flags = caseSensitive ? 'gu' : 'giu';
    this.regex = new RegExp(regexString, flags);
  }

  _buildTrieRegexStr(dictionary) {
    const keys = dictionary instanceof Map
      ? Array.from(dictionary.keys())
      : Object.keys(dictionary);
    return DictBasedOnePassStrReplacer._trieToRegexStr(
      DictBasedOnePassStrReplacer._makeTrie(keys)
    );
  }

  _wrapWordBoundaries(regexString, wordBoundary) {
    if (wordBoundary === '\\b') {
      return `(?<!${UNICODE_WORD_CHAR})${regexString}(?!${UNICODE_WORD_CHAR})`;
    }
    if (wordBoundary) {
      return `(?<!${wordBoundary})${regexString}(?!${wordBoundary})`;
    }
    return regexString;
  }

  static _makeTrie(strings) {
    const fullTrie = new Map();
    for (const str of strings) {
      let trie = fullTrie;
      for (const ch of str) {
        if (!trie.has(ch)) {
          trie.set(ch, new Map());
        }
        trie = trie.get(ch);
      }
      trie.set(REGEX_TRIE_END, null);
    }
    return fullTrie;
  }

  static _trieToRegexStr(trie) {
    if (!trie || trie.size === 0) return '';

    if (trie.size === 2 && trie.has(REGEX_TRIE_END)) {
      for (const [ch, subTrie] of trie.entries()) {
        if (ch !== REGEX_TRIE_END) {
          return `(?:${escapeRegex(ch)}${this._trieToRegexStr(subTrie)})?`;
        }
      }
    }

    // Sắp xếp giảm dần theo mã ký tự, đẩy REGEX_TRIE_END xuống cuối giống Python
    const entries = Array.from(trie.entries()).sort((a, b) => {
      const aIsStr = a[0] !== REGEX_TRIE_END;
      const bIsStr = b[0] !== REGEX_TRIE_END;
      if (aIsStr !== bIsStr) return bIsStr ? 1 : -1;
      if (!aIsStr) return 0;
      return a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0;
    });

    const parts = [];
    for (const [ch, subTrie] of entries) {
      if (ch !== REGEX_TRIE_END) {
        parts.push(escapeRegex(ch) + this._trieToRegexStr(subTrie));
      }
    }

    if (trie.size > 1) {
      return `(?:${parts.join('|')})`;
    }
    return parts.join('');
  }

  _getReplacement(match) {
    if (this.caseSensitive) {
      return this.dictionary.get(match);
    }

    const replacement = this.dictionary.get(match.toLowerCase());
    if (match === capitalize(match)) {
      if (match === titleCase(match) && /\p{Lu}/u.test(replacement)) {
        return titleCase(replacement);
      }
      return replacement[0].toUpperCase() + replacement.slice(1);
    }
    if (match === match.toUpperCase()) {
      return replacement.toUpperCase();
    }
    return replacement;
  }

  replace(text) {
    if (!text) return text;
    const normalized = text.normalize('NFC');
    return normalized.replace(this.regex, (match) => this._getReplacement(match));
  }
}

export function makeRegexStrFromTokens(
  tokens,
  { caseSensitive = true, wordBoundary = '' } = {}
) {
  const replacer = new DictBasedOnePassStrReplacer({}, { caseSensitive, wordBoundary });
  const regexStr = DictBasedOnePassStrReplacer._trieToRegexStr(
    DictBasedOnePassStrReplacer._makeTrie(tokens)
  );
  return replacer._wrapWordBoundaries(regexStr, wordBoundary);
}

// --- 1. Chuẩn hóa vị trí dấu thanh (kiểu cũ <-> kiểu mới) ---

export function generateTonePlacementReplaceMapping(
  oldToNew = true,
  includesRareCasing = false
) {
  const reverseSentCase = (text) => text[0].toLowerCase() + text.slice(1).toUpperCase();
  const mapping = new Map();

  for (const pair of BASE_TONE_PLACEMENT_REPLACE_PAIRS) {
    const [fromChars, toChars] = oldToNew ? pair : [pair[1], pair[0]];
    mapping.set(fromChars, toChars);
    mapping.set(fromChars.toUpperCase(), toChars.toUpperCase());
    mapping.set(capitalize(fromChars), capitalize(toChars));
    if (includesRareCasing) {
      mapping.set(reverseSentCase(fromChars), reverseSentCase(toChars));
    }
  }
  return mapping;
}

const _newStyleReplacer = new DictBasedOnePassStrReplacer(
  generateTonePlacementReplaceMapping(true)
);
const _oldStyleReplacer = new DictBasedOnePassStrReplacer(
  generateTonePlacementReplaceMapping(false)
);

export const normalizeTonePlacementNewStyle = (text) => _newStyleReplacer.replace(text);
export const normalizeTonePlacementOldStyle = (text) => _oldStyleReplacer.replace(text);

// --- 2. Chuẩn hóa I / Y ---

const NON_EXISTENT_SINOVIET_TOKENS = new Set([
  'hỳ', 'lỳ', 'lỹ', 'mỷ', 'mý', 'sỳ', 'sý', 'sỵ', 'tỹ',
]);
const NON_EXISTENT_NATIVE_TOKENS = new Set(['kỉ', 'mĩ']);
const FIXED_TOKENS = new Set([
  'hì', 'lì', 'lỉ', 'lĩ', 'mỉ', 'mí', 'sì', 'sí', 'sị', 'tĩ', 'kỷ', 'lỷ', 'mỹ', 'sý',
]);

export class IYNormalizer extends DictBasedOnePassStrReplacer {
  static ONSETS = ['qu', 'h', 'k', 'l', 'm', 's', 't', 'v'];
  static LOWER_I_VARIANTS = 'iìíỉĩị';
  static LOWER_Y_VARIANTS = 'yỳýỷỹỵ';
  static I_VARIANTS = IYNormalizer.LOWER_I_VARIANTS + IYNormalizer.LOWER_I_VARIANTS.toUpperCase();
  static Y_VARIANTS = IYNormalizer.LOWER_Y_VARIANTS + IYNormalizer.LOWER_Y_VARIANTS.toUpperCase();

  static translateIToY = createTranslator(IYNormalizer.I_VARIANTS, IYNormalizer.Y_VARIANTS);
  static translateYToI = createTranslator(IYNormalizer.Y_VARIANTS, IYNormalizer.I_VARIANTS);

  static TRANS_TABLE_ROUTER = {
    i: IYNormalizer.translateYToI,
    y: IYNormalizer.translateIToY,
  };

  static SYLLABLE_PATTERN = `([${IYNormalizer.ONSETS.slice(1).join('')}]|${IYNormalizer.ONSETS[0]})?[${IYNormalizer.LOWER_I_VARIANTS}${IYNormalizer.LOWER_Y_VARIANTS}]`;

  static POSSIBLE_PRESET_STYLES = [
    'i', 'all_i',
    'y', 'all_y',
    'unified_i',
    'sinoviet_hklmqstv_y', 'hklmqstv_y',
    'sinoviet_hklmqst_y', 'hklmqst_y',
    'sinoviet_hklmqt_y', 'hklmqt_y',
  ];

  static DEFAULT_I_OVERRIDE_LIST = [
    'hi hi', 'hì hì', 'hí hí', 'hị hị', 'hì hục', 'hì hụi', 'hỉ hả',
    'hỉ mũi', 'hí hoáy', 'hí húi', 'hí hửng', 'hí hởn', 'hủ hỉ', 'hậu hĩ',
    'ki bo', 'ki cóp', 'ki-lô-gam', 'ki-ốt', 'kì cạch', 'kì cọ', 'kì kèo',
    'kì cùng', 'kì đà', 'kì giông', 'kí ninh', 'kĩ tính', 'kĩ càng',
    'cũ kĩ', 'cụ kị', 'ô li', 'li bì', 'li ti', 'li-ti', 'chi li',
    'cu li', 'mi li', 'lâm li', 'va li', 'phẳng lì', 'nhẵn lì', 'lì loà',
    'lì lợm', 'lì xì', 'lí nhí', 'lũ lĩ', 'kiết lị', 'mi-ca', 'mi-crô',
    'mi mắt', 'cù mì', 'lúa mì', 'khoai mì', 'bột mì', 'mì sợi', 'mì chính',
    'rễ mí', 'tỉ mỉ', 'mụ mị', 'cây si', 'nốt si', 'si-lic', 'đen sì',
    'hôi sì', 'hàn sì', 'sì sụp', 'mua sỉ', 'ti hí', 'ti gôn', 'ti-tan',
    'ti toe', 'đinh ti', 'ti trôn', 'ti ti', 'ti tỉ', 'ti tiện', 'tì tì',
    'tì vết', 'tì tay', 'tù tì', 'tí toáy', 'tí tách', 'tí teo', 'tí hon',
    'tỉ tê', 'bạc tỉ', 'tị nạnh', 'tí ti', 'ki ốt', 'si đa',
    // Từ Hán-Việt
    'ti tiện', 'tự ti', 'tị nạn', 'ghen tị', 'hồi tị', 'tị nạnh',
  ];

  constructor({
    ignoreLikelyProperNouns = true,
    h = 'y',
    k = 'y',
    l = 'y',
    m = 'y',
    qu = 'y',
    s = 'i',
    t = 'y',
    v = 'i',
    i = 'y',
    useSinovietHeuristic = true,
    iOverrideList = null,
    maxReplCacheSize = 0, // 0 = tắt cache, null = không giới hạn, >0 = giới hạn LRU
  } = {}) {
    // Gọi super với dict rỗng rồi tự biên dịch regex có capturing group cho âm đầu
    super({});

    const actualIOverrideList = iOverrideList !== null
      ? iOverrideList
      : IYNormalizer.DEFAULT_I_OVERRIDE_LIST;

    this.caseSensitive = false;
    this.ignoreLikelyProperNouns = ignoreLikelyProperNouns;
    this.iOverrideSet = new Set(actualIOverrideList);
    this.useSinovietHeuristic = useSinovietHeuristic;

    this.dictionary = IYNormalizer._generateExceptionPhrasesMapping(actualIOverrideList);

    let exceptionRegexString = this._buildTrieRegexStr(this.dictionary);
    if (exceptionRegexString) {
      exceptionRegexString += '|';
    }
    let regexString = `(?:${exceptionRegexString}${IYNormalizer.SYLLABLE_PATTERN})`;
    regexString = this._wrapWordBoundaries(regexString, '\\b');

    this.regex = new RegExp(regexString, 'giu');

    const onsetConfig = { h, k, l, m, qu, s, t, v, i };
    const transTablesRouter = {};
    for (const [key, val] of Object.entries(onsetConfig)) {
      const fn = IYNormalizer.TRANS_TABLE_ROUTER[val];
      if (!fn) {
        if (key === 'i') {
          throw new Error("Value for case of the standalone 'i' must be either 'i' or 'y'");
        }
        throw new Error(`Value for the case of '${key}' onset consonant must be either 'i' or 'y'`);
      }
      transTablesRouter[key] = fn;
    }
    this.transTablesRouter = transTablesRouter;
    this.maxReplCacheSize = maxReplCacheSize;
  }

  static _generateExceptionPhrasesMapping(phrases) {
    const actualSyllableRegex = new RegExp(`^${IYNormalizer.SYLLABLE_PATTERN}[ -]?$`, 'iu');
    const tokenizeRegex = new RegExp(`${UNICODE_WORD_CHAR}+[ -]?`, 'gu');
    const results = new Map();

    for (const phrase of phrases) {
      const normalizedPhrase = phrase.normalize('NFC');
      const syllables = normalizedPhrase.match(tokenizeRegex) || [];
      const combinationChoices = syllables.map((syllable) => {
        if (actualSyllableRegex.test(syllable)) {
          return [
            IYNormalizer.translateYToI(syllable),
            IYNormalizer.translateIToY(syllable),
          ];
        }
        return [syllable];
      });

      for (const combination of cartesianProduct(combinationChoices)) {
        results.set(combination.join(''), normalizedPhrase);
      }
    }
    return results;
  }

  static fromPresetStyle(
    style = 'sinoviet_hklmqt_y',
    {
      ignoreLikelyProperNouns = true,
      iOverrideList = null,
      maxReplCacheSize = 0,
    } = {}
  ) {
    const baseOpts = { ignoreLikelyProperNouns, iOverrideList, maxReplCacheSize };

    switch (style) {
      // Preset 1: Luôn chuyển thành 'i', không ngoại lệ
      case 'i':
      case 'all_i':
        return new IYNormalizer({
          ...baseOpts,
          h: 'i', k: 'i', l: 'i', m: 'i', qu: 'i', s: 'i', t: 'i', v: 'i', i: 'i',
          useSinovietHeuristic: false,
          iOverrideList: [],
        });

      // Preset 2: Luôn chuyển thành 'y', không ngoại lệ
      case 'y':
      case 'all_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'y', t: 'y', v: 'y', i: 'y',
          useSinovietHeuristic: false,
          iOverrideList: [],
        });

      case 'unified_i':
        return new IYNormalizer({
          ...baseOpts,
          h: 'i', k: 'i', l: 'i', m: 'i', qu: 'y', s: 'i', t: 'i', v: 'i', i: 'y',
          useSinovietHeuristic: false,
        });

      case 'sinoviet_hklmqstv_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'y', t: 'y', v: 'y', i: 'y',
          useSinovietHeuristic: true,
        });

      case 'hklmqstv_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'y', t: 'y', v: 'y', i: 'y',
          useSinovietHeuristic: false,
        });

      case 'sinoviet_hklmqst_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'y', t: 'y', v: 'i', i: 'y',
          useSinovietHeuristic: true,
        });

      case 'hklmqst_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'y', t: 'y', v: 'i', i: 'y',
          useSinovietHeuristic: false,
        });

      case 'hklmqt_y':
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'i', t: 'y', v: 'i', i: 'y',
          useSinovietHeuristic: false,
        });

      case 'sinoviet_hklmqt_y':
      default:
        return new IYNormalizer({
          ...baseOpts,
          h: 'y', k: 'y', l: 'y', m: 'y', qu: 'y', s: 'i', t: 'y', v: 'i', i: 'y',
          useSinovietHeuristic: true,
        });
    }
  }

  get maxReplCacheSize() {
    return this._maxReplCacheSize;
  }

  set maxReplCacheSize(value) {
    this._maxReplCacheSize = value;
    if (value === 0) {
      this._nonExcCache = null;
      this._excCache = null;
    } else {
      this._nonExcCache = new SimpleLRUCache(value);
      this._excCache = new SimpleLRUCache(value);
    }
  }

  _getReplacementCached(matchStr) {
    if (!this._excCache) return this._getReplacement(matchStr);
    const cached = this._excCache.get(matchStr);
    if (cached !== undefined) return cached;
    const res = this._getReplacement(matchStr);
    this._excCache.set(matchStr, res);
    return res;
  }

  _getNonExceptionalReplacementCached(matchStr, onset) {
    if (!this._nonExcCache) return this._computeNonExceptionalReplacement(matchStr, onset);
    const key = `${onset}\0${matchStr}`;
    const cached = this._nonExcCache.get(key);
    if (cached !== undefined) return cached;
    const res = this._computeNonExceptionalReplacement(matchStr, onset);
    this._nonExcCache.set(key, res);
    return res;
  }

  _computeNonExceptionalReplacement(matchStr, onset) {
    if (this.useSinovietHeuristic) {
      const lower = matchStr.toLowerCase();
      if (NON_EXISTENT_SINOVIET_TOKENS.has(lower)) {
        return IYNormalizer.translateYToI(matchStr);
      }
      if (NON_EXISTENT_NATIVE_TOKENS.has(lower)) {
        return IYNormalizer.translateIToY(matchStr);
      }
      if (FIXED_TOKENS.has(lower)) {
        return matchStr;
      }
    }

    const translator = onset
      ? this.transTablesRouter[onset]
      : this.transTablesRouter.i;
    return translator(matchStr);
  }

  _getNormalizedForm(matchStr, onsetGroup, offset) {
    if (this.ignoreLikelyProperNouns && offset > 0 && matchStr === capitalize(matchStr)) {
      return matchStr;
    }

    if (!onsetGroup && matchStr.length > 1) {
      return this._getReplacementCached(matchStr);
    }

    let onset = (onsetGroup || '').toLowerCase();
    if (onset === 'ſ') onset = 's';
    return this._getNonExceptionalReplacementCached(matchStr, onset);
  }

  replace(text) {
    if (!text) return text;
    const normalized = text.normalize('NFC');
    return normalized.replace(this.regex, (match, onsetGroup, offset) =>
      this._getNormalizedForm(match, onsetGroup, offset)
    );
  }
}