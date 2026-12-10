/**
 * Müfredat hiyerarşisi — birleştirme, ayrıştırma ve arşiv davranışı.
 *
 * v1 durumu (219 satır + 53 grup + 83 arşiv) sırasıyla v2, v3 ve v4'e
 * yükseltilir; satır kimliği göçleri uygulanır ve yeni müfredatla birleştirilir:
 * 235 satır, 39 grup, arşiv 63, `Bitti` onarımı ve arşivden dönen kayıtlar
 * doğrulanır.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let F: any;
let T: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  F = await server.ssrLoadModule("/src/lib/__fixtures__/v1-state.ts");
  T = await server.ssrLoadModule("/src/lib/topic-link.ts");
});

after(async () => {
  await server?.close();
});

/** v3 + v4'te eklenen / yeniden adlandırılan takip satırları. */
const NEW_IDS = [
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller",
  "TYT|Biyoloji|Hücre|Hücre Zarı",
  "TYT|Biyoloji|Hücre|Bilimsel Yöntem",
  "TYT|Fizik|Elektrik ve Manyetizma|Elektrik ve Manyetizma",
  "AYT|Fizik|Tork ve Denge|Tork, Denge ve Basit Makineler",
  "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dalga Mekaniği|Dalga Mekaniği",
  "AYT|Biyoloji|Dolaşım ve Bağışıklık|Dolaşım Sistemi",
  "AYT|Biyoloji|Dolaşım ve Bağışıklık|Bağışıklık Sistemi",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerin Yapısı",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitki Hormonları ve Hareket",
  "AYT|Biyoloji|Bitki Biyolojisi|Madde Taşınması",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerde Eşeyli Üreme",
  "AYT|Biyoloji|Canlılık ve Enerji|Canlılık ve Enerji",
  "AYT|Biyoloji|Canlılık ve Enerji|Fotosentez-Kemosentez",
  "AYT|Biyoloji|Canlılık ve Enerji|Fermantasyon",
  "AYT|Biyoloji|Canlılık ve Enerji|Hücresel Solunum",
  // v4 — TYT Geometri
  "TYT|Geometri|Özel Üçgenler|Dik Üçgen",
  "TYT|Geometri|Özel Üçgenler|İkizkenar ve Eşkenar Üçgen",
  "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
  "TYT|Geometri|Özel Dörtgenler|Dikdörtgen, Kare, Deltoid",
  "TYT|Geometri|Çember ve Daire|Çemberde Açılar",
  "TYT|Geometri|Çember ve Daire|Çemberde Uzunluk",
  "TYT|Geometri|Çember ve Daire|Dairede Alan",
  "TYT|Geometri|Analitik Geometri|Noktanın Analitiği",
  "TYT|Geometri|Analitik Geometri|Doğrunun Analitiği",
  // v4 — TYT Kimya
  "TYT|Kimya|Atom ve Periyodik Sistem|Atomun Yapısı ve Modelleri",
  "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik Sistem",
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü Etkileşimler",
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Zayıf Etkileşimler",
  "TYT|Kimya|Karışımlar|Çözeltiler",
  "TYT|Kimya|Karışımlar|Karışımların Ayrıştırılması",
  // v4 — AYT Kimya
  "AYT|Kimya|Sıvı Çözeltiler|Çözelti ve Derişim",
  "AYT|Kimya|Sıvı Çözeltiler|Çözünürlük",
  "AYT|Kimya|Kimyasal Denge|Kimyasal Denge",
  "AYT|Kimya|Kimyasal Denge|Asit-Baz Dengesi",
  "AYT|Kimya|Kimyasal Denge|Çözünürlük Dengesi",
];

const GONE_IDS = [
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular ve organlar",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Genel tekrar",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Karbonhidratlar",
  "TYT|Biyoloji|Hücre|Organeller",
  "TYT|Fizik|Elektrik ve Manyetizma|Manyetik alan ve elektromıknatıs",
  "AYT|Fizik|Dönme Hareketi|Açısal ivme",
  // v4 — bölünen / yeniden adlandırılan satırlar
  "TYT|Geometri|Özel Üçgenler|Dik üçgen",
  "TYT|Geometri|Özel Dörtgenler|Paralelkenar",
  "TYT|Geometri|Çember ve Daire|Çemberde açı",
  "TYT|Geometri|Analitik Geometri|Noktanın analitiği",
  "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller",
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)",
  "TYT|Kimya|Karışımlar|Homojen-heterojen karışımlar, çözeltiler, derişim",
  "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri",
  "AYT|Kimya|Kimyasal Denge|Denge sabiti, Le Chatelier",
  "AYT|Kimya|Asit-Baz Dengesi|Kuvvetli-zayıf asit/baz, pH, tampon (hidroliz hesabı yok)",
  "AYT|Kimya|Çözünürlük Dengesi|Kçç, ortak iyon",
];

/** Fixture'ı v4'e kadar yükseltip satır göçlerini uygular. */
const legacy = (state: any) => {
  const up = S.upgradeStateV1ToV2(state);
  const up3 = S.upgradeStateV2ToV3(up.state);
  const up4 = S.upgradeStateV3ToV4(up3.state);
  return S.remapRowsV4(
    S.remapRowsV3({
      topics: up4.state.topics,
      archivedTopics: state.archivedTopics,
      daily: state.daily ?? [],
      wrongs: [],
      frozenPlan: {},
    }),
  );
};

const row = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  exam: id.split("|")[0],
  subject: id.split("|")[1],
  topic: id.split("|")[2],
  subtopic: id.split("|")[3],
  status: "Başlamadım",
  total: null,
  correct: null,
  wrong: null,
  lastStudy: "",
  reviewDate: "",
  source: "",
  note: "",
  ...patch,
});

describe("müfredat — 235 satır", () => {
  it("satır, sınav ve ana konu sayıları", () => {
    const rows = S.seedTopics();
    assert.equal(rows.length, 235);
    assert.equal(rows.filter((r: any) => r.exam === "TYT").length, 153);
    assert.equal(rows.filter((r: any) => r.exam === "AYT").length, 82);
    const topics = new Set(rows.map((r: any) => `${r.exam}|${r.subject}|${r.topic}`));
    assert.equal(topics.size, 188, "ana konu sayısı 188 olmalı");
  });

  it("kimlikler tekil", () => {
    const ids = S.seedTopics().map((r: any) => r.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("yeni satırlar var, eski kimlikler yok", () => {
    const ids = new Set(S.seedTopics().map((r: any) => r.id));
    for (const id of NEW_IDS) assert.ok(ids.has(id), `eksik: ${id}`);
    for (const id of GONE_IDS) assert.equal(ids.has(id), false, `kaldırılmalıydı: ${id}`);
    // Liste kazara kısaltılmasın; yeni satır eklendikçe bu sayı birlikte güncellenir.
    assert.equal(NEW_IDS.length, 39, "NEW_IDS listesi eksik ya da bozuk");
  });

  it("39 satırda mergedFrom var, emekli gruplarda kalmadı", () => {
    const rows = S.seedTopics();
    assert.equal(rows.filter((r: any) => r.mergedFrom?.length).length, 39);
    const retired = [
      ...S.RETIRED_MERGED_GROUPS,
      ...S.RETIRED_MERGED_GROUPS_V3,
      ...S.RETIRED_MERGED_GROUPS_V4,
    ];
    for (const id of retired) {
      const found = rows.find((r: any) => r.id === id);
      if (found) assert.equal(found.mergedFrom, undefined, `mergedFrom kaldı: ${id}`);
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
  it("235 satır, 39 grup, arşiv 63, Bitti onarımı", () => {
    const state = F.v1State();
    assert.equal(state.topics.length, 219, "fixture 219 satır olmalı");
    assert.equal(state.archivedTopics.length, 83, "fixture arşivi 83 olmalı");
    assert.equal(Object.keys(state.migration.groups).length, 53, "fixture 53 grup olmalı");

    const up = S.upgradeStateV1ToV2(state);
    assert.equal(Object.keys(up.state.migration.groups).length, 47);
    const up3 = S.upgradeStateV2ToV3(up.state);
    assert.equal(Object.keys(up3.state.migration.groups).length, 46);
    const up4 = S.upgradeStateV3ToV4(up3.state);
    assert.equal(Object.keys(up4.state.migration.groups).length, 39);

    const remapped = legacy(state);
    const merged = S.mergeTopicsWithArchive(remapped.topics, remapped.archivedTopics);

    assert.equal(merged.topics.length, 235);
    assert.equal(merged.archivedTopics.length, 63, "arşiv 63 olmalı");

    const inorg = merged.topics.find(
      (t: any) => t.id === "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler",
    );
    assert.equal(inorg.status, "Bitti", "onarım uygulanmadı");
    assert.equal(inorg.lastStudy, "2026-12-04");
    assert.equal(inorg.reviewDate, "2026-12-05");
  });

  it("arşivde kalan kayıtlar korunur, boş dağılan kayıt arşive alınmaz", () => {
    const state = F.v1State();
    const remapped = legacy(state);
    const merged = S.mergeTopicsWithArchive(remapped.topics, remapped.archivedTopics);
    assert.equal(merged.archivedTopics.length, 63, "arşivde kalan kayıtlar korunmadı");
    for (const id of GONE_IDS) {
      assert.equal(
        merged.archivedTopics.some((t: any) => t.id === id),
        false,
        `boş dağılan kayıt arşive alınmış: ${id}`,
      );
    }
  });

  it("arşivden dönen kayıtlar aktif listeye geçer, arşivde kopya kalmaz", () => {
    const state = F.v1State();
    const remapped = legacy(state);
    const live = new Set(S.seedTopics().map((r: any) => r.id));
    const returned = remapped.archivedTopics.filter((t: any) => live.has(t.id));
    assert.ok(returned.length > 0, "fixture'da arşivden dönen kayıt yok — kontrol boşa düşer");

    // Dönen kayıtlardan birine veri ver: birleştirme veriyi taşımalı.
    const probe = {
      ...returned[0],
      status: "Bitti",
      total: 12,
      correct: 9,
      wrong: 3,
      note: "arşivden döndü",
    };
    const archived = remapped.archivedTopics.map((t: any) => (t.id === probe.id ? probe : t));
    const merged = S.mergeTopicsWithArchive(remapped.topics, archived);

    for (const r of returned) {
      assert.ok(merged.topics.some((t: any) => t.id === r.id), `dönmedi: ${r.id}`);
      assert.equal(
        merged.archivedTopics.some((t: any) => t.id === r.id),
        false,
        `arşivde kaldı: ${r.id}`,
      );
    }

    const landed = merged.topics.find((t: any) => t.id === probe.id);
    assert.ok(landed, `veri taşıyan kayıt dönmedi: ${probe.id}`);
    assert.equal(landed.status, "Bitti");
    assert.equal(landed.total, 12);
    assert.equal(landed.correct, 9);
    assert.equal(landed.wrong, 3);
    assert.equal(landed.note, "arşivden döndü");
  });

  it("ikinci birleştirme aynı sonucu verir (idempotent)", () => {
    const state = F.v1State();
    const remapped = legacy(state);
    const once = S.mergeTopicsWithArchive(remapped.topics, remapped.archivedTopics);
    const twice = S.mergeTopicsWithArchive(once.topics, once.archivedTopics);
    assert.equal(twice.topics.length, once.topics.length);
    assert.equal(twice.archivedTopics.length, once.archivedTopics.length);
  });
});

describe("v3 satır göçü — veri koruma", () => {
  it("adı değişen satırın durum, soru ve tarihleri taşınır", () => {
    const out = S.remapRowsV3({
      topics: [
        row("TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)", {
          status: "Bitti",
          total: 40,
          correct: 32,
          wrong: 8,
          lastStudy: "2026-12-04",
          reviewDate: "2026-12-05",
          reviewSource: "auto",
          note: "su mineraller",
        }),
      ],
    });
    assert.equal(out.topics.length, 1);
    const t = out.topics[0];
    assert.equal(t.id, "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler");
    assert.equal(t.status, "Bitti");
    assert.equal(t.total, 40);
    assert.equal(t.correct, 32);
    assert.equal(t.wrong, 8);
    assert.equal(t.lastStudy, "2026-12-04");
    assert.equal(t.reviewDate, "2026-12-05");
    assert.equal(t.note, "su mineraller");
  });

  it("çoktan-bire: durum en ileri, sorular toplanır, notlar birleşir", () => {
    const out = S.remapRowsV3({
      topics: [
        row("TYT|Biyoloji|Hücre|Organeller", { status: "Çalışıyorum", total: 10, correct: 6, wrong: 4, note: "a" }),
        row("TYT|Biyoloji|Hücre|Çekirdek ve hücre iskeleti", {
          status: "Bitti",
          total: 5,
          correct: 4,
          wrong: 1,
          lastStudy: "2026-12-06",
          note: "b",
        }),
      ],
    });
    assert.equal(out.topics.length, 1);
    const t = out.topics[0];
    assert.equal(t.id, "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller");
    assert.equal(t.status, "Bitti");
    assert.equal(t.total, 15);
    assert.equal(t.correct, 10);
    assert.equal(t.wrong, 5);
    assert.equal(t.lastStudy, "2026-12-06");
    assert.equal(t.note, "a | b");
  });

  it("manuel tekrar tarihi korunur; otomatik tarih ezmez", () => {
    const out = S.remapRowsV3({
      topics: [
        row("AYT|Fizik|Dönme Hareketi|Açısal momentum", { reviewDate: "2026-12-20", reviewSource: "auto" }),
        row("AYT|Fizik|Dönme Hareketi|Açısal ivme", { reviewDate: "2027-01-05", reviewSource: "manual" }),
      ],
    });
    const t = out.topics[0];
    assert.equal(t.reviewDate, "2027-01-05");
    assert.equal(t.reviewSource, "manual");
  });

  it("daily.topicId yeni kimliğe taşınır", () => {
    const out = S.remapRowsV3({
      daily: [
        {
          id: "d1",
          date: "2026-12-04",
          subject: "Biyoloji",
          topic: "Hücre",
          kind: "Konu anlatımı",
          minutes: 55,
          questions: null,
          correct: null,
          wrong: null,
          note: "",
          topicId: "TYT|Biyoloji|Hücre|Organeller",
          origin: "session",
          applied: { total: 0, correct: 0, wrong: 0 },
        },
      ],
    });
    assert.equal(out.daily[0].topicId, "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller");
  });

  it("idempotent: ikinci çağrı veriyi değiştirmez", () => {
    const once = S.remapRowsV3({
      topics: [row("TYT|Biyoloji|Hücre|Organeller", { status: "Bitti", total: 3, correct: 2, wrong: 1 })],
    });
    const twice = S.remapRowsV3({ topics: once.topics });
    assert.deepEqual(twice.topics, once.topics);
  });
});

describe("v4 satır göçü — bölünme ve ana konu birleşmesi", () => {
  it("bölünen satırın verisi birincil hedefte kalır", () => {
    const out = S.remapRowsV4({
      topics: [
        row("TYT|Geometri|Çember ve Daire|Çemberde açı", {
          status: "Bitti",
          total: 30,
          correct: 24,
          wrong: 6,
          lastStudy: "2026-12-02",
          reviewDate: "2026-12-09",
          note: "açı kuralları",
        }),
      ],
    });
    const t = out.topics.find((r: any) => r.id === "TYT|Geometri|Çember ve Daire|Çemberde Açılar");
    assert.equal(t.status, "Bitti");
    assert.equal(t.total, 30);
    assert.equal(t.correct, 24);
    assert.equal(t.wrong, 6);
    assert.equal(t.lastStudy, "2026-12-02");
    assert.equal(t.reviewDate, "2026-12-09");
    assert.equal(t.note, "açı kuralları");
    assert.equal(t.subtopic, "Çemberde Açılar");
  });

  it("durum kardeş satırlara kopyalanır, soru sayıları kopyalanmaz", () => {
    const out = S.remapRowsV4({
      topics: [
        ...S.seedTopics(),
        row("TYT|Geometri|Çember ve Daire|Çemberde açı", {
          status: "Bitti",
          total: 30,
          correct: 24,
          wrong: 6,
          lastStudy: "2026-12-02",
          reviewDate: "2026-12-09",
          note: "açı kuralları",
        }),
      ],
    });
    for (const sub of ["Çemberde Uzunluk", "Dairede Alan"]) {
      const t = out.topics.find((r: any) => r.id === `TYT|Geometri|Çember ve Daire|${sub}`);
      assert.equal(t.status, "Bitti", `${sub} durumu kopyalanmadı`);
      assert.equal(t.lastStudy, "2026-12-02");
      assert.equal(t.reviewDate, "2026-12-09");
      assert.equal(t.total, null, "soru sayısı kopyalanmamalı (çift sayım)");
      assert.equal(t.correct, null);
      assert.equal(t.wrong, null);
      assert.equal(t.note, "", "not metni çoğaltılmamalı");
    }
  });

  it("kardeş satırda kendi verisi varsa kopyalama yapılmaz", () => {
    const out = S.remapRowsV4({
      topics: [
        row("TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller", {
          status: "Bitti",
          total: 10,
          correct: 8,
          wrong: 2,
        }),
        row("TYT|Kimya|Atom ve Periyodik Sistem|Periyodik sistem ve periyodik özellikler", {
          status: "Çalışıyorum",
          total: 4,
          correct: 3,
          wrong: 1,
        }),
      ],
    });
    const b = out.topics.find((r: any) => r.id === "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik Sistem");
    assert.equal(b.status, "Çalışıyorum", "kendi durumu korunmalı");
    assert.equal(b.total, 4, "kendi soruları korunmalı");
  });

  it("arşivden dönen kayıt aktif satırla birleşir (veri kaybı yok)", () => {
    const out = S.remapRowsV4({
      topics: [
        ...S.seedTopics(),
        row("TYT|Geometri|Özel Dörtgenler|Paralelkenar", {
          status: "Bitti",
          total: 20,
          correct: 15,
          wrong: 5,
          note: "paralelkenar",
        }),
      ],
      archivedTopics: [
        row("TYT|Geometri|Özel Dörtgenler|Yamuk", { status: "Çalışıyorum", total: 6, correct: 4, wrong: 2 }),
        row("TYT|Geometri|Özel Dörtgenler|Eşkenar dörtgen ve deltoid", { total: 4, correct: 3, wrong: 1 }),
      ],
    });
    const t = out.topics.find(
      (r: any) => r.id === "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
    );
    assert.equal(t.status, "Bitti", "en ileri durum kazanmalı");
    assert.equal(t.total, 30, "arşivdeki sorular korunmalı (20 + 6 + 4)");
    assert.equal(t.correct, 22);
    assert.equal(t.wrong, 8);
    assert.equal(out.archivedTopics.length, 0, "dönen kayıtlar arşivde kalmamalı");
    assert.equal(out.topics.length, S.seedTopics().length, "satır sayısı artmamalı");
  });

  it("AYT Kimya denge ana konusu tek anahtara taşınır", () => {
    const out = S.remapRowsV4({
      topics: [
        row("AYT|Kimya|Asit-Baz Dengesi|Kuvvetli-zayıf asit/baz, pH, tampon (hidroliz hesabı yok)", {
          status: "Bitti",
          total: 12,
          correct: 9,
          wrong: 3,
        }),
      ],
      daily: [
        {
          id: "d1",
          date: "2026-12-05",
          subject: "Kimya",
          topic: "Asit-Baz Dengesi",
          kind: "Konu anlatımı",
          minutes: 55,
          questions: null,
          correct: null,
          wrong: null,
          note: "",
          topicId: "AYT|Kimya|Asit-Baz Dengesi|Kuvvetli-zayıf asit/baz, pH, tampon (hidroliz hesabı yok)",
          origin: "session",
          applied: { total: 12, correct: 9, wrong: 3 },
          topicRefs: ["AYT|Kimya|Asit-Baz Dengesi"],
        },
      ],
      wrongs: [
        {
          id: "w1",
          date: "2026-12-05",
          exam: "AYT",
          subject: "Kimya",
          topic: "Çözünürlük Dengesi",
          subtopic: "",
          source: "",
          questionNo: "",
          reason: "",
          note: "",
          reviewDate: "",
          result: "",
        },
      ],
      frozenPlan: {
        "2026-12-06": {
          slots: [
            {
              id: "s1",
              start: "09:00",
              end: "09:55",
              exam: "AYT",
              subject: "Kimya",
              topic: "Asit-Baz Dengesi",
              kind: "Konu anlatımı",
              targetQ: 0,
              minutes: 55,
              priority: "orta",
              reason: "",
            },
          ],
        },
      },
    });
    const t = out.topics[0];
    assert.equal(t.id, "AYT|Kimya|Kimyasal Denge|Asit-Baz Dengesi");
    assert.equal(t.status, "Bitti");
    assert.equal(t.total, 12);
    assert.equal(out.daily[0].topic, "Kimyasal Denge");
    assert.equal(out.daily[0].topicId, "AYT|Kimya|Kimyasal Denge|Asit-Baz Dengesi");
    assert.deepEqual(out.daily[0].topicRefs, ["AYT|Kimya|Kimyasal Denge"]);
    assert.deepEqual(out.daily[0].applied, { total: 12, correct: 9, wrong: 3 }, "muhaseba bağı korunmalı");
    assert.equal(out.wrongs[0].topic, "Kimyasal Denge");
    assert.equal(out.frozenPlan["2026-12-06"].slots[0].topic, "Kimyasal Denge");
  });


  it("göç sonrası konu anlatımı kimliği hâlâ çözülebilir (karantina yok)", () => {
    const out = S.remapRowsV4({
      topics: S.seedTopics(),
      daily: [
        // Bağlı kayıt: topicId + topicRefs + konu adı üçü de eski ana konuda.
        {
          id: "d1", date: "2026-12-05", subject: "Kimya", topic: "Asit-Baz Dengesi",
          kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
          topicId: "AYT|Kimya|Asit-Baz Dengesi|Çözünürlük çarpımı, ortak iyon",
          origin: "session", applied: { total: 12, correct: 9, wrong: 3 },
          topicRefs: ["AYT|Kimya|Asit-Baz Dengesi"],
        },
        // Bağlı kayıt: yalnız alt konu kimliği değişiyor, ana konu aynı.
        {
          id: "d2", date: "2026-12-02", subject: "Geometri", topic: "Özel Üçgenler",
          kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
          topicId: "TYT|Geometri|Özel Üçgenler|Dik üçgen", origin: "session",
          applied: { total: 20, correct: 16, wrong: 4 },
        },
        // Eski/bağsız kayıt: yalnız konu adı var.
        {
          id: "d3", date: "2026-12-03", subject: "Kimya", topic: "Asit-Baz Dengesi",
          kind: "Soru çözümü", minutes: 40, questions: 20, correct: 15, wrong: 5, note: "",
        },
      ],
    });
    const all = out.topics;
    const resolved = out.daily.map((d: any) => T.resolveTopicKeys(d, all));
    assert.deepEqual(resolved[0].keys, ["AYT|Kimya|Kimyasal Denge"]);
    assert.equal(resolved[0].reason, undefined, `bağlı kayıt çelişkili: ${resolved[0].reason}`);
    assert.deepEqual(resolved[1].keys, ["TYT|Geometri|Özel Üçgenler"]);
    assert.equal(resolved[1].reason, undefined, `alt konu göçü bağı bozdu: ${resolved[1].reason}`);
    assert.deepEqual(resolved[2].keys, ["AYT|Kimya|Kimyasal Denge"]);
    for (const r of resolved) assert.notEqual(r.reason, "mismatch");
  });

  it("idempotent: ikinci çağrı veriyi değiştirmez", () => {
    const once = S.remapRowsV4({
      topics: [
        row("TYT|Geometri|Özel Dörtgenler|Paralelkenar", { status: "Bitti", total: 9, correct: 7, wrong: 2 }),
      ],
      archivedTopics: [
        row("TYT|Geometri|Özel Dörtgenler|Yamuk", { status: "Bitti", total: 3, correct: 3, wrong: 0 }),
      ],
    });
    const twice = S.remapRowsV4({
      topics: once.topics,
      archivedTopics: once.archivedTopics,
      daily: once.daily,
      wrongs: once.wrongs,
      frozenPlan: once.frozenPlan,
    });
    assert.deepEqual(twice.topics, once.topics);
    assert.deepEqual(twice.archivedTopics, once.archivedTopics);
  });
});
