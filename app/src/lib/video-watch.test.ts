/**
 * Bağımsız video izleme takibi.
 *
 * Video durumu konu takibinden ayrıdır: aynı video birden çok satırda görünse
 * tek kayıt kullanılır, persist/backup ile korunur ve konu alanlarına dokunmaz.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

const KEY = "netdefter-yks-v1";
const storage = new Map<string, string>();
const ls = {
  getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
  setItem: (k: string, v: string) => {
    storage.set(k, String(v));
  },
  removeItem: (k: string) => {
    storage.delete(k);
  },
  clear: () => storage.clear(),
  key: (i: number) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};
(globalThis as any).localStorage = ls;
(globalThis as any).window = { localStorage: ls };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function boot(): Promise<{ srv: ViteDevServer; mod: any; V: any; B: any }> {
  const srv = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  const mod = await srv.ssrLoadModule("/src/lib/store.ts");
  const V = await srv.ssrLoadModule("/src/lib/videos.ts");
  const B = await srv.ssrLoadModule("/src/lib/backup.ts");
  return { srv, mod, V, B };
}

let first: { srv: ViteDevServer; mod: any; V: any; B: any };
let second: { srv: ViteDevServer; mod: any; V: any; B: any } | null = null;

before(async () => {
  storage.clear();
  first = await boot();
  await first.mod.useAppStore.persist.rehydrate();
});

after(async () => {
  await first?.srv.close();
  await second?.srv.close();
});

describe("video izleme — temel davranış", () => {
  it("toggle işaretler ve kaldırır", () => {
    const s = () => first.mod.useAppStore.getState();
    assert.deepEqual(s().watchedVideos, {});
    s().toggleVideoWatched("v001");
    assert.match(s().watchedVideos.v001, ISO);
    s().toggleVideoWatched("v001");
    assert.equal("v001" in s().watchedVideos, false);
  });

  it("aynı video iki satırda görünse tek durum kullanılır", () => {
    const ids = first.V.VIDEOS.filter((v: any) => v.id === "v460")[0].rowIds;
    assert.equal(ids.length, 2, "v460 iki satıra bağlı olmalı");
    const s = () => first.mod.useAppStore.getState();
    s().toggleVideoWatched("v460");
    const marked = s().watchedVideos.v460;
    assert.match(marked, ISO);
    // İki satırın listesinde de aynı kimlik ve aynı durum okunur.
    for (const rowId of ids) {
      const list = first.V.videosForRow(rowId);
      assert.ok(list.some((v: any) => v.id === "v460"));
      assert.equal(s().watchedVideos["v460"], marked);
    }
    s().toggleVideoWatched("v460");
    assert.equal("v460" in s().watchedVideos, false);
  });

  it("konu durumu, sorular, tekrar tarihi ve plan değişmez", () => {
    const s = () => first.mod.useAppStore.getState();
    const before = JSON.stringify({
      topics: s().topics,
      daily: s().daily,
      frozenPlan: s().frozenPlan,
      settings: s().settings,
    });
    s().toggleVideoWatched("v175");
    s().toggleVideoWatched("v187");
    const after = JSON.stringify({
      topics: s().topics,
      daily: s().daily,
      frozenPlan: s().frozenPlan,
      settings: s().settings,
    });
    assert.equal(after, before, "video işareti konu/plan verisini değiştirdi");
    s().toggleVideoWatched("v175");
    s().toggleVideoWatched("v187");
  });
});

describe("video izleme — kalıcılık", () => {
  it("localStorage'a yazılır ve yeni örnekte geri yüklenir", async () => {
    const s = () => first.mod.useAppStore.getState();
    s().toggleVideoWatched("v460");
    const disk = JSON.parse(storage.get(KEY)!);
    assert.equal(typeof disk.state.watchedVideos.v460, "string", "diske yazılmadı");

    second = await boot();
    await second.mod.useAppStore.persist.rehydrate();
    const restored = second.mod.useAppStore.getState().watchedVideos;
    assert.equal(typeof restored.v460, "string", "yeniden açılışta kayboldu");
    assert.equal(restored.v460, disk.state.watchedVideos.v460);
  });

  it("eski kayıtta alan yoksa boş kabul edilir", async () => {
    const raw = JSON.parse(storage.get(KEY)!);
    delete raw.state.watchedVideos;
    storage.set(KEY, JSON.stringify(raw));
    const third = await boot();
    await third.mod.useAppStore.persist.rehydrate();
    assert.deepEqual(third.mod.useAppStore.getState().watchedVideos, {});
    await third.srv.close();
  });

  it("yedeğe yazılır ve geri okunur; alan yoksa boş", () => {
    const state = first.mod.useAppStore.getState();
    const data = first.B.toBackupData(state);
    assert.equal(typeof data.watchedVideos.v460, "string");

    const parsed = first.B.parseBackup(first.B.serializeBackup(state));
    assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);
    assert.equal(parsed.data.watchedVideos.v460, data.watchedVideos.v460);

    const legacy = { ...data } as any;
    delete legacy.watchedVideos;
    const parsedLegacy = first.B.parseBackup(
      JSON.stringify({ format: "netdefter-yks-backup", version: 1, exportedAt: "", app: "NetDefter", data: legacy }),
    );
    assert.equal(parsedLegacy.ok, true);
    assert.deepEqual(parsedLegacy.data.watchedVideos, {});
  });
});
