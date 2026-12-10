/**
 * Journal v1 → v2 yükseltmesi.
 *
 * 6 emekli grup düşürülmeli, kalan 47 grup korunmalı, `Bitti` onarımı yalnızca
 * hedef kimlikte ve yalnızca "Çalışıyorum" durumunda uygulanmalı. Fonksiyon
 * idempotent olmalı ve girdiyi mutasyona uğratmamalı.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
});

after(async () => {
  await server?.close();
});

function group(id: string) {
  return {
    migrationVersion: 1,
    canonicalId: id,
    sourceIds: [id, `${id} (eski)`],
    mergedFrom: ["a", "b"],
    archivedIds: [`${id} (eski)`],
    dailyRemapped: 0,
    result: {
      status: "Başlamadım",
      total: null,
      correct: null,
      wrong: null,
      lastStudy: "",
      reviewDate: "",
      reviewSource: "auto",
    },
    deferredAuto: [],
    appliedAt: null,
    reconstructed: false,
  };
}

/** 6 emekli + 47 korunan = 53 grup */
function v1Journal() {
  const groups: Record<string, unknown> = {};
  for (const id of S.RETIRED_MERGED_GROUPS) groups[id] = group(id);
  for (let i = 1; i <= 47; i++) groups[`Test|Ders|Konu ${i}|Alt ${i}`] = group(`Test|Ders|Konu ${i}|Alt ${i}`);
  return { migrationVersion: 1, groups };
}

function topic(id: string, status: string) {
  const [exam, subject, topicName, subtopic] = id.split("|");
  return {
    id,
    exam,
    subject,
    topic: topicName,
    subtopic,
    status,
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "2026-12-04",
    reviewDate: "2026-12-05",
    source: "",
    note: "",
  };
}

describe("upgradeStateV1ToV2", () => {
  it("MIGRATION_VERSION 4, 6 + 1 + 7 emekli grup tanımlı", () => {
    assert.equal(S.MIGRATION_VERSION, 4);
    assert.equal(S.RETIRED_MERGED_GROUPS.length, 6);
    assert.equal(S.RETIRED_MERGED_GROUPS_V3.length, 1);
    assert.equal(S.RETIRED_MERGED_GROUPS_V4.length, 7);
  });

  it("53 gruptan 6 emekliyi düşürür, 47 bırakır", () => {
    const out = S.upgradeStateV1ToV2({ migration: v1Journal(), topics: [] });
    assert.equal(out.upgraded, true);
    assert.equal(out.state.migration.migrationVersion, 2);
    assert.equal(Object.keys(out.state.migration.groups).length, 47);
    for (const id of S.RETIRED_MERGED_GROUPS) {
      assert.equal(id in out.state.migration.groups, false, `emekli grup kaldı: ${id}`);
    }
  });

  it("Bitti onarımını yalnızca hedef kimlikte uygular", () => {
    const target = topic(S.V2_STATUS_REPAIR.id, "Çalışıyorum");
    const other = topic("TYT|Biyoloji|Hücre|Organeller", "Çalışıyorum");
    const out = S.upgradeStateV1ToV2({ migration: v1Journal(), topics: [target, other] });
    const fixed = out.state.topics.find((t: any) => t.id === S.V2_STATUS_REPAIR.id);
    assert.equal(fixed.status, "Bitti");
    assert.equal(fixed.lastStudy, "2026-12-04", "son çalışma bozuldu");
    assert.equal(fixed.reviewDate, "2026-12-05", "tekrar tarihi bozuldu");
    assert.equal(
      out.state.topics.find((t: any) => t.id === other.id).status,
      "Çalışıyorum",
      "ilgisiz satır değişti",
    );
  });

  it("durum zaten Bitti ise dokunmaz", () => {
    const target = topic(S.V2_STATUS_REPAIR.id, "Bitti");
    const out = S.upgradeStateV1ToV2({ migration: v1Journal(), topics: [target] });
    assert.equal(out.state.topics[0].status, "Bitti");
  });

  it("idempotenttir: v2 journal'a ikinci kez dokunmaz", () => {
    const once = S.upgradeStateV1ToV2({ migration: v1Journal(), topics: [] });
    const twice = S.upgradeStateV1ToV2(once.state);
    assert.equal(twice.upgraded, false);
    assert.deepEqual(twice.state.migration, once.state.migration);
  });

  it("girdiyi mutasyona uğratmaz", () => {
    const journal = v1Journal();
    const before = JSON.stringify(journal);
    S.upgradeStateV1ToV2({ migration: journal, topics: [] });
    assert.equal(JSON.stringify(journal), before, "girdi journal değişti");
  });

  it("journal yoksa veya sürüm bilinmiyorsa dokunmaz", () => {
    assert.equal(S.upgradeStateV1ToV2({}).upgraded, false);
    const unknown = { migrationVersion: 4, groups: {} };
    const out = S.upgradeStateV1ToV2({ migration: unknown });
    assert.equal(out.upgraded, false);
    assert.equal(out.state.migration.migrationVersion, 4);
  });
});

describe("upgradeStateV2ToV3", () => {
  const v2Journal = () => {
    const groups: Record<string, unknown> = {};
    for (let i = 1; i <= 45; i++) groups[`Test|Ders|Konu ${i}|Alt ${i}`] = group(`Test|Ders|Konu ${i}|Alt ${i}`);
    for (const id of S.RETIRED_MERGED_GROUPS_V3) groups[id] = group(id);
    return { migrationVersion: 2, groups };
  };

  it("Dolaşım grubunu düşürür, sürümü 3 yapar", () => {
    const out = S.upgradeStateV2ToV3({ migration: v2Journal(), topics: [] });
    assert.equal(out.upgraded, true);
    assert.equal(out.state.migration.migrationVersion, 3);
    assert.equal(Object.keys(out.state.migration.groups).length, 45);
    for (const id of S.RETIRED_MERGED_GROUPS_V3) {
      assert.equal(id in out.state.migration.groups, false, `emekli grup kaldı: ${id}`);
    }
  });

  it("idempotenttir: v3 journal'a dokunmaz", () => {
    const once = S.upgradeStateV2ToV3({ migration: v2Journal(), topics: [] });
    const twice = S.upgradeStateV2ToV3(once.state);
    assert.equal(twice.upgraded, false);
    assert.deepEqual(twice.state.migration, once.state.migration);
  });

  it("journal yoksa dokunmaz; girdiyi mutasyona uğratmaz", () => {
    assert.equal(S.upgradeStateV2ToV3({}).upgraded, false);
    const journal = v2Journal();
    const before = JSON.stringify(journal);
    S.upgradeStateV2ToV3({ migration: journal, topics: [] });
    assert.equal(JSON.stringify(journal), before, "girdi journal değişti");
  });
});
