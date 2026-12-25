import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PlatformAdapter } from "../src/platform/types";
import {
  createTilawaController,
  DEFAULT_TILAWA_ASSET_BASE,
  hasCachedTilawaModel,
  isStaleModelKey,
  pronunciationForStrictness,
  resolveOrtWasmPaths,
  resolveTilawaAssetBase,
} from "../src/services/tilawa-controller";

const mockEvents: string[] = [];
const mockFreePolicies: unknown[] = [];
const mockMemPolicies: unknown[] = [];
let releaseNativeStop: (() => void) | null = null;
let nativeStopCalls = 0;
let nativeStartCalls = 0;
let sessionCount = 0;

vi.mock("@tilawa/core", () => ({
  MODEL_REGISTRY: {
    schema: 2,
    tiers: [
      {
        tier: "lite",
        id: "tilawa-v6-lite-int8",
        version: "2",
        base: "models/tilawa-v6-lite-int8/2/",
        bytes: 25730001,
        sha256: "fa3afec750979740f4477cee9837f9fbe07290eea239e11743baddb06f19d8a0",
      },
    ],
    verifier: {
      id: "tilawa-v6-verifier-int8",
      version: "2",
      base: "models/tilawa-v6-verifier-int8/2/",
      file: "verifier.onnx",
      bytes: 13692713,
      sha256: "292b3eb01361e3d6c43b4ab07f68770026708e74abd0f9b0a91fc95057299a2a",
    },
  },
  withBase: vi.fn((reg, base) => ({ ...reg, base })),
  fetchModel: vi.fn(async () => ({ tier: { tier: "lite" }, bytes: new Uint8Array(1), fromCache: false })),
  fetchV6Verifier: vi.fn(async () => ({ verifier: { id: "tilawa-v6-verifier-int8" }, bytes: new Uint8Array(1), fromCache: false })),
}));

vi.mock("@tilawa/core/web", () => ({
  createTilawa: vi.fn(async () => ({
    startFreeRecitation: (policy?: unknown) => {
      const id = ++sessionCount;
      mockEvents.push(`create-session:${id}`);
      mockFreePolicies.push(policy);
      return {
        subscribe: () => () => {},
        pushAudio: async () => [],
        end: async () => [],
        mistakes: () => [],
        dispose: () => {},
      };
    },
    startMemorization: (_passage: unknown, policy?: unknown) => {
      const id = ++sessionCount;
      mockEvents.push(`create-session:${id}`);
      mockMemPolicies.push(policy);
      return {
        subscribe: () => () => {},
        pushAudio: async () => [],
        end: async () => [],
        mistakes: () => [],
        dispose: () => {},
      };
    },
    listen: vi.fn(),
    dispose: vi.fn(async () => {}),
  })),
}));

vi.mock("@tilawa/core/assets/ref-v6-45.json", () => ({
  default: { ayahs: [] },
}));

function createDesktopMockPlatform(): PlatformAdapter {
  return {
    isDesktop: true,
    getPageImageUrl: async () => "",
    cacheGet: async () => null,
    cachePut: async () => {},
    cacheHas: async () => false,
    cacheDelete: async () => {},
    kvGet: async () => null,
    kvSet: async () => {},
    createTilawaStorage: () => ({
      get: async () => null,
      put: async () => {},
      delete: async () => {},
      keys: async () => [],
    }),
    startNativeMic: async () => {
      nativeStartCalls += 1;
      mockEvents.push(`native-start:${nativeStartCalls}`);
      return async () => {
        nativeStopCalls += 1;
        mockEvents.push(`native-stop-begin:${nativeStopCalls}`);
        await new Promise<void>((resolve) => {
          releaseNativeStop = resolve;
        });
        mockEvents.push(`native-stop-end:${nativeStopCalls}`);
      };
    },
  };
}

describe("tilawa-controller concurrency", () => {
  beforeEach(() => {
    mockEvents.length = 0;
    mockFreePolicies.length = 0;
    mockMemPolicies.length = 0;
    releaseNativeStop = null;
    nativeStopCalls = 0;
    nativeStartCalls = 0;
    sessionCount = 0;
  });

  it("deduplicates concurrent stop() calls and serializes startSession() behind in-flight stop()", async () => {
    const controller = createTilawaController(createDesktopMockPlatform());
    await controller.startFree(() => {});

    const stop1 = controller.stop();
    const stop2 = controller.stop();
    expect(stop1).toBe(stop2);

    const restartPromise = controller.startFree(() => {});

    // Wait a microtask tick to verify restart has NOT started mic while stop is pending
    await Promise.resolve();
    await Promise.resolve();
    expect(nativeStartCalls).toBe(1);
    expect(nativeStopCalls).toBe(1);

    releaseNativeStop!();
    await Promise.all([stop1, stop2, restartPromise]);

    expect(nativeStartCalls).toBe(2);
    expect(mockEvents).toEqual([
      "create-session:1",
      "native-start:1",
      "native-stop-begin:1",
      "native-stop-end:1",
      "create-session:2",
      "native-start:2",
    ]);

    controller.dispose();
  });

  it("uses tilawa.dev CDN on web by default, /ort/ on desktop, and honors VITE_ORT_WASM_PATH override", () => {
    expect(resolveOrtWasmPaths(false, "")).toBeUndefined();
    expect(resolveOrtWasmPaths(true, "")).toBe("/ort/");
    expect(resolveOrtWasmPaths(false, "https://cdn.example.com/ort")).toBe(
      "https://cdn.example.com/ort/",
    );
  });

  it("defaults Tilawa assetBase to Kafi Cloudflare Pages v6 and honors VITE_TILAWA_ASSET_BASE override", () => {
    expect(DEFAULT_TILAWA_ASSET_BASE).toBe("https://kafi.zudd.in/tilawa/v6/");
    expect(resolveTilawaAssetBase("")).toBe(DEFAULT_TILAWA_ASSET_BASE);
    expect(resolveTilawaAssetBase("https://cdn.example.com/tilawa/v6")).toBe(
      "https://cdn.example.com/tilawa/v6/",
    );
  });

  it("forces wasm execution provider, lite tier, telemetry: false, and Cloudflare Pages v6 assetBase", async () => {
    const { createTilawa } = await import("@tilawa/core/web");
    const mockCreate = vi.mocked(createTilawa);
    mockCreate.mockClear();

    const controller = createTilawaController(createDesktopMockPlatform());
    await controller.ensureReady();
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        assetBase: DEFAULT_TILAWA_ASSET_BASE,
        tier: "lite",
        providers: ["wasm"],
        telemetry: false,
      }),
    );
    controller.dispose();
  });

  it("treats v1-v5 model keys as stale and only warms up when both v6 lite and verifier are cached", async () => {
    expect(isStaleModelKey("spliced-clean@1-int8/model.onnx")).toBe(true);
    expect(isStaleModelKey("tilawa-v2-lite-c16-l128-int8@1/model.onnx")).toBe(true);
    expect(isStaleModelKey("tilawa-v3-lite-c16-l256-int8@1/model.onnx")).toBe(true);
    expect(isStaleModelKey("tilawa-v5-word-microscope-int8@1/model.onnx")).toBe(true);
    expect(isStaleModelKey("tilawa-v6-lite-int8@2/model.onnx")).toBe(false);
    expect(isStaleModelKey("tilawa-v6-verifier-int8@2/verifier.onnx")).toBe(false);

    expect(hasCachedTilawaModel(["tilawa-v6-lite-int8@2/model.onnx"])).toBe(false);
    expect(
      hasCachedTilawaModel([
        "tilawa-v6-lite-int8@2/model.onnx",
        "tilawa-v6-verifier-int8@2/verifier.onnx",
      ]),
    ).toBe(true);

    const { createTilawa } = await import("@tilawa/core/web");
    const mockCreate = vi.mocked(createTilawa);
    mockCreate.mockClear();

    const emptyController = createTilawaController(createDesktopMockPlatform());
    await emptyController.warmupIfCached();
    expect(mockCreate).not.toHaveBeenCalled();
    emptyController.dispose();

    const staleOnly = createDesktopMockPlatform();
    staleOnly.createTilawaStorage = () => ({
      get: async () => null,
      put: async () => {},
      delete: async () => {},
      keys: async () => [
        "spliced-clean@1-int8/model.onnx",
        "tilawa-v2-lite-c16-l128-int8@1/model.onnx",
        "tilawa-v3-lite-c16-l256-int8@1/model.onnx",
        "tilawa-v5-word-microscope-int8@1/model.onnx",
      ],
    });
    const staleController = createTilawaController(staleOnly);
    await staleController.warmupIfCached();
    expect(mockCreate).not.toHaveBeenCalled();
    staleController.dispose();

    const cachedPlatform = createDesktopMockPlatform();
    cachedPlatform.createTilawaStorage = () => ({
      get: async () => null,
      put: async () => {},
      delete: async () => {},
      keys: async () => [
        "tilawa-v6-lite-int8@2/model.onnx",
        "tilawa-v6-verifier-int8@2/verifier.onnx",
      ],
    });
    const cachedController = createTilawaController(cachedPlatform);
    await cachedController.warmupIfCached();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    cachedController.dispose();
  });

  it("prefetchModel downloads lite v6 model and v6 verifier without booting WASM and skips when already cached", async () => {
    const { fetchModel, fetchV6Verifier } = await import("@tilawa/core");
    const { createTilawa } = await import("@tilawa/core/web");
    const mockFetch = vi.mocked(fetchModel);
    const mockVerifier = vi.mocked(fetchV6Verifier);
    const mockCreate = vi.mocked(createTilawa);
    mockFetch.mockClear();
    mockVerifier.mockClear();
    mockCreate.mockClear();

    const emptyController = createTilawaController(createDesktopMockPlatform());
    await emptyController.prefetchModel?.();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(expect.objectContaining({ tier: "lite" }));
    expect(mockVerifier).toHaveBeenCalledTimes(1);
    expect(mockCreate).not.toHaveBeenCalled();
    emptyController.dispose();

    mockFetch.mockClear();
    mockVerifier.mockClear();
    const cachedPlatform = createDesktopMockPlatform();
    cachedPlatform.createTilawaStorage = () => ({
      get: async () => null,
      put: async () => {},
      delete: async () => {},
      keys: async () => [
        "tilawa-v6-lite-int8@2/model.onnx",
        "tilawa-v6-verifier-int8@2/verifier.onnx",
      ],
    });
    const cachedController = createTilawaController(cachedPlatform);
    await cachedController.prefetchModel?.();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockVerifier).not.toHaveBeenCalled();
    cachedController.dispose();
  });

  it("maps strictness levels to Tilawa v6 Pronunciation Mode policy", async () => {
    expect(pronunciationForStrictness("easy")).toBe(false);
    expect(pronunciationForStrictness("strict")).toBe(true);
    const normal = pronunciationForStrictness("normal");
    expect(typeof normal).toBe("object");
    if (typeof normal === "object" && normal.classes) {
      expect(normal.classes).toContain("short_vowel");
      expect(normal.classes).toContain("consonant_qaf_kaf");
      expect(normal.classes).toContain("consonant_other");
      expect(normal.classes).not.toContain("madd_natural");
    }

    const controller = createTilawaController(createDesktopMockPlatform());
    controller.setStrictness?.("easy");
    await controller.startMemorization({ surah: 1, fromAyah: 1, toAyah: 7 }, () => {});
    expect(mockMemPolicies[0]).toEqual({ countSelfCorrections: true, pronunciation: false });
    controller.dispose();
  });
});
