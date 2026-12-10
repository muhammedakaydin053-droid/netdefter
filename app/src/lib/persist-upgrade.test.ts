/**
 * Tarayıcıdaki mevcut verinin v1 → v2 yükseltmesi — GERÇEK hidrasyon yolu.
 *
 * Yalnızca bellekteki Zustand durumu değil, localStorage'a yazılan kayıt da
 * doğrulanır. İkinci açılış, AYNI localStorage verisiyle YENİ bir store örneği
 * (yeni Vite modül grafiği) üzerinden simüle edilir; migration ikinci açılışta
 * veriyi yeniden değiştirmemelidir.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

const KEY = "netdefter-yks-v1";

/** Tarayıcı depolaması stub'ı; store modülü yüklenmeden ÖNCE kurulur. */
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

async function boot(): Promise<{ srv: ViteDevServer; mod: any; fixture: any }> {
  const srv = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  const mod = await srv.ssrLoadModule("/src/lib/store.ts");
  const fixture = await srv.ssrLoadModule("/src/lib/__fixtures__/v1-state.ts");
  return { srv, mod, fixture };
}

let first: { srv: ViteDevServer; mod: any; fixture: any };
let second: { srv: ViteDevServer; mod: any; fixture: any } | null = null;
let diskAfterFirst = "";
let memoryAfterFirst: any;

before(async () => {
  storage.clear();
  first = await boot();
  const state = first.fixture.v1State();
  const payload = {
    version: 10,
    state: { ...state, settings: first.mod.useAppStore.getState().settings },
  };
  storage.set(KEY, JSON.stringify(payload));
  await first.mod.useAppStore.persist.rehydrate();
  diskAfterFirst = storage.get(KEY)!;
  memoryAfterFirst = first.mod.useAppStore.getState();

  // İkinci açılış: aynı localStorage, YENİ store örneği.
  second = await boot();
  await second.mod.useAppStore.persist.rehydrate();
});

after(async () => {
  await first?.srv.close();
  await second?.srv.close();
});

function disk(): any {
  return JSON.parse(storage.get(KEY)!).state;
}

describe("ilk açılış — bellek", () => {
  it("235 satır, arşiv 63", () => {
    assert.equal(memoryAfterFirst.topics.length, 235);
    assert.equal(memoryAfterFirst.archivedTopics.length, 63);
  });

  it("migrationVersion 4, journal 39 grup", () => {
    assert.equal(memoryAfterFirst.migration.migrationVersion, 4);
    assert.equal(Object.keys(memoryAfterFirst.migration.groups).length, 39);
  });

  it("İnorganik Bitti, tarihler korunmuş", () => {
    const row = memoryAfterFirst.topics.find((t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.equal(row.status, "Bitti");
    assert.equal(row.lastStudy, "2026-12-04");
    assert.equal(row.reviewDate, "2026-12-05");
  });
});

describe("ilk açılış — localStorage'a yazılan kayıt", () => {
  it("disk yeniden okunur ve migrationVersion 4", () => {
    assert.equal(disk().migration.migrationVersion, 4);
  });

  it("diskte journal 39 grup", () => {
    assert.equal(Object.keys(disk().migration.groups).length, 39);
  });

  it("diskte İnorganik Bitti, tarihler korunmuş", () => {
    const row = disk().topics.find((t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.ok(row, "diskte kayıt yok");
    assert.equal(row.status, "Bitti");
    assert.equal(row.lastStudy, "2026-12-04");
    assert.equal(row.reviewDate, "2026-12-05");
  });

  it("diskte 235 satır, 63 arşiv", () => {
    assert.equal(disk().topics.length, 235);
    assert.equal(disk().archivedTopics.length, 63);
  });

  it("bellek ve disk tutarlı", () => {
    assert.deepEqual(disk().topics, memoryAfterFirst.topics);
  });
});

describe("ikinci açılış — yeni store örneği, aynı localStorage", () => {
  it("yeni örnek aynı veriyi yükler", () => {
    const s = second!.mod.useAppStore.getState();
    assert.equal(s.topics.length, 235);
    assert.equal(s.archivedTopics.length, 63);
    assert.equal(s.migration.migrationVersion, 4);
    assert.equal(Object.keys(s.migration.groups).length, 39);
    const row = s.topics.find((t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.equal(row.status, "Bitti");
  });

  it("migration ikinci açılışta veriyi DEĞİŞTİRMEZ (disk bayt bayt aynı)", () => {
    assert.equal(storage.get(KEY), diskAfterFirst, "ikinci açılış diski yeniden yazdı");
  });
});
