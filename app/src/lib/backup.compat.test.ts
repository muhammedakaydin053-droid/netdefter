/**
 * Yedek uyumluluğu — hangi yedekler kabul edilir, hangileri reddedilir.
 *
 * Reddedilen yedek sessizce dönüştürülmez veya silinmez; açıklayıcı hata döner.
 * v2 yedeği dışa aktarılıp yeniden içe aktarıldığında veri birebir korunur.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let F: any;
let B: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  F = await server.ssrLoadModule("/src/lib/__fixtures__/v1-state.ts");
  B = await server.ssrLoadModule("/src/lib/backup.ts");
});

after(async () => {
  await server?.close();
});

function reset() {
  S.useAppStore.setState({
    topics: S.seedTopics(),
    archivedTopics: [],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    daily: [],
    carry: [],
    migration: undefined,
    frozenPlan: {},
    frozenPlanFrom: "",
    backup: null,
  });
}

function v1Backup() {
  return { ...F.v1State(), settings: S.useAppStore.getState().settings };
}

describe("kabul edilen yedekler", () => {
  it("v1 journal'lı yedek kabul edilir", () => {
    reset();
    const res = S.useAppStore.getState().importData(v1Backup());
    assert.equal(res.ok, true, res.ok ? "" : res.error);
  });

  it("v2 yedeği dışa aktar → içe aktar: veri birebir korunur", () => {
    reset();
    S.useAppStore.getState().importData(v1Backup());
    const first = S.useAppStore.getState();
    const raw = B.serializeBackup(first);
    const parsed = B.parseBackup(raw);
    assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);

    reset();
    const res = S.useAppStore.getState().importData(parsed.data);
    assert.equal(res.ok, true, res.ok ? "" : res.error);

    const second = S.useAppStore.getState();
    assert.equal(second.topics.length, first.topics.length);
    assert.equal(second.archivedTopics.length, first.archivedTopics.length);
    assert.equal(Object.keys(second.migration.groups).length, 47);
    assert.deepEqual(second.topics, first.topics, "v2 round-trip veriyi değiştirdi");
  });
});

describe("reddedilen yedekler", () => {
  it("journal'sız birleştirilmiş yedek reddedilir", () => {
    reset();
    const data = v1Backup();
    delete (data as any).migration;
    const res = S.useAppStore.getState().importData(data);
    assert.equal(res.ok, false);
    assert.match(res.error, /journal/i, "hata mesajı journal'dan söz etmiyor");
  });

  it("birleştirme öncesi (283 satırlık) yedek reddedilir", () => {
    reset();
    const state = F.v1State();
    // Kaynak satırlar arşiv yerine AKTİF listede: birleştirme öncesi biçim.
    const data = {
      ...state,
      topics: [...state.topics, ...state.archivedTopics],
      archivedTopics: [],
      settings: S.useAppStore.getState().settings,
    };
    delete (data as any).migration;
    const res = S.useAppStore.getState().importData(data);
    assert.equal(res.ok, false);
    assert.match(res.error, /birleştirme öncesi|migration/i);
  });

  it("reddedilen yedek hiçbir state değiştirmez", () => {
    reset();
    const before = S.useAppStore.getState().topics.length;
    const data = v1Backup();
    delete (data as any).migration;
    S.useAppStore.getState().importData(data);
    assert.equal(S.useAppStore.getState().topics.length, before);
    assert.equal(S.useAppStore.getState().archivedTopics.length, 0);
  });

  it("bilinmeyen journal sürümü reddedilir", () => {
    reset();
    const data = v1Backup();
    data.migration = { ...data.migration, migrationVersion: 3 };
    const res = S.useAppStore.getState().importData(data);
    assert.equal(res.ok, false);
    assert.match(res.error, /journal/i);
  });
});
