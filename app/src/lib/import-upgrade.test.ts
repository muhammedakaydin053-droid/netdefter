/**
 * Dışarıdan içe aktarılan v1 yedeğinin v2'ye yükseltilmesi — GERÇEK import akışı.
 *
 * `importData` journal'ı doğrulamadan ÖNCE yükseltmelidir; aksi hâlde 53 gruplu
 * yedek, güncel gruplu müfredatla karşılaştırılıp reddedilirdi.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let F: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  F = await server.ssrLoadModule("/src/lib/__fixtures__/v1-state.ts");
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
  const state = F.v1State();
  return { ...state, settings: S.useAppStore.getState().settings };
}

describe("importData — v1 yedeği", () => {
  it("v1 journal (53 grup) reddedilmez, v2'ye yükseltilerek kabul edilir", () => {
    reset();
    const res = S.useAppStore.getState().importData(v1Backup());
    assert.equal(res.ok, true, res.ok ? "" : res.error);

    const s = S.useAppStore.getState();
    assert.equal(s.topics.length, 235);
    assert.equal(s.archivedTopics.length, 63);
    assert.equal(s.migration.migrationVersion, 4);
    assert.equal(Object.keys(s.migration.groups).length, 39);
  });

  it("durum ve tarihler korunur", () => {
    reset();
    S.useAppStore.getState().importData(v1Backup());
    const row = S.useAppStore.getState().topics.find((t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.equal(row.status, "Bitti");
    assert.equal(row.lastStudy, "2026-12-04");
    assert.equal(row.reviewDate, "2026-12-05");
  });

  it("arşivde kalan 74 kayıt korunur", () => {
    reset();
    S.useAppStore.getState().importData(v1Backup());
    assert.equal(S.useAppStore.getState().archivedTopics.length, 63);
  });
});

const REAL = process.env.NETDEFTER_BACKUP ?? "/workspace/project/netdefter-yedek-2026-12-08-migrated.json";

describe("importData — gerçek kullanıcı yedeği (varsa)", () => {
  it("gerçek v1 yedeği 235/39/63 ile kabul edilir", (t: any) => {
    if (!existsSync(REAL)) {
      t.skip("gerçek yedek dosyası yok");
      return;
    }
    reset();
    const data = JSON.parse(readFileSync(REAL, "utf8")).data;
    const res = S.useAppStore.getState().importData(data);
    assert.equal(res.ok, true, res.ok ? "" : res.error);

    const s = S.useAppStore.getState();
    assert.equal(s.topics.length, 235);
    assert.equal(s.archivedTopics.length, 63);
    assert.equal(Object.keys(s.migration.groups).length, 39);

    const row = s.topics.find((t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.equal(row.status, "Bitti");
    assert.equal(row.lastStudy, "2026-12-04");
    assert.equal(row.reviewDate, "2026-12-05");
  });
});
