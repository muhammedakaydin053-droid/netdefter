/**
 * Model B bölünmesi — müfredat, birleştirme ve arşiv davranışı.
 *
 * v1 durumu (219 satır + 53 grup + 83 arşiv) yeni müfredatla birleştirilir:
 * 243 satır, 47 grup, arşiv 74, `Bitti` onarımı ve 9 arşiv dönüşü doğrulanır.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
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

const NEW_IDS = [
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Karbonhidratlar",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Lipitler (yağlar)",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Proteinler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Enzimler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Nükleik asitler (DNA, RNA)",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Vitaminler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Hormonlar",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|ATP ve metabolizma",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Genel tekrar",
  "TYT|Biyoloji|Hücre|Hücre zarından madde geçişi",
  "TYT|Biyoloji|Hücre|Organeller",
  "TYT|Biyoloji|Hücre|Çekirdek ve hücre iskeleti",
  "TYT|Biyoloji|Hücre Bölünmeleri|Mayoz ve eşeyli üreme",
  "TYT|Matematik|Permütasyon – Kombinasyon|Faktöriyel",
  "TYT|Matematik|Permütasyon – Kombinasyon|Sayma yöntemleri",
  "TYT|Matematik|Permütasyon – Kombinasyon|Kombinasyon",
  "TYT|Matematik|Permütasyon – Kombinasyon|Binom açılımı",
  "AYT|Kimya|Organik Bileşikler|Aldehitler ve ketonlar",
  "AYT|Kimya|Organik Bileşikler|Karboksilli asitler",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitki organları",
  "AYT|Biyoloji|Bitki Biyolojisi|Madde taşınması",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerde eşeyli üreme",
  "AYT|Biyoloji|Canlılık ve Enerji|Hücresel solunum",
  "AYT|Biyoloji|Canlılık ve Enerji|Fotosentez",
];

const GONE_ID = "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular ve organlar";

describe("müfredat — 243 satır", () => {
  it("satır, sınav ve ana konu sayıları", () => {
    const rows = S.seedTopics();
    assert.equal(rows.length, 243);
    assert.equal(rows.filter((r: any) => r.exam === "TYT").length, 155);
    assert.equal(rows.filter((r: any) => r.exam === "AYT").length, 88);
    const topics = new Set(rows.map((r: any) => `${r.exam}|${r.subject}|${r.topic}`));
    assert.equal(topics.size, 190, "ana konu sayısı 190 olmalı");
  });

  it("kimlikler tekil", () => {
    const ids = S.seedTopics().map((r: any) => r.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("25 yeni alt konu var, dağılan kimlik yok", () => {
    const ids = new Set(S.seedTopics().map((r: any) => r.id));
    for (const id of NEW_IDS) assert.ok(ids.has(id), `eksik: ${id}`);
    assert.equal(ids.has(GONE_ID), false, "dağılan kimlik hâlâ müfredatta");
    assert.equal(NEW_IDS.length, 25);
  });

  it("6 satırda mergedFrom kalmadı, diğer 47 satırda korundu", () => {
    const rows = S.seedTopics();
    assert.equal(rows.filter((r: any) => r.mergedFrom?.length).length, 47);
    for (const id of S.RETIRED_MERGED_GROUPS) {
      const row = rows.find((r: any) => r.id === id);
      if (row) assert.equal(row.mergedFrom, undefined, `mergedFrom kaldı: ${id}`);
    }
  });

  it("Problemler 10 alt konu, tek ana konu", () => {
    const rows = S.seedTopics().filter(
      (r: any) => r.exam === "TYT" && r.subject === "Matematik" && r.topic === "Problemler",
    );
    assert.equal(rows.length, 10);
  });
});

describe("birleştirme — v1 verisi yeni müfredatla", () => {
  it("243 satır, 47 grup, arşiv 74, Bitti onarımı", () => {
    const state = F.v1State();
    assert.equal(state.topics.length, 219, "fixture 219 satır olmalı");
    assert.equal(state.archivedTopics.length, 83, "fixture arşivi 83 olmalı");
    assert.equal(Object.keys(state.migration.groups).length, 53, "fixture 53 grup olmalı");

    const up = S.upgradeStateV1ToV2(state);
    assert.equal(Object.keys(up.state.migration.groups).length, 47);
    const merged = S.mergeTopicsWithArchive(up.state.topics, state.archivedTopics);

    assert.equal(merged.topics.length, 243);
    assert.equal(merged.archivedTopics.length, 74, "arşiv 74 olmalı");

    const inorg = merged.topics.find((t: any) => t.id === S.V2_STATUS_REPAIR.id);
    assert.equal(inorg.status, "Bitti", "onarım uygulanmadı");
    assert.equal(inorg.lastStudy, "2026-12-04");
    assert.equal(inorg.reviewDate, "2026-12-05");
  });

  it("arşivden 9 kayıt geri döner, verileri korunur", () => {
    const state = F.v1State();
    const up = S.upgradeStateV1ToV2(state);
    const merged = S.mergeTopicsWithArchive(up.state.topics, state.archivedTopics);
    const live = new Set(S.seedTopics().map((r: any) => r.id));
    const returned = state.archivedTopics.filter((t: any) => live.has(t.id));
    assert.equal(returned.length, 9, "9 dönen kayıt beklenirdi");
    for (const r of returned) {
      assert.ok(merged.topics.some((t: any) => t.id === r.id), `dönmedi: ${r.id}`);
      assert.equal(merged.archivedTopics.some((t: any) => t.id === r.id), false, `arşivde kaldı: ${r.id}`);
    }
  });

  it("arşivde kalan 74 kayıt korunur, boş dağılan kayıt arşive alınmaz", () => {
    const state = F.v1State();
    const up = S.upgradeStateV1ToV2(state);
    const merged = S.mergeTopicsWithArchive(up.state.topics, state.archivedTopics);
    assert.equal(merged.archivedTopics.length, 74, "arşivde kalan kayıtlar korunmadı");
    assert.equal(
      merged.archivedTopics.some((t: any) => t.id === GONE_ID),
      false,
      "boş dağılan kayıt arşive alınmış",
    );
  });

  it("ikinci birleştirme aynı sonucu verir (idempotent)", () => {
    const state = F.v1State();
    const up = S.upgradeStateV1ToV2(state);
    const once = S.mergeTopicsWithArchive(up.state.topics, state.archivedTopics);
    const twice = S.mergeTopicsWithArchive(once.topics, once.archivedTopics);
    assert.equal(twice.topics.length, once.topics.length);
    assert.equal(twice.archivedTopics.length, once.archivedTopics.length);
  });
});
