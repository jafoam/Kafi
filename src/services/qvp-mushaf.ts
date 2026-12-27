import {
  LAYER,
  QvpEngine,
  Sel,
  wasmUrl,
  type QvpAtlas,
  type QvpPage,
} from "@quran.ws/engine";
import type { PlatformAdapter } from "../platform/types";

export const QVP_RELEASE = "v0.6.0";
export const QVP_CDN_BASE = `https://cdn.quran.ws/qvp/${QVP_RELEASE}/`;

const CACHE_BUCKET = "mushaf";
const MAX_OPEN_PAGES = 10;
const TAJWEED_LAYER = typeof LAYER?.THEME === "number" ? LAYER.THEME : 10;

export interface TajweedFamily {
  id: string;
  colorLight: string;
  colorDark: string;
  prefixes: string[];
}

/** Standard Mushaf Tajweed color families mapped from @quran.ws/tajweed ruleIds. */
export const TAJWEED_FAMILIES: readonly TajweedFamily[] = [
  {
    id: "ghunnah",
    colorLight: "#d96a00",
    colorDark: "#ff9b3d",
    prefixes: ["noon-mushaddadah", "meem-mushaddadah", "ghunnah"],
  },
  {
    id: "qalqalah",
    colorLight: "#c81e1e",
    colorDark: "#ff5c5c",
    prefixes: ["qalqalah"],
  },
  {
    id: "madd-lazim",
    colorLight: "#7c1d6f",
    colorDark: "#e06cd4",
    prefixes: ["madd-lazim", "madd-wajib", "madd-muttasil"],
  },
  {
    id: "madd-jaiz",
    colorLight: "#b45309",
    colorDark: "#f59e0b",
    prefixes: ["madd-jaiz", "madd-munfasil", "madd-arid", "madd-lin", "madd-silah-kubra", "madd-badal"],
  },
  {
    id: "ikhfa",
    colorLight: "#047857",
    colorDark: "#34d399",
    prefixes: ["ikhfa", "iqlab"],
  },
  {
    id: "idgham",
    colorLight: "#0369a1",
    colorDark: "#38bdf8",
    prefixes: ["idgham"],
  },
  {
    id: "silent",
    colorLight: "#94a3b8",
    colorDark: "#64748b",
    prefixes: ["hamzat-wasl", "lam-shamsiyah", "silent"],
  },
];

export interface TajweedSpan {
  start: number;
  end: number;
  ruleId: string;
}

export interface TajweedAnalyzer {
  analyze(text: string): TajweedSpan[];
}

export function padPage3(page: number): string {
  return String(page).padStart(3, "0");
}

export function qvpPageUrl(page: number): string {
  return `${QVP_CDN_BASE}${padPage3(page)}.qvp`;
}

export function qvpLettersUrl(page: number): string {
  return `${QVP_CDN_BASE}${padPage3(page)}.qvl`;
}

export function qvpWordsUrl(page: number): string {
  return `${QVP_CDN_BASE}${padPage3(page)}.words.json`;
}

export function qvpCacheKey(file: string): string {
  return `qvp_${QVP_RELEASE}_${file.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
}

export function classifyTajweedRule(ruleId: string): number {
  const lower = ruleId.toLowerCase();
  for (let i = 0; i < TAJWEED_FAMILIES.length; i += 1) {
    if (TAJWEED_FAMILIES[i].prefixes.some((p) => lower.startsWith(p))) {
      return i;
    }
  }
  return -1;
}

const ARABIC_COMBINING_MARK_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

let tajweedAnalyzerPromise: Promise<TajweedAnalyzer> | null = null;

function loadTajweedAnalyzer(): Promise<TajweedAnalyzer> {
  if (tajweedAnalyzerPromise) return tajweedAnalyzerPromise;
  tajweedAnalyzerPromise = (async () => {
    const [{ Tajweed }, rulesMod] = await Promise.all([
      import("@quran.ws/tajweed"),
      import("@quran.ws/tajweed-rules"),
    ]);
    const corpus = (rulesMod as { default?: unknown }).default ?? rulesMod;
    return new Tajweed(corpus as ConstructorParameters<typeof Tajweed>[0]) as TajweedAnalyzer;
  })();
  tajweedAnalyzerPromise.catch(() => {
    tajweedAnalyzerPromise = null;
  });
  return tajweedAnalyzerPromise;
}

/**
 * Analyzes each ayah's actual QVP `qpc` word text with `@quran.ws/tajweed` and paints the
 * resulting code-point spans onto `QvpPage` via `Sel.wordChars(wordIndex, localFrom, localTo)`.
 * Running the analyzer directly on the page's own `qpc` strings guarantees exact alignment with
 * `Sel.wordChars` even on Hizb-marked ayahs (`۞`), mid-ayah waqf marks (`ۖ`/`ۚ`), and split ayahs.
 */
export function applyTajweedToQvpPage(
  page: QvpPage,
  analyzer: TajweedAnalyzer,
  isDark: boolean,
): void {
  page.clearLayer(TAJWEED_LAYER);
  if (!page.hasLetters()) return;

  // Group page words by ayah key in reading order.
  const wordsByAyah = new Map<string, number[]>();
  for (const w of page.words) {
    const key = `${w.surah}:${w.ayah}`;
    let list = wordsByAyah.get(key);
    if (!list) {
      list = [];
      wordsByAyah.set(key, list);
    }
    list.push(w.index);
  }

  const useQpc = page.hasForm("qpc");

  for (const wordIndices of wordsByAyah.values()) {
    const wordRanges: Array<{ index: number; start: number; end: number }> = [];
    const wordTexts: string[] = [];
    let cursor = 0;
    for (const idx of wordIndices) {
      const form = useQpc
        ? page.wordForm(idx, "qpc")
        : page.hasForm("rasm_uthmani")
          ? page.wordForm(idx, "rasm_uthmani")
          : page.words[idx].text;
      const text = form || "";
      const cpLen = Array.from(text).length;
      wordTexts.push(text);
      wordRanges.push({ index: idx, start: cursor, end: cursor + cpLen });
      cursor += cpLen + 1; // +1 for space separator between words
    }

    const ayahText = wordTexts.join(" ");
    if (!ayahText) continue;
    const ayahCps = Array.from(ayahText);
    const spans = analyzer.analyze(ayahText);
    if (!spans || spans.length === 0) continue;

    for (const span of spans) {
      const famIdx = classifyTajweedRule(span.ruleId);
      if (famIdx < 0) continue;
      const fam = TAJWEED_FAMILIES[famIdx];
      const color = isDark ? fam.colorDark : fam.colorLight;

      const spanStart = span.start;
      let spanEnd = span.end;
      // `qalqalah-sughra` matches `[ق ط ب ج د] + sukun + followingLetter`; trim the trailing
      // context letter so only the qalqalah letter and its sukun are colored red.
      if (
        span.ruleId.startsWith("qalqalah-sughra") &&
        spanEnd - spanStart >= 3 &&
        !ARABIC_COMBINING_MARK_RE.test(ayahCps[spanEnd - 1] ?? "")
      ) {
        spanEnd -= 1;
      }

      for (const wr of wordRanges) {
        if (wr.end <= spanStart) continue;
        if (wr.start >= spanEnd) break;
        const localFrom = Math.max(0, spanStart - wr.start);
        const localTo = Math.min(wr.end - wr.start - 1, spanEnd - 1 - wr.start);
        if (localTo >= localFrom) {
          page.style(Sel.wordChars(wr.index, localFrom, localTo), color, {
            layer: TAJWEED_LAYER,
          });
        }
      }
    }
  }
}

export function clearTajweedFromQvpPage(page: QvpPage): void {
  page.clearLayer(TAJWEED_LAYER);
}

export type QvpTajweedState = "off" | "light" | "dark";

export interface QvpMushafLoader {
  loadPage(pageNumber: number, withTajweed: boolean, isDark: boolean): Promise<QvpPage>;
  /** Synchronously returns an already-loaded QvpPage so page turns render on frame 0. */
  peekPage(pageNumber: number): QvpPage | null;
  /** Returns the Tajweed state currently applied to an open QvpPage instance. */
  getTajweedState(page: QvpPage): QvpTajweedState;
  prefetch(pageNumber: number, withTajweed?: boolean, isDark?: boolean): void;
  dispose(): void;
}

export function createQvpMushafLoader(
  platform: Pick<PlatformAdapter, "cacheGet" | "cachePut">,
  fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
): QvpMushafLoader {
  let enginePromise: Promise<{ engine: QvpEngine; atlas: QvpAtlas | null }> | null = null;
  const openPages = new Map<number, Promise<QvpPage>>();
  const readyPages = new Map<number, QvpPage>();
  const tajweedState = new WeakMap<QvpPage, QvpTajweedState>();
  const tajweedReqSeq = new WeakMap<QvpPage, number>();
  const letterAttached = new WeakSet<QvpPage>();
  const letterPromises = new WeakMap<QvpPage, Promise<void>>();
  const textDecoder = new TextDecoder();

  async function fetchCachedBytes(file: string): Promise<Uint8Array> {
    const key = qvpCacheKey(file);
    const cached = await platform.cacheGet(CACHE_BUCKET, key);
    if (cached) return new Uint8Array(cached);
    const res = await fetcher(`${QVP_CDN_BASE}${file}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${file}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    await platform.cachePut(CACHE_BUCKET, key, bytes).catch(() => undefined);
    return bytes;
  }

  function initEngine(): Promise<{ engine: QvpEngine; atlas: QvpAtlas | null }> {
    if (enginePromise) return enginePromise;
    enginePromise = (async () => {
      const wasmRes = await fetcher(wasmUrl.href);
      if (!wasmRes.ok) throw new Error(`HTTP ${wasmRes.status} loading qvp_ffi.wasm`);
      const wasmBytes = await wasmRes.arrayBuffer();
      const engine = await QvpEngine.init(wasmBytes);
      let atlas: QvpAtlas | null = null;
      try {
        const atlasBytes = await fetchCachedBytes("atlas.qva");
        atlas = engine.loadAtlas(atlasBytes);
      } catch {
        atlas = null;
      }
      return { engine, atlas };
    })();
    enginePromise.catch(() => {
      enginePromise = null;
    });
    return enginePromise;
  }

  function evictIfNeeded(): void {
    while (openPages.size > MAX_OPEN_PAGES) {
      const oldestKey = openPages.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = openPages.get(oldestKey);
      openPages.delete(oldestKey);
      readyPages.delete(oldestKey);
      oldest?.then((p) => {
        try {
          p.free();
        } catch {
          // Already freed.
        }
      }, () => undefined);
    }
  }

  function getBasePage(pageNumber: number): Promise<QvpPage> {
    const existing = openPages.get(pageNumber);
    if (existing) {
      openPages.delete(pageNumber);
      openPages.set(pageNumber, existing);
      return existing;
    }

    const promise = (async () => {
      const [{ engine }, bytes] = await Promise.all([
        initEngine(),
        fetchCachedBytes(`${padPage3(pageNumber)}.qvp`),
      ]);
      const loaded = engine.loadPage(bytes);
      readyPages.set(pageNumber, loaded);
      return loaded;
    })();

    promise.catch(() => {
      if (openPages.get(pageNumber) === promise) openPages.delete(pageNumber);
    });
    openPages.set(pageNumber, promise);
    evictIfNeeded();
    return promise;
  }

  function ensureLetters(page: QvpPage): Promise<void> {
    if (letterAttached.has(page) || page.hasLetters()) {
      letterAttached.add(page);
      return Promise.resolve();
    }
    const inFlight = letterPromises.get(page);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const p3 = padPage3(page.page);
      const [wordsBytes, lettersBytes] = await Promise.all([
        fetchCachedBytes(`${p3}.words.json`),
        fetchCachedBytes(`${p3}.qvl`),
      ]);
      if (!page.hasForm("qpc")) {
        const wordsJson = JSON.parse(textDecoder.decode(wordsBytes)) as Record<string, unknown>;
        page.attachWords(wordsJson);
      }
      if (!page.hasLetters()) {
        page.attachLetters(lettersBytes);
      }
      letterAttached.add(page);
    })();

    letterPromises.set(page, promise);
    promise.finally(() => {
      if (letterPromises.get(page) === promise) letterPromises.delete(page);
    });
    return promise;
  }

  async function loadPage(
    pageNumber: number,
    withTajweed: boolean,
    isDark: boolean,
  ): Promise<QvpPage> {
    const page = await getBasePage(pageNumber);
    const desiredState: QvpTajweedState = withTajweed ? (isDark ? "dark" : "light") : "off";
    const seq = (tajweedReqSeq.get(page) ?? 0) + 1;
    tajweedReqSeq.set(page, seq);

    if ((tajweedState.get(page) ?? "off") === desiredState) {
      return page;
    }
    if (withTajweed) {
      try {
        const [, analyzer] = await Promise.all([
          ensureLetters(page),
          loadTajweedAnalyzer(),
        ]);
        // Do not overwrite a newer state (e.g. user toggled Tajweed off or switched theme while loading).
        if (tajweedReqSeq.get(page) !== seq) return page;
        applyTajweedToQvpPage(page, analyzer, isDark);
        tajweedState.set(page, desiredState);
      } catch (err) {
        console.warn(`[qvp] tajweed load failed for page ${pageNumber}:`, err);
        // Leave tajweedState unchanged so subsequent loads retry and canvas doesn't cache as tajweed.
      }
    } else {
      clearTajweedFromQvpPage(page);
      tajweedState.set(page, "off");
    }
    return page;
  }

  function prefetch(pageNumber: number, withTajweed = false, isDark = false): void {
    if (pageNumber < 1 || pageNumber > 604) return;
    void loadPage(pageNumber, withTajweed, isDark).catch(() => undefined);
  }

  function dispose(): void {
    for (const p of openPages.values()) {
      p.then((page) => {
        try {
          page.free();
        } catch {
          // ignore
        }
      }, () => undefined);
    }
    openPages.clear();
    readyPages.clear();
    enginePromise?.then(({ engine, atlas }) => {
      try {
        atlas?.free();
        engine.free();
      } catch {
        // ignore
      }
    }, () => undefined);
    enginePromise = null;
  }

  return {
    loadPage,
    peekPage: (pageNumber: number) => readyPages.get(pageNumber) ?? null,
    getTajweedState: (page: QvpPage) => tajweedState.get(page) ?? "off",
    prefetch,
    dispose,
  };
}
