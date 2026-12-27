import { describe, expect, it, vi } from "vitest";
import {
  applyTajweedToQvpPage,
  classifyTajweedRule,
  clearTajweedFromQvpPage,
  qvpCacheKey,
  qvpLettersUrl,
  qvpPageUrl,
  qvpWordsUrl,
  TAJWEED_FAMILIES,
} from "../src/services/qvp-mushaf";
import { buildAyahWordMap, type PageWords } from "../src/services/word-translations";
import type { QvpPage } from "@quran.ws/engine";

describe("qvp-mushaf (Quran Engine + Quran Tajweed)", () => {
  it("builds versioned cdn.quran.ws URLs and stable cache keys", () => {
    expect(qvpPageUrl(1)).toBe("https://cdn.quran.ws/qvp/v0.6.0/001.qvp");
    expect(qvpLettersUrl(604)).toBe("https://cdn.quran.ws/qvp/v0.6.0/604.qvl");
    expect(qvpWordsUrl(42)).toBe("https://cdn.quran.ws/qvp/v0.6.0/042.words.json");
    expect(qvpCacheKey("001.qvp")).toBe("qvp_v0.6.0_001.qvp");
  });

  it("classifies @quran.ws/tajwid-annotations ruleIds into Tajweed color families", () => {
    expect(TAJWEED_FAMILIES[classifyTajweedRule("qalqalah-sughra.1")]?.id).toBe("qalqalah");
    expect(TAJWEED_FAMILIES[classifyTajweedRule("noon-mushaddadah.1")]?.id).toBe("ghunnah");
    expect(TAJWEED_FAMILIES[classifyTajweedRule("madd-lazim-kalimi.1")]?.id).toBe("madd-lazim");
    expect(TAJWEED_FAMILIES[classifyTajweedRule("ikhfa-haqiqi.2")]?.id).toBe("ikhfa");
    expect(TAJWEED_FAMILIES[classifyTajweedRule("idgham-bighunnah.1")]?.id).toBe("idgham");
    expect(classifyTajweedRule("unknown-rule")).toBe(-1);
  });

  it("applies ayah code-point spans onto QvpPage wordChars (including QPC form & qalqalah-sughra trim) and clears layer cleanly", () => {
    const style = vi.fn(() => 1);
    const clearLayer = vi.fn();
    const fakePage = {
      words: [
        { index: 0, surah: 5, ayah: 82, word: 11, text: "أَقْرَبَهُم" },
        { index: 1, surah: 5, ayah: 82, word: 12, text: "مَّوَدَّةࣰ" },
      ],
      hasLetters: () => true,
      hasForm: (f: string) => f === "qpc",
      wordForm: (idx: number) => (idx === 0 ? "أَقۡرَبَهُم" : "مَّوَدَّةࣰ"),
      style,
      clearLayer,
    } as unknown as QvpPage;

    const qalqalahIdx = classifyTajweedRule("qalqalah-sughra.1");
    applyTajweedToQvpPage(
      fakePage,
      {
        // "قۡر" is indices 2..5 in "أَقۡرَبَهُم"; trimming trailing context letter "ر" should color 2..3 ("قۡ").
        analyze: () => [{ start: 2, end: 5, ruleId: "qalqalah-sughra.1" }],
      },
      false,
    );

    expect(clearLayer).toHaveBeenCalledTimes(1);
    expect(style).toHaveBeenCalledTimes(1);
    expect(style.mock.calls[0][0]).toEqual(expect.objectContaining({ a: 0, b: 2, c: 3 }));
    expect(style.mock.calls[0][1]).toBe(TAJWEED_FAMILIES[qalqalahIdx].colorLight);

    clearTajweedFromQvpPage(fakePage);
    expect(clearLayer).toHaveBeenCalledTimes(2);
  });

  it("maps bundled page rows + word glosses to 1-based ayah:word keys including split ayahs", () => {
    const prevRows = [
      { l: 15, t: "a", w: [["2:255", ["c1", "c2"]]] },
    ];
    const pageRows = [
      { l: 1, t: "a", w: [["2:255", ["c3", "end1"]], ["2:256", ["c4", "c5", "end2"]]] },
    ];
    const pageWords: PageWords = new Map([
      ["c3", { translation: "Allah", transliteration: "allahu", position: 0 }],
      ["c4", { translation: "tidak ada", transliteration: "la", position: 0 }],
      ["c5", { translation: "paksaan", transliteration: "ikraha", position: 0 }],
    ]);

    const mapped = buildAyahWordMap(pageRows, prevRows, pageWords);
    expect(mapped.get("2:255:3")).toEqual({
      translation: "Allah",
      transliteration: "allahu",
      position: 3,
    });
    expect(mapped.has("2:255:4")).toBe(false); // end medallion omitted
    expect(mapped.get("2:256:1")?.translation).toBe("tidak ada");
    expect(mapped.get("2:256:2")?.translation).toBe("paksaan");
  });
});
