import { create } from "zustand";
import { persist } from "zustand/middleware";
import curriculum from "@/data/curriculum.json";
import { uid, todayISO } from "@/lib/utils";
import { clampTopicPatch, n, sanitizeCounts } from "@/lib/calc";
import type { TopicRow, WrongRow, TytExam, AytExam, DailyRow, Status, MigrationState, MigrationGroupRecord } from "@/lib/types";
import { STATUSES } from "@/lib/types";
import {
  addCounts,
  classifyDaily,
  deltaOf,
  freeBase,
  isBoundSession,
  mergeCount,
  normalizeCounts3,
  sessionApplied,
  sessionInputInvalid,
  topicLocked,
  type SessionInput,
  type SessionPatch,
} from "@/lib/sessions";
import {
  DEFAULT_SETTINGS,
  EXAM_TARGETS,
  type CarryItem,
  type ScheduleSettings,
} from "@/lib/smart/types";
import { suggestedReviewDate, toMin } from "@/lib/smart/engine";
import { reviewDateFromSessions } from "@/lib/smart/srs";
import { resolveTopicKeys } from "@/lib/topic-link";
import {
  ensureFrozen,
  frozenWindowStart,
  refreezeIntraday,
  type FrozenPlan,
  type PlanInputs,
} from "@/lib/smart/frozen";
import {
  archivePastDays,
  mergePlanHistory,
  sanitizePlanHistory,
  type PlanHistory,
} from "@/lib/smart/plan-history";
import type { BackupData } from "@/lib/backup";

/** Kümülatif başarı oranı; veri yoksa `null`. */
const successOf = (t: { total: number | null; correct: number | null }) =>
  t.total && t.total > 0 ? (t.correct ?? 0) / t.total : null;

type TopicJson = { exam: "TYT" | "AYT"; subject: string; topic: string; subtopic: string; mergedFrom?: string[] };

function topicId(t: TopicJson) {
  return `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`;
}

export function seedTopics(): TopicRow[] {
  return (curriculum as TopicJson[]).map((t) => ({
    id: topicId(t),
    exam: t.exam,
    subject: t.subject,
    topic: t.topic,
    subtopic: t.subtopic,
    status: "Başlamadım" as Status,
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "",
    reviewDate: "",
    source: "",
    note: "",
    ...(t.mergedFrom ? { mergedFrom: [...t.mergedFrom] } : {}),
  }));
}

/**
 * Kayıtlı konu verisini aktif müfredatla birleştirir ve müfredatta artık
 * bulunmayan kayıtları ayrı arşiv listesine taşır.
 *
 * Eşleştirme yalnızca TAM kimlik (`id`) eşitliğiyle yapılır. Benzer ad, ders
 * veya alt konu tahminiyle birleştirme yapılmaz: yanlış konuya bağlanmak,
 * kaydı arşivde tutmaktan daha kötüdür.
 *
 * Aktif `topics` yalnızca `seedTopics()` kimliklerinden üretilir; bu yüzden
 * arşiv kayıtları planlama motoruna, günlük plana veya istatistiğe sızamaz.
 * Arşiv, girdi sırasıyla tekilleştirilir (aynı id iki kez birleşse de kopya
 * oluşmaz) ve her zaman müfredat dışı kayıtlarla sınırlıdır.
 */
export function mergeTopicsWithArchive(
  existing: TopicRow[],
  archived: TopicRow[] = [],
): { topics: TopicRow[]; archivedTopics: TopicRow[] } {
  const liveIds = new Set(seedTopics().map((t) => t.id));
  const existingMap = new Map(existing.map((t) => [t.id, t]));
  const archivedMap = new Map(archived.map((t) => [t.id, t]));

  const topics = seedTopics().map((fresh) => {
    const old = existingMap.get(fresh.id) ?? archivedMap.get(fresh.id);
    return old
      ? {
          ...fresh,
          ...old,
          id: fresh.id,
          exam: fresh.exam,
          subject: fresh.subject,
          topic: fresh.topic,
          subtopic: fresh.subtopic,
        }
      : fresh;
  });

  // Girdiler sırayla birleştirilir; aynı id ikinci kez gelirse son kayıt kazanır.
  // Böylece kayıt tekrar tekrar birleştirilse de arşivde kopya birikmez.
  // Boş kayıt guard'ı YALNIZCA yeni arşive düşen satır içindir: mevcut arşiv
  // kayıtları (boş olsalar bile) korunur, aksi hâlde geçmiş silinirdi.
  const previouslyArchived = new Set(archived.map((t) => t.id));
  const archivedById = new Map<string, TopicRow>();
  for (const t of [...existing, ...archived]) {
    if (liveIds.has(t.id)) continue;
    if (!previouslyArchived.has(t.id) && isEmptyTopicRow(t)) continue;
    archivedById.set(t.id, t);
  }

  return { topics, archivedTopics: [...archivedById.values()] };
}

/** Geriye dönük uyumlu sarmalayıcı: yalnızca aktif konu listesini döndürür. */
export function mergeTopics(existing: TopicRow[]): TopicRow[] {
  return mergeTopicsWithArchive(existing).topics;
}

/**
 * Birleştirme journal'ının şema sürümü.
 * v2: Model B bölünmesi — 6 birleştirme grubu emekli edildi.
 * v3: Dolaşım/Bağışıklık ayrımı — 1 grup daha emekli edildi.
 * v4: Geometri/Kimya alt konu bölünmeleri — 7 grup daha emekli edildi.
 */
export const MIGRATION_VERSION = 4;

/** v2'de emekli edilen birleştirme grupları (Model B bölünmesiyle dağıtıldı). */
export const RETIRED_MERGED_GROUPS: readonly string[] = [
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)",
  "TYT|Biyoloji|Hücre|Hücre teorisi, prokaryot ve ökaryot",
  "TYT|Biyoloji|Hücre Bölünmeleri|Mitoz ve eşeysiz üreme",
  "AYT|Kimya|Organik Bileşikler|Alkoller ve eterler",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular ve organlar",
  "AYT|Biyoloji|Canlılık ve Enerji|ATP, metabolizma",
];

/** v3'te emekli edilen grup: Dolaşım ve Bağışıklık iki takip konusuna ayrıldı. */
export const RETIRED_MERGED_GROUPS_V3: readonly string[] = [
  "AYT|Biyoloji|Dolaşım ve Bağışıklık|Kalp, damar, kan",
];

/**
 * v4'te emekli edilen gruplar: bu satırlar artık tek satırlık birleşim değil,
 * adları verilmiş ayrı takip satırlarıdır (bkz. `ROW_REMAP_V4`). Journal'daki
 * kayıtları düşürülür; kaynak satırların verisi yeni satırlara taşınır.
 */
export const RETIRED_MERGED_GROUPS_V4: readonly string[] = [
  "TYT|Geometri|Özel Üçgenler|Dik üçgen",
  "TYT|Geometri|Özel Dörtgenler|Paralelkenar",
  "TYT|Geometri|Çember ve Daire|Çemberde açı",
  "TYT|Geometri|Analitik Geometri|Noktanın analitiği",
  "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller",
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)",
  "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri",
];

/**
 * v2 onarımı: birleştirme betiği bu satırın durumunu "Bitti"den
 * "Çalışıyorum"a düşürmüştü. Yalnızca v1→v2 geçişinde, yalnızca bu kimlikte
 * ve yalnızca durum hâlâ "Çalışıyorum" ise uygulanır (idempotent).
 */
export const V2_STATUS_REPAIR = {
  id: "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)",
  from: "Çalışıyorum" as Status,
  to: "Bitti" as Status,
};

/**
 * Journal v1 → v2 yükseltmesi.
 *
 * - 6 emekli grup düşürülür (müfredatta artık karşılıkları yok).
 * - `V2_STATUS_REPAIR` uygulanır.
 * - `migrationVersion` 2 yapılır.
 *
 * Idempotenttir: v2 journal'a dokunmaz. Girdi mutasyona uğratılmaz.
 */
export function upgradeStateV1ToV2<
  T extends { migration?: MigrationState; topics?: TopicRow[] },
>(state: T): { state: T; upgraded: boolean } {
  const journal = state.migration;
  if (!journal || journal.migrationVersion !== 1) return { state, upgraded: false };
  const groups: Record<string, MigrationGroupRecord> = {};
  for (const [key, rec] of Object.entries(journal.groups ?? {})) {
    if (RETIRED_MERGED_GROUPS.includes(key)) continue;
    groups[key] = rec;
  }
  const topics = (state.topics ?? []).map((t) =>
    t.id === V2_STATUS_REPAIR.id && t.status === V2_STATUS_REPAIR.from
      ? { ...t, status: V2_STATUS_REPAIR.to }
      : t,
  );
  return {
    state: { ...state, migration: { ...journal, migrationVersion: 2, groups }, topics },
    upgraded: true,
  };
}

/**
 * v2 → v3 journal yükseltmesi.
 *
 * v3'te Dolaşım ve Bağışıklık iki takip konusuna ayrıldığı için o grubun
 * birleştirme kaydı emekli edilir. Diğer gruplar aynen korunur. v3 journal'a ve
 * journal'sız veriye DOKUNMAZ (idempotent); girdi mutasyona uğratılmaz.
 */
export function upgradeStateV2ToV3<T extends { migration?: MigrationState; topics?: TopicRow[] }>(
  state: T,
): { state: T; upgraded: boolean } {
  const journal = state.migration;
  if (!journal || journal.migrationVersion !== 2) return { state, upgraded: false };
  const groups: Record<string, MigrationGroupRecord> = {};
  for (const [key, rec] of Object.entries(journal.groups ?? {})) {
    if (RETIRED_MERGED_GROUPS_V3.includes(key)) continue;
    groups[key] = rec;
  }
  return {
    state: { ...state, migration: { ...journal, migrationVersion: 3, groups } },
    upgraded: true,
  };
}

/**
 * v3 → v4 journal yükseltmesi.
 *
 * v4'te yedi birleştirme grubu, adları verilmiş ayrı takip satırlarına ayrıldığı
 * için kayıtları emekli edilir (bkz. `RETIRED_MERGED_GROUPS_V4`). Diğer gruplar
 * aynen korunur. v4 journal'a ve journal'sız veriye DOKUNMAZ (idempotent); girdi
 * mutasyona uğratılmaz.
 */
export function upgradeStateV3ToV4<T extends { migration?: MigrationState; topics?: TopicRow[] }>(
  state: T,
): { state: T; upgraded: boolean } {
  const journal = state.migration;
  if (!journal || journal.migrationVersion !== 3) return { state, upgraded: false };
  const groups: Record<string, MigrationGroupRecord> = {};
  for (const [key, rec] of Object.entries(journal.groups ?? {})) {
    if (RETIRED_MERGED_GROUPS_V4.includes(key)) continue;
    groups[key] = rec;
  }
  return {
    state: { ...state, migration: { ...journal, migrationVersion: 4, groups } },
    upgraded: true,
  };
}

/**
 * v3 satır kimliği göçü — eski alt konu kimliği → yeni kimlik.
 *
 * Kimlik `sınav|ders|konu|alt konu` olduğu için alt konu adı değişince kimlik de
 * değişir. Bu tablo, kullanıcı verisinin (durum, soru sayısı, tarih, not) yeni
 * satıra taşınmasını sağlar. `mergeTopicsWithArchive` yalnız kimliğe bakar;
 * tablo olmadan adı değişen satırların verisi arşive düşerdi.
 */
export const ROW_REMAP_V3: Readonly<Record<string, string>> = {
  // TYT Biyoloji — Canlıların Temel Bileşenleri (10 → 2)
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Karbonhidratlar":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Lipitler (yağlar)":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Proteinler":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Enzimler":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Nükleik asitler (DNA, RNA)":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Vitaminler":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Hormonlar":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|ATP ve metabolizma":
    "TYT|Biyoloji|Canlıların Temel Bileşenleri|Organik Bileşikler",
  // TYT Biyoloji — Hücre (4 → 3)
  "TYT|Biyoloji|Hücre|Hücre teorisi, prokaryot ve ökaryot": "TYT|Biyoloji|Hücre|Hücre Zarı",
  "TYT|Biyoloji|Hücre|Hücre zarından madde geçişi": "TYT|Biyoloji|Hücre|Hücre Zarı",
  "TYT|Biyoloji|Hücre|Organeller": "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller",
  "TYT|Biyoloji|Hücre|Çekirdek ve hücre iskeleti": "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller",
  // TYT Fizik — Elektrik ve Manyetizma (2 → 1)
  "TYT|Fizik|Elektrik ve Manyetizma|Akım, potansiyel fark, direnç, Ohm yasası":
    "TYT|Fizik|Elektrik ve Manyetizma|Elektrik ve Manyetizma",
  "TYT|Fizik|Elektrik ve Manyetizma|Manyetik alan ve elektromıknatıs":
    "TYT|Fizik|Elektrik ve Manyetizma|Elektrik ve Manyetizma",
  // AYT Fizik — Tork ve Denge (2 → 1)
  "AYT|Fizik|Tork ve Denge|Tork, ağırlık merkezi, denge şartları":
    "AYT|Fizik|Tork ve Denge|Tork, Denge ve Basit Makineler",
  "AYT|Fizik|Tork ve Denge|Basit makineler":
    "AYT|Fizik|Tork ve Denge|Tork, Denge ve Basit Makineler",
  // AYT Fizik — Dönme Hareketi (6 → 1)
  "AYT|Fizik|Dönme Hareketi|Dönerek öteleme hareketi": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dönme Hareketi|Eylemsizlik momenti": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dönme Hareketi|Dönme kinetik enerjisi": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dönme Hareketi|Açısal momentum": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dönme Hareketi|Açısal ivme": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  "AYT|Fizik|Dönme Hareketi|Açısal momentumun korunumu": "AYT|Fizik|Dönme Hareketi|Dönme Hareketi",
  // AYT Fizik — Dalga Mekaniği (2 → 1)
  "AYT|Fizik|Dalga Mekaniği|Girişim, kırınım, Doppler, standing wave":
    "AYT|Fizik|Dalga Mekaniği|Dalga Mekaniği",
  "AYT|Fizik|Dalga Mekaniği|Elektromanyetik dalgalar": "AYT|Fizik|Dalga Mekaniği|Dalga Mekaniği",
  // AYT Biyoloji — Dolaşım ve Bağışıklık (1 → 2)
  "AYT|Biyoloji|Dolaşım ve Bağışıklık|Kalp, damar, kan":
    "AYT|Biyoloji|Dolaşım ve Bağışıklık|Dolaşım Sistemi",
  // AYT Biyoloji — Bitki Biyolojisi (6 → 4)
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular": "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerin Yapısı",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitki organları": "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerin Yapısı",
  "AYT|Biyoloji|Bitki Biyolojisi|Madde taşınması": "AYT|Biyoloji|Bitki Biyolojisi|Madde Taşınması",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel hormonlar":
    "AYT|Biyoloji|Bitki Biyolojisi|Bitki Hormonları ve Hareket",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkide hareket":
    "AYT|Biyoloji|Bitki Biyolojisi|Bitki Hormonları ve Hareket",
  "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerde eşeyli üreme":
    "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerde Eşeyli Üreme",
  // AYT Biyoloji — Canlılık ve Enerji (3 → 4)
  "AYT|Biyoloji|Canlılık ve Enerji|ATP, metabolizma": "AYT|Biyoloji|Canlılık ve Enerji|Canlılık ve Enerji",
  "AYT|Biyoloji|Canlılık ve Enerji|Hücresel solunum":
    "AYT|Biyoloji|Canlılık ve Enerji|Hücresel Solunum",
  "AYT|Biyoloji|Canlılık ve Enerji|Fotosentez":
    "AYT|Biyoloji|Canlılık ve Enerji|Fotosentez-Kemosentez",
};

/** v3'te takip satırı olarak kaldırılan kimlikler (boşsa arşive de düşmez). */
export const DISSOLVED_ROWS_V3: readonly string[] = [
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|Genel tekrar",
];

// "Tekrar Gerekli" çalışılmış bir konudur; birleşmede en üstte tutulur ki
// tekrar sinyali kaybolmasın.
const STATUS_ORDER: Record<Status, number> = {
  Başlamadım: 0,
  Çalışıyorum: 1,
  Bitti: 2,
  "Tekrar Gerekli": 3,
};

const sumCount = (a: number | null, b: number | null): number | null =>
  a == null && b == null ? null : (a ?? 0) + (b ?? 0);

const earliest = (a: string, b: string): string => (!a ? b : !b ? a : a <= b ? a : b);
const latest = (a: string, b: string): string => (!a ? b : !b ? a : a >= b ? a : b);
const joinText = (a: string, b: string): string => (!a ? b : !b || a === b ? a : `${a} | ${b}`);

/**
 * İki satırı tek satıra indirger — ÇAKIŞMA POLİTİKASI:
 *  - durum: en ileri durum (Bitti > Çalışıyorum > Başlamadım)
 *  - soru/doğru/yanlış: null'lar yok sayılır, toplanır
 *  - son çalışma: en yeni tarih
 *  - tekrar tarihi: manuel tarih varsa manuel(lerin en erkeni) kazanır; yoksa en erken otomatik
 *  - kaynak/not: boş olmayanlar benzersiz biçimde birleştirilir (veri atılmaz)
 */
export function combineRemappedRows(a: TopicRow, b: TopicRow): TopicRow {
  const aManual = a.reviewSource === "manual" && !!a.reviewDate;
  const bManual = b.reviewSource === "manual" && !!b.reviewDate;
  const manualDates = [aManual ? a.reviewDate : "", bManual ? b.reviewDate : ""].filter(Boolean);
  const review = manualDates.length
    ? { reviewDate: manualDates.sort()[0], reviewSource: "manual" as const }
    : {
        reviewDate: earliest(a.reviewDate, b.reviewDate),
        ...((a.reviewSource ?? b.reviewSource)
          ? { reviewSource: (a.reviewSource ?? b.reviewSource) as "auto" | "manual" }
          : {}),
      };
  return {
    ...a,
    status: STATUS_ORDER[b.status] > STATUS_ORDER[a.status] ? b.status : a.status,
    total: sumCount(a.total, b.total),
    correct: sumCount(a.correct, b.correct),
    wrong: sumCount(a.wrong, b.wrong),
    lastStudy: latest(a.lastStudy, b.lastStudy),
    ...review,
    source: joinText(a.source, b.source),
    note: joinText(a.note, b.note),
  };
}

/**
 * v3 satır göçünü uygular: kimlikleri yeniden yazar, çoktan-bire eşleşen
 * satırları politikayla birleştirir ve `daily.topicId` bağlarını taşır.
 *
 * Idempotenttir: göç sonrası eski kimlik kalmaz, tekrar çağrı sonucu değiştirmez.
 * Girdi mutasyona uğratılmaz. Kaldırılan satır veri taşıyorsa korunur; `merge`
 * aşamasında arşive düşer (boşsa düşmez).
 */
export function remapRowsV3<
  T extends { topics?: TopicRow[]; archivedTopics?: TopicRow[]; daily?: DailyRow[] },
>(state: T): T {
  const dissolved = new Set(DISSOLVED_ROWS_V3);
  const remapList = (rows?: TopicRow[]): TopicRow[] | undefined => {
    if (!rows) return rows;
    const out: TopicRow[] = [];
    const index = new Map<string, number>();
    for (const row of rows) {
      const to = ROW_REMAP_V3[row.id];
      if (!to) {
        if (dissolved.has(row.id) && isEmptyTopicRow(row)) continue;
        // Hedef kimlik listede zaten varsa (ör. taze seed satırı) göç eden
        // kayıt ona birleşir; aynı kimlikten iki satır oluşmaz.
        if (!index.has(row.id)) index.set(row.id, out.length);
        out.push(row);
        continue;
      }
      const next = { ...row, id: to, subtopic: to.split("|")[3] };
      const at = index.get(to);
      if (at == null) {
        index.set(to, out.length);
        out.push(next);
      } else {
        out[at] = combineRemappedRows(out[at], next);
      }
    }
    return out;
  };
  const daily = state.daily?.map((d) => {
    const to = d.topicId ? ROW_REMAP_V3[d.topicId] : undefined;
    return to ? { ...d, topicId: to } : d;
  });
  return {
    ...state,
    topics: remapList(state.topics),
    archivedTopics: remapList(state.archivedTopics),
    daily,
  };
}

/**
 * v4 satır kimliği göçü — TYT Geometri/Kimya ve AYT Kimya bölünmeleri.
 *
 * Bölünen satırların eski verisi bu tabloyla yeni satırlara taşınır. Kaynak
 * kimlikler iki kümeden gelir: (a) v3 müfredatındaki kanonik satırlar,
 * (b) o satırların `mergedFrom` kaynakları — arşivde duran eski alt konular.
 * (b) sayesinde arşivdeki veri de kaybolmadan yeni satıra döner.
 */
export const ROW_REMAP_V4: Readonly<Record<string, string>> = {
  // TYT Geometri — Özel Üçgenler (1 → 2)
  "TYT|Geometri|Özel Üçgenler|Dik üçgen": "TYT|Geometri|Özel Üçgenler|Dik Üçgen",
  "TYT|Geometri|Özel Üçgenler|İkizkenar üçgen":
    "TYT|Geometri|Özel Üçgenler|İkizkenar ve Eşkenar Üçgen",
  "TYT|Geometri|Özel Üçgenler|Eşkenar üçgen":
    "TYT|Geometri|Özel Üçgenler|İkizkenar ve Eşkenar Üçgen",
  // TYT Geometri — Özel Dörtgenler (1 → 2)
  "TYT|Geometri|Özel Dörtgenler|Paralelkenar":
    "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
  "TYT|Geometri|Özel Dörtgenler|Yamuk":
    "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
  // "Eşkenar dörtgen ve deltoid" tek kayıttır, ikiye bölünemez: adında ilk
  // geçen konu (eşkenar dörtgen) esas alınır.
  "TYT|Geometri|Özel Dörtgenler|Eşkenar dörtgen ve deltoid":
    "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
  "TYT|Geometri|Özel Dörtgenler|Dikdörtgen ve kare":
    "TYT|Geometri|Özel Dörtgenler|Dikdörtgen, Kare, Deltoid",
  // TYT Geometri — Çember ve Daire (1 → 3)
  "TYT|Geometri|Çember ve Daire|Çemberde açı": "TYT|Geometri|Çember ve Daire|Çemberde Açılar",
  "TYT|Geometri|Çember ve Daire|Çemberde uzunluk": "TYT|Geometri|Çember ve Daire|Çemberde Uzunluk",
  "TYT|Geometri|Çember ve Daire|Dairede çevre ve alan": "TYT|Geometri|Çember ve Daire|Dairede Alan",
  // TYT Geometri — Analitik Geometri (1 → 2)
  "TYT|Geometri|Analitik Geometri|Noktanın analitiği":
    "TYT|Geometri|Analitik Geometri|Noktanın Analitiği",
  "TYT|Geometri|Analitik Geometri|Doğrunun analitiği":
    "TYT|Geometri|Analitik Geometri|Doğrunun Analitiği",
  // TYT Kimya — Atom ve Periyodik Sistem (1 → 2)
  "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller":
    "TYT|Kimya|Atom ve Periyodik Sistem|Atomun Yapısı ve Modelleri",
  "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik sistem ve periyodik özellikler":
    "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik Sistem",
  // TYT Kimya — Kimyasal Türler Arası Etkileşimler (1 → 2)
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)":
    "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü Etkileşimler",
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Zayıf etkileşimler (hidrojen bağı, van der Waals)":
    "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Zayıf Etkileşimler",
  // TYT Kimya — Karışımlar (1 → 2)
  "TYT|Kimya|Karışımlar|Homojen-heterojen karışımlar, çözeltiler, derişim":
    "TYT|Kimya|Karışımlar|Çözeltiler",
  // AYT Kimya — Sıvı Çözeltiler (1 → 2)
  "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri": "AYT|Kimya|Sıvı Çözeltiler|Çözelti ve Derişim",
  "AYT|Kimya|Sıvı Çözeltiler|Çözünürlük, koligatif özellikler":
    "AYT|Kimya|Sıvı Çözeltiler|Çözünürlük",
  // AYT Kimya — Denge (3 ayrı ana konu → tek ana konu, 3 alt konu)
  "AYT|Kimya|Kimyasal Denge|Denge sabiti, Le Chatelier":
    "AYT|Kimya|Kimyasal Denge|Kimyasal Denge",
  "AYT|Kimya|Asit-Baz Dengesi|Kuvvetli-zayıf asit/baz, pH, tampon (hidroliz hesabı yok)":
    "AYT|Kimya|Kimyasal Denge|Asit-Baz Dengesi",
  "AYT|Kimya|Çözünürlük Dengesi|Kçç, ortak iyon":
    "AYT|Kimya|Kimyasal Denge|Çözünürlük Dengesi",
};

/**
 * v4'te bölünen satırlar: eski satır → [birincil hedef, ...diğer hedefler].
 *
 * Eski satır tek bir birleşik konuyu temsil ettiği için, o satırda "Bitti" gibi
 * bir durum varsa bölünen parçalar da çalışılmış sayılır: durum ve tarihler boş
 * hedeflere kopyalanır. Soru sayıları KOPYALANMAZ (çift sayım olurdu); not ve
 * kaynak metni de kopyalanmaz (kullanıcı metni çoğaltılmaz).
 */
export const SPLIT_SEEDS_V4: Readonly<Record<string, readonly string[]>> = {
  "TYT|Geometri|Özel Üçgenler|Dik üçgen": [
    "TYT|Geometri|Özel Üçgenler|Dik Üçgen",
    "TYT|Geometri|Özel Üçgenler|İkizkenar ve Eşkenar Üçgen",
  ],
  "TYT|Geometri|Özel Dörtgenler|Paralelkenar": [
    "TYT|Geometri|Özel Dörtgenler|Yamuk, Paralelkenar, Eşkenar Dörtgen",
    "TYT|Geometri|Özel Dörtgenler|Dikdörtgen, Kare, Deltoid",
  ],
  "TYT|Geometri|Çember ve Daire|Çemberde açı": [
    "TYT|Geometri|Çember ve Daire|Çemberde Açılar",
    "TYT|Geometri|Çember ve Daire|Çemberde Uzunluk",
    "TYT|Geometri|Çember ve Daire|Dairede Alan",
  ],
  "TYT|Geometri|Analitik Geometri|Noktanın analitiği": [
    "TYT|Geometri|Analitik Geometri|Noktanın Analitiği",
    "TYT|Geometri|Analitik Geometri|Doğrunun Analitiği",
  ],
  "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller": [
    "TYT|Kimya|Atom ve Periyodik Sistem|Atomun Yapısı ve Modelleri",
    "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik Sistem",
  ],
  "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)": [
    "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü Etkileşimler",
    "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Zayıf Etkileşimler",
  ],
  "TYT|Kimya|Karışımlar|Homojen-heterojen karışımlar, çözeltiler, derişim": [
    "TYT|Kimya|Karışımlar|Çözeltiler",
    "TYT|Kimya|Karışımlar|Karışımların Ayrıştırılması",
  ],
  "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri": [
    "AYT|Kimya|Sıvı Çözeltiler|Çözelti ve Derişim",
    "AYT|Kimya|Sıvı Çözeltiler|Çözünürlük",
  ],
};

/**
 * v4'te ana konu anahtarı değişen kayıtlar (`sınav|ders|konu` → yeni anahtar).
 *
 * AYT Kimya'da `Asit-Baz Dengesi` ve `Çözünürlük Dengesi` ana konuları
 * `Kimyasal Denge` altında alt konu oldu; günlük kayıtları, yanlış kayıtları ve
 * donmuş plandaki görevler yeni anahtara taşınır ki anlatım geçmişi kopmasın.
 */
export const TOPIC_REMAP_V4: Readonly<Record<string, string>> = {
  "AYT|Kimya|Asit-Baz Dengesi": "AYT|Kimya|Kimyasal Denge",
  "AYT|Kimya|Çözünürlük Dengesi": "AYT|Kimya|Kimyasal Denge",
};

/** `sınav|ders|konu` → konu adı (göç tablosunun değerinden). */
const remappedTopicName = (key: string): string => key.split("|")[2];

type RemapV4State = {
  topics?: TopicRow[];
  archivedTopics?: TopicRow[];
  daily?: DailyRow[];
  wrongs?: WrongRow[];
  frozenPlan?: FrozenPlan;
};

/**
 * v4 göçünü uygular: satır kimliklerini yeniden yazar, arşivden dönen kayıtları
 * aktif satırla birleştirir, bölünen satırların durumunu kardeş satırlara taşır
 * ve ana konu anahtarı değişen başvuruları (günlük, yanlış, donmuş plan) yeni
 * anahtara çeker.
 *
 * Idempotenttir: göç sonrası eski kimlik kalmaz; ikinci çağrı veriyi değiştirmez
 * (birleştirme yalnız kimliği DEĞİŞEN kayıtlar için yapılır ve arşiv kaydı
 * birleştikten sonra arşivden çıkar).
 */
export function remapRowsV4<T extends RemapV4State>(state: T): T {
  // Bu geçişte kimliği değişen hedef kimlikler.
  const changed = new Set<string>();
  const remapList = (rows?: TopicRow[]): TopicRow[] | undefined => {
    if (!rows) return rows;
    const out: TopicRow[] = [];
    const index = new Map<string, number>();
    for (const row of rows) {
      const to = ROW_REMAP_V4[row.id];
      if (!to) {
        // Hedef kimlik listede zaten varsa göç eden kayıt ona birleşir.
        if (!index.has(row.id)) index.set(row.id, out.length);
        out.push(row);
        continue;
      }
      changed.add(to);
      const next = { ...row, id: to, subtopic: to.split("|")[3] };
      const at = index.get(to);
      if (at == null) {
        index.set(to, out.length);
        out.push(next);
      } else {
        out[at] = combineRemappedRows(out[at], next);
      }
    }
    return out;
  };

  const topics = remapList(state.topics);
  const archivedAll = remapList(state.archivedTopics);
  let archived = archivedAll;

  // Arşivden yeni satıra dönen kayıt, aktif satırda aynı kimlik varsa
  // `mergeTopicsWithArchive` tarafından düşürülürdü (aktif kayıt kazanır);
  // veri kaybını önlemek için burada açıkça birleştirilir.
  if (topics && archived) {
    const at = new Map(topics.map((t, i) => [t.id, i]));
    const rest: TopicRow[] = [];
    for (const row of archived) {
      const i = at.get(row.id);
      if (i == null || !changed.has(row.id)) {
        rest.push(row);
        continue;
      }
      topics[i] = combineRemappedRows(topics[i], row);
    }
    archived = rest;
  }

  // Bölünen satırın durumu boş kardeş satırlara taşınır (soru sayıları hariç).
  if (topics) {
    const index = new Map(topics.map((t, i) => [t.id, i]));
    for (const targets of Object.values(SPLIT_SEEDS_V4)) {
      if (!changed.has(targets[0])) continue;
      const srcAt = index.get(targets[0]);
      const src = srcAt == null ? undefined : topics[srcAt];
      if (srcAt == null || !src || src.status === "Başlamadım") continue;
      for (const id of targets.slice(1)) {
        const at = index.get(id);
        if (at == null || !isEmptyTopicRow(topics[at])) continue;
        topics[at] = {
          ...topics[at],
          status: src.status,
          lastStudy: src.lastStudy,
          reviewDate: src.reviewDate,
          ...(src.reviewSource ? { reviewSource: src.reviewSource } : {}),
        };
      }
    }
  }

  const remapTopicName = (exam: string | undefined, subject: string, topic: string): string => {
    if (!topic) return topic;
    const key = exam ? `${exam}|${subject}|${topic}` : `AYT|${subject}|${topic}`;
    const to = TOPIC_REMAP_V4[key];
    return to ? remappedTopicName(to) : topic;
  };

  /**
   * Günlük kaydın 4 parçalı kimliğini yeni satıra çeker. Kimlik göç tablosunda
   * yoksa (ör. v1/v2 döneminden kalmış alt konu adı) yalnız ana konu parçası
   * eşlenir: ana konu birleşmesinden sonra eski anahtara işaret eden kimlik
   * çözülemez ve anlatım geçmişi sessizce kaybolurdu.
   */
  const remapTopicId = (id: string): string => {
    const direct = ROW_REMAP_V4[id];
    if (direct) return direct;
    const [exam, subject, topic, ...rest] = id.split("|");
    if (!exam || !subject || !topic || rest.length === 0) return id;
    const to = TOPIC_REMAP_V4[`${exam}|${subject}|${topic}`];
    return to ? `${to}|${rest.join("|")}` : id;
  };

  const daily = state.daily?.map((d) => {
    const topic = remapTopicName(undefined, d.subject, d.topic);
    const topicId = d.topicId ? remapTopicId(d.topicId) : d.topicId;
    const refs = d.topicRefs?.map((r) => TOPIC_REMAP_V4[r] ?? r);
    const refsChanged = !!refs && refs.some((r, i) => r !== d.topicRefs?.[i]);
    if (topic === d.topic && topicId === d.topicId && !refsChanged) return d;
    return {
      ...d,
      ...(topic !== d.topic ? { topic } : {}),
      ...(topicId !== d.topicId ? { topicId } : {}),
      ...(refsChanged ? { topicRefs: refs } : {}),
    };
  });

  const wrongs = state.wrongs?.map((w) => {
    const topic = remapTopicName(w.exam || undefined, w.subject, w.topic);
    return topic === w.topic ? w : { ...w, topic };
  });

  let frozenPlan = state.frozenPlan;
  if (frozenPlan) {
    let frozenChanged = false;
    const next: FrozenPlan = {};
    for (const [date, day] of Object.entries(frozenPlan)) {
      if (!day) {
        next[date] = day;
        continue;
      }
      let dayChanged = false;
      const slots = (day.slots ?? []).map((slot) => {
        if (!slot.topic) return slot;
        const topic = remapTopicName(slot.exam || undefined, slot.subject, slot.topic);
        if (topic === slot.topic) return slot;
        dayChanged = true;
        return { ...slot, topic };
      });
      if (dayChanged) frozenChanged = true;
      next[date] = dayChanged ? { ...day, slots } : day;
    }
    if (frozenChanged) frozenPlan = next;
  }

  return {
    ...state,
    topics,
    archivedTopics: archived,
    daily,
    wrongs,
    frozenPlan,
  };
}

/**
 * Arşive düşecek satır hiç KULLANICI VERİSİ taşımıyor mu? (boş kayıt arşive alınmaz)
 * `mergedFrom` yapısal bir işarettir, kullanıcı verisi değildir; sayılmaz.
 */
function isEmptyTopicRow(t: TopicRow): boolean {
  return (
    t.status === "Başlamadım" &&
    !t.total &&
    !t.correct &&
    !t.wrong &&
    !t.lastStudy &&
    !t.reviewDate &&
    t.reviewSource !== "manual" &&
    !t.source &&
    !t.note
  );
}

/** İçe aktarma sonucu. `ok: false` ise store state'i HİÇ değişmemiştir. */
export type ImportResult = { ok: true } | { ok: false; error: string };

/** Anahtar sırasından bağımsız, deterministik JSON (karşılaştırma için). */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "number") return Number.isFinite(value as number) ? String(value) : "null";
  if (t === "string" || t === "boolean") return JSON.stringify(value);
  if (t !== "object") return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/**
 * Gelen arşiv kayıtlarıyla mevcut arşiv aynı kimlikte FARKLI içerik taşıyorsa
 * çakışma döndürür. Import için sessiz "son kazanır" davranışı kabul edilmez.
 */
function findArchiveConflict(incoming: TopicRow[], existing: TopicRow[]): string | null {
  const byId = new Map(existing.map((t) => [t.id, t]));
  for (const row of incoming) {
    const old = byId.get(row.id);
    if (old && canonicalJson(old) !== canonicalJson(row)) {
      return `Arşiv kaydı çakışıyor: ${row.id} (dosyadaki ve mevcut kayıt farklı).`;
    }
  }
  return null;
}

/**
 * Onaylı birleştirme grupları — TEK kaynak: `curriculum.json` (`mergedFrom`
 * taşıyan seed satırları). Grup listesi başka hiçbir yerde kopyalanmaz.
 */
export interface MergedGroupSpec {
  canonicalId: string;
  exam: string;
  subject: string;
  topic: string;
  prefix: string;
  /** Kanonik ilk sırada; `mergedFrom` ile aynı sırada. */
  sourceIds: string[];
  subtopics: string[];
}

export function mergedGroupSpecs(): MergedGroupSpec[] {
  return seedTopics()
    .filter((t) => (t.mergedFrom?.length ?? 0) > 0)
    .map((t) => {
      const prefix = `${t.exam}|${t.subject}|${t.topic}|`;
      const subtopics = [...(t.mergedFrom ?? [])];
      return {
        canonicalId: t.id,
        exam: t.exam,
        subject: t.subject,
        topic: t.topic,
        prefix,
        sourceIds: subtopics.map((st) => `${prefix}${st}`),
        subtopics,
      };
    });
}

const sameStringArray = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Onaylı birleştirme kümesinin beklenen büyüklüğü (v4: 39 grup / 99 kaynak). */
const EXPECTED_MERGED_GROUPS = 39;
const EXPECTED_MERGED_SOURCES = 99;

export type MergedGroupsCheck =
  | { ok: true; specs: MergedGroupSpec[] }
  | { ok: false; error: string };

/**
 * Curriculum birleştirme tanımının TEK güvenilir kapısı.
 *
 * Tanım eksik/bozuksa `ok: false` döner ve çağıran taraf **fail-closed** davranır:
 * journal doğrulaması yapılamaz, journal'sız veri tespiti yapılamaz, import
 * reddedilir. Boş liste dönen bir tespit fonksiyonunun journal'sız yedeği
 * sessizce kabul etmesi bu kapıyla engellenir.
 */
export function checkedMergedGroups(): MergedGroupsCheck {
  const specs = mergedGroupSpecs();
  if (specs.length !== EXPECTED_MERGED_GROUPS) {
    return { ok: false, error: `${specs.length} grup bulundu, beklenen ${EXPECTED_MERGED_GROUPS}` };
  }
  let total = 0;
  for (const spec of specs) {
    if (!spec.canonicalId || spec.subtopics.length === 0) {
      return { ok: false, error: `${spec.canonicalId || "?"}: kanonik/kaynak tanımı boş` };
    }
    if (spec.sourceIds[0] !== spec.canonicalId) {
      return { ok: false, error: `${spec.canonicalId}: kanonik kimlik kaynak listesinin başında değil` };
    }
    if (spec.subtopics.length !== spec.sourceIds.length) {
      return { ok: false, error: `${spec.canonicalId}: mergedFrom ile kaynak sayısı uyuşmuyor` };
    }
    if (new Set(spec.sourceIds).size !== spec.sourceIds.length) {
      return { ok: false, error: `${spec.canonicalId}: kaynak kimlikleri tekrarlı` };
    }
    for (const id of spec.sourceIds) {
      if (!id.startsWith(spec.prefix)) {
        return { ok: false, error: `${spec.canonicalId}: ${id} grup ön ekiyle uyuşmuyor` };
      }
    }
    total += spec.sourceIds.length;
  }
  if (total !== EXPECTED_MERGED_SOURCES) {
    return { ok: false, error: `${total} kaynak kimliği bulundu, beklenen ${EXPECTED_MERGED_SOURCES}` };
  }
  const all = specs.flatMap((spec) => spec.sourceIds);
  if (new Set(all).size !== all.length) {
    return { ok: false, error: "gruplar arasında kaynak kimliği çakışması" };
  }
  return { ok: true, specs };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Birleştirme öncesi / journal'sız birleştirilmiş yedek tespiti.
 *  - Kaynak satır AKTİF listede  → "pre-migration" (283 satırlık eski biçim).
 *  - Kaynak satır yalnız ARŞİVDE → "merged-no-journal" (260 + 23, kanıt yok).
 * `mergedFrom` kanıt sayılmaz; müfredatın yapısal bilgisi kullanılır.
 */
function detectPreMigrationBackup(
  topics: TopicRow[],
  archived: TopicRow[],
  specs: MergedGroupSpec[],
): { kind: "pre-migration" | "merged-no-journal"; label: string } | null {
  const active = new Set(topics.map((t) => t.id));
  const arch = new Set(archived.map((t) => t.id));
  for (const g of specs) {
    const others = g.sourceIds.filter((id) => id !== g.canonicalId);
    const inActive = others.filter((id) => active.has(id)).length;
    const inArchive = others.filter((id) => arch.has(id)).length;
    if (inActive > 0) {
      return { kind: "pre-migration", label: `${g.subject} — ${g.topic} (${inActive} kaynak satır aktif)` };
    }
    if (inArchive > 0) {
      return { kind: "merged-no-journal", label: `${g.subject} — ${g.topic} (${inArchive} kaynak satır arşivde)` };
    }
  }
  return null;
}

/** Journal `result` alanının alan bazında doğrulaması. */
function validateMigrationResult(key: string, result: unknown): string | null {
  if (!result || typeof result !== "object" || Array.isArray(result)) return `${key}: result nesne değil`;
  const r = result as Record<string, unknown>;
  if (typeof r.status !== "string" || !(STATUSES as readonly string[]).includes(r.status)) {
    return `${key}: result.status geçersiz`;
  }
  for (const f of ["total", "correct", "wrong"] as const) {
    const v = r[f];
    if (v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0) {
      return `${key}: result.${f} geçersiz`;
    }
  }
  for (const f of ["lastStudy", "reviewDate"] as const) {
    const v = r[f];
    if (typeof v !== "string") return `${key}: result.${f} metin değil`;
    if (v !== "" && !ISO_DATE.test(v)) return `${key}: result.${f} tarih biçimi geçersiz`;
  }
  if (r.reviewSource !== "auto" && r.reviewSource !== "manual") {
    return `${key}: result.reviewSource geçersiz`;
  }
  return null;
}

/** `deferredAuto` kayıtlarının alan/tür doğrulaması. */
function validateDeferredAuto(key: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return `${key}: deferredAuto dizi değil`;
  for (const d of value) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return `${key}: deferredAuto kaydı nesne değil`;
    const e = d as Record<string, unknown>;
    if (typeof e.subtopic !== "string" || e.subtopic.trim() === "") {
      return `${key}: deferredAuto.subtopic geçersiz`;
    }
    if (typeof e.reviewDate !== "string" || !ISO_DATE.test(e.reviewDate)) {
      return `${key}: deferredAuto.reviewDate geçersiz`;
    }
    if (e.reviewSource !== "auto") return `${key}: deferredAuto.reviewSource "auto" olmalı`;
  }
  return null;
}

/**
 * Journal ↔ veri tutarlılığı. `null` dönerse tutarlı.
 *
 * Journal, migration'ın uygulandığının TEK kanıtıdır; `mergedFrom` kanıt
 * sayılmaz. Grup kümesi müfredattan (tek kaynak) türetilir: 7 grubun tamamı
 * bulunmalı, fazladan/ilgisiz grup kabul edilmez.
 */
function validateMigrationJournal(
  journal: MigrationState,
  topics: TopicRow[],
  archived: TopicRow[],
  specs: MergedGroupSpec[],
): string | null {
  if (journal.migrationVersion !== MIGRATION_VERSION) {
    return `journal sürümü ${journal.migrationVersion}; beklenen ${MIGRATION_VERSION}`;
  }
  const groups = journal.groups;
  if (!groups || typeof groups !== "object" || Array.isArray(groups)) return "`groups` nesne değil";

  const byCanonical = new Map(specs.map((s) => [s.canonicalId, s]));
  const keys = Object.keys(groups);
  for (const k of keys) if (!byCanonical.has(k)) return `${k}: onaylı birleştirme grubu değil`;
  if (keys.length !== byCanonical.size) {
    const missing = [...byCanonical.keys()].filter((k) => !(k in groups));
    return `journal ${keys.length}/${byCanonical.size} grup içeriyor (eksik: ${missing.join(", ")})`;
  }

  const topicIds = new Set(topics.map((t) => t.id));
  const archIds = new Set(archived.map((t) => t.id));
  const owner = new Map<string, string>();

  for (const [key, rec] of Object.entries(groups)) {
    const spec = byCanonical.get(key);
    if (!spec) return `${key}: onaylı birleştirme grubu değil`;
    if (!rec || typeof rec !== "object") return `${key}: kayıt nesne değil`;
    if (rec.canonicalId !== key) return `${key}: canonicalId uyuşmuyor`;
    if (!topicIds.has(key)) return `${key}: kanonik kayıt aktif konularda yok`;
    if (!Array.isArray(rec.sourceIds) || rec.sourceIds.some((v) => typeof v !== "string")) {
      return `${key}: sourceIds geçersiz`;
    }
    if (!Array.isArray(rec.archivedIds) || rec.archivedIds.some((v) => typeof v !== "string")) {
      return `${key}: archivedIds geçersiz`;
    }
    if (!Array.isArray(rec.mergedFrom) || rec.mergedFrom.some((v) => typeof v !== "string")) {
      return `${key}: mergedFrom geçersiz`;
    }
    if (rec.sourceIds[0] !== key) return `${key}: sourceIds kanonik kimlikle başlamıyor`;
    if (new Set(rec.sourceIds).size !== rec.sourceIds.length) return `${key}: sourceIds tekrar içeriyor`;
    if (new Set(rec.archivedIds).size !== rec.archivedIds.length) return `${key}: archivedIds tekrar içeriyor`;
    if (!sameStringArray(rec.sourceIds, spec.sourceIds)) return `${key}: sourceIds onaylı grupla uyuşmuyor`;
    if (!sameStringArray(rec.mergedFrom, spec.subtopics)) return `${key}: mergedFrom onaylı grupla uyuşmuyor`;
    const expectedArchived = spec.sourceIds.slice(1).sort();
    const gotArchived = [...rec.archivedIds].sort();
    if (!sameStringArray(gotArchived, expectedArchived)) {
      return `${key}: archivedIds beklenen kaynak kümesiyle uyuşmuyor`;
    }
    for (const id of rec.archivedIds) {
      if (!archIds.has(id)) return `${key}: ${id} arşivde yok`;
      if (topicIds.has(id)) return `${key}: ${id} hem arşivde hem aktif listede`;
      if (byCanonical.has(id)) return `${key}: ${id} başka bir grubun kanonik kimliği`;
    }
    for (const id of rec.sourceIds) {
      const prev = owner.get(id);
      if (prev && prev !== key) return `${id}: iki grup tarafından sahiplenilmiş (${prev} / ${key})`;
      owner.set(id, key);
      if (!id.startsWith(spec.prefix)) return `${key}: ${id} grup ön ekiyle uyuşmuyor`;
    }
    if (
      rec.dailyRemapped !== null &&
      (typeof rec.dailyRemapped !== "number" || !Number.isInteger(rec.dailyRemapped) || rec.dailyRemapped < 0)
    ) {
      return `${key}: dailyRemapped geçersiz`;
    }
    if (typeof rec.reconstructed !== "boolean") return `${key}: reconstructed boolean değil`;
    if (rec.appliedAt !== null && typeof rec.appliedAt !== "string") return `${key}: appliedAt geçersiz`;
    const resErr = validateMigrationResult(key, rec.result);
    if (resErr) return resErr;
    const defErr = validateDeferredAuto(key, rec.deferredAuto);
    if (defErr) return defErr;
  }
  return null;
}

/**
 * Ayar nesnesini güvenli varsayılanlarla doldurur ve SINAV TARİHİNİ projenin
 * değişmez hedefine sabitler.
 *
 * `examDate` kullanıcı ayarı gibi görünse de planın geri sayım çapasıdır;
 * yanlışlıkla değişirse tüm program sessizce kayar. Hangi yoldan gelirse gelsin
 * (kayıtlı veri, içe aktarma, geri yükleme) sabit değere çekilir. DİKKAT:
 * `programStart` bilerek DOKUNULMAZ — o kullanıcı tarafından ayarlanabilir.
 */
export function sanitizeSettings(
  settings: Partial<ScheduleSettings> | undefined | null,
): ScheduleSettings {
  return { ...DEFAULT_SETTINGS, ...settings, examDate: EXAM_TARGETS.tyt };
}

/**
 * Konu anlatımı kaydı AÇIK sınav kimliği taşıyor mu?
 *
 * Müfredat tahmini (`source: "curriculum"`) burada YETMEZ: yeni kayıtlar
 * `topicRefs` veya `topicId` ile açıkça bağlanmalıdır. Eski kayıtlar için
 * planlama tarafındaki güvenli bağlama `lib/topic-link.ts` `gateKeys` ile yapılır.
 */
function hasExplicitLectureLink(
  row: {
    subject?: string | null;
    topic?: string | null;
    topicId?: string | null;
    topicRefs?: readonly string[] | null;
  },
  s: { topics: TopicRow[]; archivedTopics: TopicRow[] },
): boolean {
  const res = resolveTopicKeys(row, [...s.topics, ...s.archivedTopics]);
  return res.source === "topicRefs" || res.source === "topicId";
}

export interface DataSnapshot {
  at: string;
  topics: TopicRow[];
  archivedTopics: TopicRow[];
  wrongs: WrongRow[];
  tytExams: TytExam[];
  aytExams: AytExam[];
  daily: DailyRow[];
  settings: ScheduleSettings;
  carry: CarryItem[];
  /** Yanlış kaydı kimliği → analiz edildiği tarih. */
  analyzedWrongs: Record<string, string>;
  /** `exam|subject` → son branş denemesi tarihi. */
  branchMockHistory: Record<string, string>;
  /** Kalıcı program geçmişi (varsa). Eski yedeklerde alan yoktur; yerel geçmiş korunur. */
  planHistory?: PlanHistory;
  /** Migration journal'ı (varsa) — geri yükleme zincirinde korunur. */
  migration?: MigrationState;
}

export interface AppState {
  topics: TopicRow[];
  archivedTopics: TopicRow[];
  wrongs: WrongRow[];
  tytExams: TytExam[];
  aytExams: AytExam[];
  daily: DailyRow[];
  settings: ScheduleSettings;
  carry: CarryItem[];
  /** Yanlış kaydı kimliği → analiz edildiği tarih. Mükerrer analizi önler. */
  analyzedWrongs: Record<string, string>;
  /** `exam|subject` → son branş denemesi tarihi. Branş rotasyonunu yönetir. */
  branchMockHistory: Record<string, string>;
  /**
   * 7 grup birleştirmesinin journal'ı. Migration'ın uygulandığının TEK kanıtıdır;
   * `TopicRow.mergedFrom` kanıt sayılmaz. Yedekle taşınır ve persist edilir.
   */
  migration?: MigrationState;
  /**
   * Dondurulmuş program penceresi (`tarih` → günün görevleri). Bir kez üretilir ve
   * konu/soru verisi değişince YENİDEN HESAPLANMAZ; böylece kaydetmek geleceği
   * sessizce değiştirmez. Takvim ilerledikçe pencere YALNIZCA ileri kayar: örtüşen
   * günler ve görev kimlikleri aynen korunur, yalnızca yeni günler üretilir.
   * Bkz. `lib/smart/frozen.ts`.
   */
  frozenPlan: FrozenPlan;
  /**
   * `frozenPlan`'ın üretildiği çıpa (`planPace.from`), yalnızca izleme/teşhis
   * amaçlıdır. Normal gün geçişinde ilerler ve pencereyi GEÇERSİZ KILMAZ;
   * pencerenin gerçekten yeniden kurulması `frozenPlan: {}` ile yapılır.
   */
  frozenPlanFrom: string;
  /**
   * Kalıcı program geçmişi: `tarih` → o günün OLUŞTURULDUĞU andaki `slots`/`life`
   * kopyası. Dondurulmuş pencere geçmişi 7 günle sınırlı olduğu için eski günler
   * buraya taşınır; yeniden hesaplanmaz, SRS/konu verisini etkilemez.
   */
  planHistory: PlanHistory;
  backup: DataSnapshot | null;
  lastAiComment: { at: string; text: string } | null;
  /**
   * İzlenen videolar — konu takibinden TAMAMEN bağımsız.
   *
   * Anahtar video kimliğidir (`v001`), değer işaretlendiği tarihtir. Aynı video
   * birden fazla satırda görünse de tek kayıt vardır; tüm görünümler aynı
   * durumu okur. Konu durumu, soru sayısı, tekrar tarihi ve plan motoru bu
   * alanı OKUMAZ.
   */
  watchedVideos: Record<string, string>;
  toggleVideoWatched: (videoId: string) => void;
  updateTopic: (id: string, patch: Partial<TopicRow>) => void;
  addWrong: (row?: Partial<WrongRow>) => void;
  updateWrong: (id: string, patch: Partial<WrongRow>) => void;
  removeWrong: (id: string) => void;
  addTytExam: (row?: Partial<TytExam>) => void;
  updateTytExam: (id: string, patch: Partial<TytExam>) => void;
  removeTytExam: (id: string) => void;
  addAytExam: (row?: Partial<AytExam>) => void;
  updateAytExam: (id: string, patch: Partial<AytExam>) => void;
  removeAytExam: (id: string) => void;
  addDaily: (row?: Partial<DailyRow>) => boolean;
  updateDaily: (id: string, patch: Partial<DailyRow>) => boolean;
  /**
   * Konu anlatımı kaydının sınav kimliğini (`topicRefs`) yazar. Kayıt VERİSİ
   * silinmez/değiştirilmez; yalnız referans eklenir. Mevcut `topicId` seçimle
   * çelişiyorsa işlem reddedilir (sessiz düzeltme yok). Reddedilirse `false`.
   */
  linkLectureTopic: (id: string, refs: string[]) => boolean;
  /**
   * Günlük kaydını siler. Bağlı oturumda `applied` çıkarılır (negatifse reddedilir);
   * orphan/malformed kayıt yalnız `confirm: true` ile ve kümülatife dokunmadan silinir.
   * Bağımsız kayıt mevcut davranışla silinir.
   */
  removeDaily: (id: string, opts?: { confirm?: boolean }) => void;
  /**
   * Konularım'dan yeni bir bağlı çalışma oturumu ekler: hem `daily` kaydını
   * oluşturur hem konunun kümülatifine gerçek deltayı ekler (tek atomik işlem).
   * `id` form açılışında üretilir; aynı ID varsa işlem reddedilir (idempotans).
   */
  addSession: (input: SessionInput) => boolean;
  /** Geçerli bağlı oturumu düzenler; yalnız delta uygular. Reddedilirse `false`. */
  updateSession: (id: string, patch: SessionPatch) => boolean;
  /**
   * Geçerli bağlı oturumu siler ve `applied` katkısını kümülatiften çıkarır.
   * Negatif sonuç oluşacaksa işlem reddedilir (sessiz kırpma yapılmaz).
   * Orphan/malformed silme yalnız `confirmOrphan: true` ile ve kümülatife dokunmadan yapılır.
   */
  removeSession: (id: string, opts?: { confirmOrphan?: boolean }) => boolean;
  /**
   * Bir konuya bağlı oturumların bağını çözer (kalıcı, geri alınamaz). Kümülatif
   * DEĞİŞMEZ; `applied` korunur; `origin`/`topicId` temizlenir. Yalnız geçerli
   * bağlı oturumlar çözülür; açık onay (`confirm`) şarttır. Başarılıysa `true`.
   */
  unlockTopic: (topicId: string, opts?: { confirm?: boolean }) => boolean;
  updateSettings: (patch: Partial<ScheduleSettings>) => void;
  missYesterday: () => void;
  clearCarry: () => void;
  /** Yanlış analizi yapılan kayıtları (id → tarih) işaretler. */
  markWrongsAnalyzed: (ids: string[], date: string) => void;
  /** Bir derse branş denemesi verildiğini (ders → tarih) işaretler. */
  markBranchMock: (subject: string, date: string) => void;
  /**
   * Dondurulmuş program penceresini tamamlar. Henüz dondurulmamış günleri üretir;
   * dolu günlere DOKUNMAZ (kayma önleyici). Takvim ilerlemesi pencereyi baştan
   * kurmaz; yeniden kurulum yalnızca pencere `{}` yapıldığında (ayar değişikliği,
   * sıfırlama, geri yükleme, içe aktarma, yeniden planlama) olur.
   */
  ensurePlan: () => void;
  /**
   * Gün içi ayarları (uyanma/uyuma/yemek/spor/serbest zaman) uygular ve
   * dondurulmuş pencerenin YALNIZCA saatlerini günceller. Görev kimliği, tarihi,
   * sırası, konusu, türü ve süresi korunur; sığmayan görevler silinmez, `unplaced`
   * olarak işaretlenir ve taşma `frozenPlan` günlerinden türetilir.
   */
  applyIntradaySettings: (patch: Partial<ScheduleSettings>) => void;
  replanProgram: (from?: string) => void;
  resetAll: () => void;
  restoreBackup: () => void;
  importData: (data: BackupData) => ImportResult;
  setAiComment: (text: string) => void;
}

/**
 * Değiştiğinde dondurulmuş program penceresini geçersiz kılan ayar alanları.
 * Uyanma/uyku gibi yalnızca gün içi blokları etkileyen alanlar burada DEĞİLDİR;
 * onlar pencereyi baştan kurmayı gerektirmez (kayma yaratmasın diye).
 */
const planAffectingKeys: (keyof ScheduleSettings)[] = [
  "programStart",
  "examDate",
  "studyMinutes",
  "weeklyHours",
  "mockWeekdays",
];

/**
 * Bir ayar yamasının dondurulmuş program penceresini yeniden kurmayı gerektirip
 * gerektirmediği. Arayüz, planı etkileyen bir ayar değiştiğinde kullanıcıyı
 * uyarabilmek için bunu kullanır (bkz. `program.tsx` `SettingsForm`). Uyanma/uyku
 * gibi yalnızca gün içi blokları etkileyen ayarlar burada SAYILMAZ.
 */
export function planAffectingChange(patch: Partial<ScheduleSettings>): boolean {
  return planAffectingKeys.some((k) => k in patch);
}

/**
 * Yalnızca gün içi yaşam bloklarını ve görev saatlerini etkileyen ayar alanları.
 * Bunlar dondurulmuş pencereyi baştan KURMAZ; yalnızca `refreezeIntraday` ile
 * saatler yeniden hesaplanır (kimlik/tarih/sıra/içerik korunur).
 */
export const intradayKeys: (keyof ScheduleSettings)[] = [
  "wake",
  "sleep",
  "sportDays",
  "sportStart",
  "sportEnd",
  "meals",
  "leisure",
];

/**
 * Bir ayar yamasının gün içi yeniden yerleştirmeyi gerektirip gerektirmediği.
 * Arayüz, bu ayarlar değiştiğinde kullanıcıdan onay ister (bkz. `program.tsx`).
 * Planı tamamen etkileyen alanlar (`planAffectingChange`) burada SAYILMAZ.
 */
export function intradayChange(patch: Partial<ScheduleSettings>): boolean {
  return intradayKeys.some((k) => k in patch);
}

/** Gün içi yeniden yerleştirme sonucu taşan günler (arayüz uyarısı için). */
export interface IntradayOverflow {
  /** Gün → yeni aralıklara sığmayan görev sayısı. */
  byDate: Record<string, number>;
  total: number;
}

/**
 * Dondurulmuş pencereden gün içi taşma özetini türetir. Görevler silinmediği
 * için taşma kalıcı bir durumdur; arayüz bunu her açılışta `frozenPlan`'dan
 * hesaplar, ayrı bir state tutulmaz.
 *
 * Yalnızca `from` (varsayılan: bugün) ve sonrası sayılır: geçmiş günler
 * kullanıcı tarafından değiştirilemez, dolayısıyla uyarıya dahil edilmezler.
 */
export function intradayOverflow(plan: FrozenPlan, from = todayISO()): IntradayOverflow | null {
  const byDate: Record<string, number> = {};
  let total = 0;
  for (const [date, day] of Object.entries(plan)) {
    if (date < from) continue;
    const n = day.slots.filter((s) => s.unplaced).length;
    if (n > 0) {
      byDate[date] = n;
      total += n;
    }
  }
  return total > 0 ? { byDate, total } : null;
}

function snapshot(s: AppState): DataSnapshot {
  return {
    at: new Date().toISOString(),
    topics: s.topics,
    archivedTopics: s.archivedTopics,
    wrongs: s.wrongs,
    tytExams: s.tytExams,
    aytExams: s.aytExams,
    daily: s.daily,
    settings: s.settings,
    carry: s.carry,
    analyzedWrongs: s.analyzedWrongs,
    branchMockHistory: s.branchMockHistory,
    planHistory: s.planHistory,
    migration: s.migration,
  };
}

/**
 * Kayıtlı (persist) ayarların sürümü. Bir kayıtta bu sürümden eski bir `version`
 * görülürse `migratePersistedState` çalışır.
 */
export const PERSIST_VERSION = 10;

/**
 * `merge` ile `onRehydrateStorage` arasındaki tek seferlik onarım sinyali.
 * `merge` ham kayıtta bozuk `examDate` görürse `true` yapar; geri çağrı bunu
 * okuyup düzeltilmiş değeri diske yazar ve sıfırlar. Modül düzeyinde tutulur
 * çünkü `merge` dönüş değeri persist tarafından tüketilir, bu bilgi taşınamaz.
 */
let hydrateExamDateRepair = false;

/**
 * `merge` journal'ı v1'den v2'ye yükseltirse `true` olur; geri çağrı
 * yükseltilmiş durumu diske yazar ve sıfırlar. Yazılmazsa disk v1 kalır ve
 * her açılışta yeniden dönüştürülürdü.
 */
let hydrateV2Write = false;

/** v0 varsayılanı: takvim kaydırmasından önceki program başlangıcı. */
export const LEGACY_PROGRAM_START = "2026-11-01";
/** v1 varsayılanı (artık eski): şartnameyle uyuşmayan 1 gün gerideki başlangıç. */
export const V1_PROGRAM_START = "2026-11-04";
/** v2 varsayılanı (artık eski): 05.11.2026 program başlangıcı. */
export const V2_PROGRAM_START = "2026-11-05";
/** v3 varsayılanı (artık eski): 09.11.2026 Pazartesi program başlangıcı. */
export const V3_PROGRAM_START = "2026-11-09";
/** v4 varsayılanı (artık eski): 10.11.2026 Salı program başlangıcı. */
export const V4_PROGRAM_START = "2026-11-10";
/** v5 varsayılanı (artık eski): 11.11.2026 Çarşamba program başlangıcı. */
export const V5_PROGRAM_START = "2026-11-11";
/** v6 varsayılanı (artık eski): 13.11.2026 Cuma program başlangıcı. */
export const V6_PROGRAM_START = "2026-11-13";
/** v7 varsayılanı (artık eski): 16.11.2026 Pazartesi program başlangıcı. */
export const V7_PROGRAM_START = "2026-11-16";
/** v8 varsayılanı (artık eski): 17.11.2026 Salı program başlangıcı. */
export const V8_PROGRAM_START = "2026-11-17";
/** v9 varsayılanı (artık eski): 26.11.2026 Perşembe program başlangıcı. */
export const V9_PROGRAM_START = "2026-11-26";
/** Güncel varsayılan: 27.11.2026 Cuma program başlangıcı. */
export const MIGRATED_PROGRAM_START = "2026-11-27";

/**
 * Eski kayıtlı durumu güncel şemaya taşır — SAF ve tek seferlik.
 *
 * Sürümlü zincir, `programStart` TAM OLARAK eski bir varsayılana eşitse
 * ilerletilir: v0 (`2026-11-01`) → v1 (`2026-11-04`) → v2 (`2026-11-05`)
 * → v3 (`2026-11-09`) → v4 (`2026-11-10`) → v5 (`2026-11-11`) → v6 (`2026-11-13`)
 * → v7 (`2026-11-16`) → v8 (`2026-11-17`) → v9 (`2026-11-26`) → v10 (`2026-11-27`).
 * Kullanıcı başka bir tarihe elle ayarladıysa DOKUNULMAZ; aksi hâlde kişisel plan
 * bozulurdu.
 *
 * Girdi mutasyona uğratılmaz (sığ kopya alınır); `topics`, `wrongs`, `tytExams`,
 * `aytExams`, `daily`, `archivedTopics`, `carry` ve diğer ayar alanları aynen
 * korunur. Fonksiyon idempotenttir: aynı girdiyle tekrar çağrılsa sonuç değişmez
 * (zincir yalnızca TAM varsayılan eşleşmesinde ilerler, uç değere ulaşınca durur).
 */
export function migratePersistedState(persisted: unknown, fromVersion: number): unknown {
  const p =
    persisted && typeof persisted === "object"
      ? { ...(persisted as Record<string, unknown>) }
      : ({} as Record<string, unknown>);

  if (fromVersion >= PERSIST_VERSION) return p;

  // Takvim kaydırması yalnız eski varsayılanı taşıyan kayıtlarda olur; frozen
  // plan yalnız o zaman geçersizdir (bkz. `updateSettings` planAffectingKeys).
  let programStartMoved = false;
  const rawSettings = p.settings;
  if (rawSettings && typeof rawSettings === "object") {
    const settings = { ...(rawSettings as Record<string, unknown>) };
    // v0 -> v1: 3 günlük kaydırma.
    if (settings.programStart === LEGACY_PROGRAM_START) settings.programStart = V1_PROGRAM_START;
    // v1 -> v2: şartnameyle hizalama (05.11.2026).
    if (settings.programStart === V1_PROGRAM_START) settings.programStart = V2_PROGRAM_START;
    // v2 -> v3: önceki program başlangıcı (09.11.2026 Pazartesi).
    if (settings.programStart === V2_PROGRAM_START) settings.programStart = V3_PROGRAM_START;
    // v3 -> v4: önceki program başlangıcı (10.11.2026 Salı).
    if (settings.programStart === V3_PROGRAM_START) settings.programStart = V4_PROGRAM_START;
    // v4 -> v5: önceki program başlangıcı (11.11.2026 Çarşamba).
    if (settings.programStart === V4_PROGRAM_START) settings.programStart = V5_PROGRAM_START;
    // v5 -> v6: önceki program başlangıcı (13.11.2026 Cuma).
    if (settings.programStart === V5_PROGRAM_START) settings.programStart = V6_PROGRAM_START;
    // v6 -> v7: önceki program başlangıcı (16.11.2026 Pazartesi).
    if (settings.programStart === V6_PROGRAM_START) settings.programStart = V7_PROGRAM_START;
    // v7 -> v8: önceki program başlangıcı (17.11.2026 Salı).
    if (settings.programStart === V7_PROGRAM_START) settings.programStart = V8_PROGRAM_START;
    // v8 -> v9: program başlangıcı (26.11.2026 Perşembe).
    if (settings.programStart === V8_PROGRAM_START) settings.programStart = V9_PROGRAM_START;
    // v9 -> v10: takvim +1 gün (27.11.2026 Cuma).
    if (settings.programStart === V9_PROGRAM_START) {
      settings.programStart = MIGRATED_PROGRAM_START;
      programStartMoved = true;
    }
    p.settings = settings;
  }
  // Not: `migration` alanı OPSİYONELDİR; eski persist kayıtlarında alan yoktur
  // ve yapısal dönüşüm gerekmez (`merge` alanı `undefined` bırakır). Bu yüzden
  // PERSIST_VERSION artırılmaz; sürüm artışı ancak zorunlu bir şema dönüşümünde
  // (mevcut alanların yeniden yazılması) yapılmalıdır.
  if (programStartMoved) {
    // Temizlemeden ÖNCE arşivlenmemiş geçmiş günler kalıcı arşive taşınır; aksi
    // hâlde takvim kaydırması kullanıcının son günlerini sessizce silerdi.
    // (Yalnız `date < bugün` günler taşınır; gelecek plan yine atılır.)
    p.planHistory = archivePastDays(
      sanitizePlanHistory(p.planHistory),
      (p.frozenPlan as Record<string, never>) ?? {},
      todayISO(),
    );
    // Eski pariteyle üretilmiş gelecek planlar korunmamalı: pencere ve çıpası
    // TEK BİRİM olarak temizlenir (bkz. `updateSettings`, `replanProgram`).
    p.frozenPlan = {};
    p.frozenPlanFrom = "";
  }
  return p;
}

/**
 * Bir günlük kaydını silmenin TEK ortak politikası. `removeDaily` ve `removeSession`
 * aynı mantığı kullanır ki koruma zamanla ayrışmasın.
 *
 *  - `bound`: `applied` kümülatiften çıkarılır (hedef canlı `topics` veya
 *    `archivedTopics` içinde olabilir). Hedef ARŞİVLENMİŞSE açık onay (`confirm`)
 *    gerekir. Negatif sonuç oluşacaksa REDDEDİLİR (sessiz `Math.max(0, …)` YOK).
 *  - `orphan` / `malformed`: açık onay (`confirm`) yoksa REDDEDİLİR. Onaylıysa
 *    yalnız `daily` satırı silinir; kümülatife DOKUNULMAZ (tahmin/düzeltme yok).
 *  - `independent`: mevcut serbest silme davranışı (onay gerekmez).
 *
 * Dönüş: `{ ok, reason }`. `reason`, UI'nin kullanıcıya göstereceği kısa nedendir.
 * Reddedilen işlemde `daily` ve `topics` HİÇ değişmez.
 */
/**
 * Bir konunun KALAN günlük kayıtlarındaki en son çalışma tarihi.
 *
 * Kapsam: kaydın muhasebe bağı (`topicId === konu`) ya da bağı çözülmüş/legacy
 * kayıtta çözümlenebilen konu anahtarı (`topicRefs` / müfredat). Hiç kayıt
 * kalmazsa `""` döner — veri modelinin "hiç çalışılmadı" varsayılanı; eski
 * tarih KORUNMAZ (Faz 5E.2).
 */
export function lastStudyFromDaily(
  topic: TopicRow,
  daily: DailyRow[],
  all: readonly TopicRow[],
): string {
  const key = `${topic.exam}|${topic.subject}|${topic.topic}`;
  let last = "";
  for (const d of daily) {
    if (!d.date) continue;
    const belongs =
      d.topicId === topic.id ||
      (d.topicId == null && (resolveTopicKeys(d, all).keys as string[]).includes(key));
    if (belongs && d.date > last) last = d.date;
  }
  return last;
}

export function removeDailyEntry(
  s: Pick<AppState, "topics" | "daily" | "archivedTopics">,
  id: string,
  opts?: { confirm?: boolean },
): {
  ok: boolean;
  reason?: string;
  daily?: DailyRow[];
  topics?: TopicRow[];
  archivedTopics?: TopicRow[];
} {
  const row = s.daily.find((d) => d.id === id);
  if (!row) return { ok: false, reason: "Kayıt bulunamadı." };

  const cls = classifyDaily(row, s.topics, s.archivedTopics);

  if (cls === "bound") {
    // Hedef konu CANLI (`topics`) veya ARŞİVLENMİŞ (`archivedTopics`) olabilir.
    // `isBoundSession` her ikisini de bağlı sayar; silme de aynı kapsamı görmelidir
    // ki arşivlenmiş hedefe bağlı oturum kilitli kalmasın. Katkı YALNIZ kaydın
    // gerçek hedefinden düşülür; diğer konu ve katmanlar değişmez.
    const inTopics = s.topics.some((t) => t.id === row.topicId);
    // Arşivlenmiş hedef artık canlı listede görünmediği için silme AÇIK ONAY ister;
    // onay verilirse katkı YALNIZ o arşiv kaydından düşülür, diğer katmanlar değişmez.
    if (!inTopics && !opts?.confirm) {
      return {
        ok: false,
        reason: "Arşivlenmiş konuya bağlı oturum; silme kümülatif katkıyı geri alır. Onay ister.",
      };
    }
    const topic = (inTopics ? s.topics : s.archivedTopics).find((t) => t.id === row.topicId);
    if (!topic) return { ok: false, reason: "Bağlı konu bulunamadı." };
    const a = row.applied!;
    if (
      n(topic.total) - a.total < 0 ||
      n(topic.correct) - a.correct < 0 ||
      n(topic.wrong) - a.wrong < 0
    ) {
      return {
        ok: false,
        reason: "Bu oturumun katkısı mevcut toplamdan büyük; silme toplamı negatife düşürürdü.",
      };
    }
    const remaining = s.daily.filter((d) => d.id !== id);
    const all = [...s.topics, ...s.archivedTopics];
    const dec = (t: TopicRow): TopicRow => {
      // Delta sonrası üçlü normalize edilir: toplam 0/boş kalırsa sayaçlar da
      // boşa çekilir ("Toplam 0 iken doğru/yanlış girilmiş" ara durumu oluşmaz).
      const next: TopicRow = {
        ...t,
        ...normalizeCounts3({
          total: addCounts(t.total, -a.total),
          correct: addCounts(t.correct, -a.correct),
          wrong: addCounts(t.wrong, -a.wrong),
        }),
        // `lastStudy` KALAN kayıtlardan yeniden hesaplanır; silinen son kayıt
        // eski tarihi bırakmaz (Faz 5E.2). Kayıt kalmadıysa `""`.
        lastStudy: lastStudyFromDaily(t, remaining, all),
      };
      // Manuel tarih hiçbir koşulda ezilmez.
      if (next.reviewSource === "manual") return next;
      const rd = reviewDateFromSessions(remaining, next.id, successOf(next));
      return {
        ...next,
        reviewDate: rd || (next.lastStudy ? suggestedReviewDate(next) : ""),
        reviewSource: "auto",
      };
    };
    return {
      ok: true,
      daily: s.daily.filter((d) => d.id !== id),
      // Yalnız hedef katman değişir; diğeri referans olarak aynen korunur.
      ...(inTopics
        ? { topics: s.topics.map((t) => (t.id === topic.id ? dec(t) : t)) }
        : { archivedTopics: s.archivedTopics.map((t) => (t.id === topic.id ? dec(t) : t)) }),
    };
  }

  if (cls === "orphan" || cls === "malformed") {
    if (!opts?.confirm) {
      return {
        ok: false,
        reason:
          cls === "orphan"
            ? "Konu bulunamadı; kümülatif katkı güvenle geri alınamaz. Silme onay ister."
            : "Bağlantı alanları tutarsız; silme onay ister.",
      };
    }
    // Yalnız `daily`'den çıkar; kümülatif değişmez.
    return { ok: true, daily: s.daily.filter((d) => d.id !== id) };
  }

  // Bağımsız kayıt: mevcut davranış.
  return { ok: true, daily: s.daily.filter((d) => d.id !== id) };
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      topics: seedTopics(),
      archivedTopics: [],
      wrongs: [],
      tytExams: [],
      aytExams: [],
      daily: [],
      settings: DEFAULT_SETTINGS,
      carry: [],
      analyzedWrongs: {},
      branchMockHistory: {},
      frozenPlan: {},
      frozenPlanFrom: "",
      planHistory: {},
      backup: null,
      lastAiComment: null,
      watchedVideos: {},
      toggleVideoWatched: (videoId) =>
        set((s) => {
          if (!videoId) return s;
          const next = { ...s.watchedVideos };
          if (next[videoId]) delete next[videoId];
          else next[videoId] = todayISO();
          return { watchedVideos: next };
        }),
      updateTopic: (id, patch) =>
        set({
          topics: get().topics.map((t) => {
            if (t.id !== id) return t;
            // KİMLİK ALANLARI her zaman reddedilir: `subtopic` kimliğin parçasıdır
            // (`exam|subject|topic|subtopic`) ve `merge` bunları müfredattan zorlar.
            // Değiştirilirse `id` ile çelişir ve bağlı oturum bağı kopar.
            const {
              id: _id,
              exam: _exam,
              subject: _subject,
              topic: _topic,
              subtopic: _subtopic,
              ...safePatch
            } = patch;
            void _id;
            void _exam;
            void _subject;
            void _topic;
            void _subtopic;

            const touchesCounts =
              "total" in safePatch || "correct" in safePatch || "wrong" in safePatch;
            // KİLİT: konuda geçerli bağlı oturum varsa kümülatif salt-okunurdur.
            // Kümülatifi değiştirmek için önce oturumların bağı çözülmelidir.
            if (
              touchesCounts &&
              topicLocked(t.id, get().daily, get().topics, get().archivedTopics)
            ) {
              return t;
            }

            // Yazma tarafı güvencesi: geçersiz soru sayıları (negatif,
            // toplamdan fazla doğru, toplam yokken doğru) kaydedilmez.
            // Yalnızca düzenlenen alanlar kırpılır; ilgisiz bir güncelleme
            // mevcut kaydı sessizce değiştirmez.
            const counts = clampTopicPatch(t, safePatch);
            const next = { ...t, ...safePatch, ...counts };
            // Arayüzden gelen tarih MANUELdir: otomatik hesap ezmez. Tarihi
            // temizlemek (`""`) konuyu yeniden otomatiğe bırakır.
            const explicitReview = "reviewDate" in safePatch;
            if (explicitReview) next.reviewSource = safePatch.reviewDate ? "manual" : "auto";
            // Arayüz "Otomatiğe döndür": manuel kilidi kaldır, tarihi yeniden üret.
            if (!explicitReview && safePatch.reviewSource === "auto") {
              next.reviewDate = suggestedReviewDate(next);
              next.reviewSource = "auto";
            }
            if (
              !explicitReview &&
              (safePatch.lastStudy ||
                safePatch.total != null ||
                safePatch.correct != null ||
                safePatch.status) &&
              !next.reviewDate
            ) {
              next.reviewDate = suggestedReviewDate(next);
              next.reviewSource = "auto";
            }
            return next;
          }),
        }),
      addWrong: (row) =>
        set({
          wrongs: [
            {
              id: uid(),
              date: todayISO(),
              exam: "TYT",
              subject: "",
              topic: "",
              subtopic: "",
              source: "",
              questionNo: "",
              reason: "",
              note: "",
              reviewDate: "",
              result: "",
              ...row,
            },
            ...get().wrongs,
          ],
        }),
      updateWrong: (id, patch) =>
        set({ wrongs: get().wrongs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
      removeWrong: (id) => set({ wrongs: get().wrongs.filter((t) => t.id !== id) }),
      addTytExam: (row) =>
        set({
          tytExams: [
            {
              id: uid(),
              date: todayISO(),
              name: "",
              turD: null,
              turY: null,
              matD: null,
              matY: null,
              sosD: null,
              sosY: null,
              fenD: null,
              fenY: null,
              note: "",
              ...row,
            },
            ...get().tytExams,
          ],
        }),
      updateTytExam: (id, patch) =>
        set({ tytExams: get().tytExams.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
      removeTytExam: (id) => set({ tytExams: get().tytExams.filter((t) => t.id !== id) }),
      addAytExam: (row) =>
        set({
          aytExams: [
            {
              id: uid(),
              date: todayISO(),
              name: "",
              matD: null,
              matY: null,
              fizD: null,
              fizY: null,
              kimD: null,
              kimY: null,
              bioD: null,
              bioY: null,
              note: "",
              ...row,
            },
            ...get().aytExams,
          ],
        }),
      updateAytExam: (id, patch) =>
        set({ aytExams: get().aytExams.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
      removeAytExam: (id) => set({ aytExams: get().aytExams.filter((t) => t.id !== id) }),
      addDaily: (row) => {
        const s = get();
        const next: DailyRow = {
          id: uid(),
          date: todayISO(),
          subject: "",
          topic: "",
          kind: "Soru çözümü",
          minutes: null,
          questions: null,
          correct: null,
          wrong: null,
          note: "",
          ...row,
        };
        // Yeni konu anlatımı kaydı SINAV kimliği taşımalıdır; aksi hâlde planlama
        // hangi sınavın konusu olduğunu bilemez. Müfredat tahmini burada YETMEZ:
        // açık bağ (`topicRefs`/`topicId`) aranır.
        if (next.kind === "Konu anlatımı" && !hasExplicitLectureLink(next, s)) return false;
        set({ daily: [next, ...s.daily] });
        return true;
      },
      updateDaily: (id, patch) => {
        const s = get();
        const row = s.daily.find((t) => t.id === id);
        if (!row) return false;
        // Tür "Konu anlatımı"ya ÇEVRİLİYORSA açık bağ şartı (mevcut satırın
        // dakika/not düzenlemesini engellemez).
        const nextKind = "kind" in patch ? patch.kind : row.kind;
        if (nextKind === "Konu anlatımı" && nextKind !== row.kind) {
          const probe = {
            subject: "subject" in patch ? (patch.subject ?? "") : row.subject,
            topic: "topic" in patch ? (patch.topic ?? "") : row.topic,
            topicId: "topicId" in patch ? patch.topicId : row.topicId,
            topicRefs: "topicRefs" in patch ? patch.topicRefs : row.topicRefs,
          };
          if (!hasExplicitLectureLink(probe, s)) return false;
        }
        set((st) => {
          const current = st.daily.find((t) => t.id === id);
          if (!current) return {};
          // BAĞLI / ORPHAN / MALFORMED: yalnızca `minutes` ve `note` değiştirilebilir.
          // Soru sonuçları/kimlik/tarih yalnız `updateSession` üzerinden değişir; aksi
          // hâlde kümülatif ile oturum desenkron olur. Malformed kayıtlar da yanlışlıkla
          // bağımsız gibi serbest bırakılmaz.
          if (classifyDaily(current, st.topics, st.archivedTopics) !== "independent") {
            const next: Partial<DailyRow> = {};
            if ("minutes" in patch) next.minutes = patch.minutes ?? null;
            if ("note" in patch) next.note = patch.note ?? "";
            if (Object.keys(next).length === 0) return {};
            return { daily: st.daily.map((t) => (t.id === id ? { ...t, ...next } : t)) };
          }
          // Bağımsız kayıt: mevcut serbest davranış korunur.
          return { daily: st.daily.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
        });
        return true;
      },
      /**
       * Konu anlatımı kaydının sınav kimliğini yazar. Referanslar 3 parçalıdır
       * (`sınav|ders|konu`) ve 1-2 adet olabilir; ikili referans kullanıcının
       * bilinçli "her iki sınav" seçimidir.
       *
       * Satırın `subject`/`topic` alanları seçilen çiftten türetilir; böylece
       * referans ile satır metni çelişmez. Mevcut `topicId` seçimle uyuşmuyorsa
       * işlem reddedilir (sessiz düzeltme yok). `topicId`/`origin`/`applied`
       * alanlarına DOKUNULMAZ; muhasebe bağı korunur.
       */
      linkLectureTopic: (id, refs) => {
        const s = get();
        const row = s.daily.find((d) => d.id === id);
        if (!row || row.kind !== "Konu anlatımı") return false;
        if (!Array.isArray(refs) || refs.length < 1 || refs.length > 2) return false;
        const parts = refs.map((r) => (typeof r === "string" ? r.split("|") : []));
        if (parts.some((p) => p.length !== 3 || (p[0] !== "TYT" && p[0] !== "AYT"))) return false;
        const subject = parts[0][1];
        const topic = parts[0][2];
        if (!subject || !topic) return false;
        if (!parts.every((p) => p[1] === subject && p[2] === topic)) return false;

        const probe = { subject, topic, topicId: row.topicId, topicRefs: refs };
        const all = [...s.topics, ...s.archivedTopics];
        // Seçim GERÇEK müfredattan olmalı (arşivlenmiş konu da geçerlidir).
        const known = new Set(all.map((t) => `${t.exam}|${t.subject}|${t.topic}`));
        if (!refs.every((r) => known.has(r))) return false;
        const res = resolveTopicKeys(probe, all);
        // Kaynak `topicRefs` olmalı ve anahtarlar birebir seçimle eşleşmeli;
        // `topicId` ile çelişki, bozuk referans ve tanınmayan çift reddedilir.
        if (res.source !== "topicRefs" || res.keys.length !== refs.length) return false;

        set({
          daily: s.daily.map((d) =>
            d.id === id ? { ...d, subject, topic, topicRefs: [...refs] } : d,
          ),
        });
        return true;
      },
      removeDaily: (id, opts) =>
        set((s) => {
          const res = removeDailyEntry(s, id, opts);
          if (!res.ok) return {};
          // Hedef canlı (`topics`) veya arşiv (`archivedTopics`) olabilir; yalnız
          // dönen katmanlar yazılır, diğeri korunur.
          const patch: Partial<AppState> = {};
          if (res.daily) patch.daily = res.daily;
          if (res.topics) patch.topics = res.topics;
          if (res.archivedTopics) patch.archivedTopics = res.archivedTopics;
          return patch;
        }),
      /**
       * Konularım'dan yeni bağlı çalışma oturumu ekler. Tek `set()` içinde hem
       * `daily` kaydı hem konunun kümülatifi güncellenir (atomik).
       *
       * Reddetme koşulları: ID zaten var (idempotans), hedef konu yok, geçersiz
       * soru sayısı (kümülatif katkısı yok). Reddedilirse HİÇBİR katman yazılmaz.
       */
      addSession: (input) => {
        const s = get();
        if (!input || !input.id) return false;
        if (s.daily.some((d) => d.id === input.id)) return false; // çift gönderim
        const topic = s.topics.find((t) => t.id === input.topicId);
        if (!topic) return false; // hedef konu yok
        if (sessionInputInvalid(input)) return false; // negatif/geçersiz sayı

        const counts = sanitizeCounts(input.questions, input.correct, input.wrong);
        const applied = sessionApplied(
          freeBase(topic, s.daily, s.topics, s.archivedTopics),
          counts,
        );

        const date = input.date ?? todayISO();
        const minutes = input.minutes == null ? null : input.minutes;
        const row: DailyRow = {
          id: input.id,
          date,
          subject: topic.subject,
          topic: topic.topic,
          kind: input.kind,
          minutes,
          questions: counts.total,
          correct: counts.correct,
          wrong: counts.wrong,
          note: input.note ?? "",
          topicId: topic.id,
          origin: "session",
          applied,
          // Sınav kimliği ayrıca taşınır: `unlockTopic` muhasebe bağını çözerken
          // (`topicId`/`origin` silinirken) bu alan korunur ve konunun yeniden
          // anlatılmasını engeller.
          topicRefs: [`${topic.exam}|${topic.subject}|${topic.topic}`],
        };

        set({
          topics: s.topics.map((t) => {
            if (t.id !== topic.id) return t;
            // Oturumun AÇIKÇA girdiği alan (0 dahil) kümülatife yazılır; boş
            // bırakılan alan mevcut değeri korur. Soru sayısı yok/0 olan oturum
            // veri taşımaz, kümülatife dokunmaz. Sonra üçlü normalize edilir:
            // toplam 0/boş kalırsa sayaçlar da boşa çekilir (onarılamaz ara
            // durum oluşmaz, bkz. `normalizeCounts3`).
            const hasData = (row.questions ?? 0) > 0;
            const merged = hasData
              ? normalizeCounts3({
                  total: mergeCount(t.total, row.questions, applied.total),
                  correct: mergeCount(t.correct, row.correct, applied.correct),
                  wrong: mergeCount(t.wrong, row.wrong, applied.wrong),
                })
              : { total: t.total, correct: t.correct, wrong: t.wrong };
            const next = {
              ...t,
              ...merged,
              // `lastStudy` YALNIZ ileri taşınır; geriye alınmaz.
              lastStudy: t.lastStudy && t.lastStudy > date ? t.lastStudy : date,
            };
            if (!next.reviewDate) {
              next.reviewDate = suggestedReviewDate(next);
              next.reviewSource = "auto";
            }
            // SRS basamağı YALNIZ tamamlanmış "Tekrar" oturumunda ilerler.
            // Konu anlatımı ve soru çözümü tarihi değiştirmez. Kullanıcının elle
            // girdiği tarih (`reviewSource: "manual"`) korunur.
            //
            // Tarih KALAN oturumların EN SONUNCUSUNDAN üretilir (`updateSession`
            // ve `removeDailyEntry` ile aynı kaynak). Geçmiş tarihli bir tekrar
            // eklenince daha yeni tekrarlar geriye çekilmez; aynı güne düşen
            // kayıtlar tek gün sayılır (Faz 6.1).
            if (input.kind === "Tekrar" && next.reviewSource !== "manual") {
              const success =
                next.total && next.total > 0 ? (next.correct ?? 0) / next.total : null;
              const rd = reviewDateFromSessions([row, ...s.daily], t.id, success);
              if (rd) {
                next.reviewDate = rd;
                next.reviewSource = "auto";
              }
            }
            return next;
          }),
          daily: [row, ...s.daily],
        });
        return true;
      },
      /**
       * Geçerli bağlı oturumu düzenler. Yalnızca eski `applied` ile yeni `applied`
       * arasındaki fark kümülatife uygulanır; diğer oturumların katkısı etkilenmez.
       * Geçersiz/tutarsız durumda hiçbir yazma yapılmaz.
       */
      updateSession: (id, patch) => {
        const s = get();
        const row = s.daily.find((d) => d.id === id);
        if (!row || !isBoundSession(row, s.topics, s.archivedTopics)) return false;
        const topic = s.topics.find((t) => t.id === row.topicId);
        if (!topic) return false;

        const prev = row.applied!;
        const base = freeBase(topic, s.daily, s.topics, s.archivedTopics);
        const newQuestions = "questions" in patch ? (patch.questions ?? null) : row.questions;
        const newCorrect = "correct" in patch ? (patch.correct ?? null) : row.correct;
        const newWrong = "wrong" in patch ? (patch.wrong ?? null) : row.wrong;
        if (
          sessionInputInvalid({ questions: newQuestions, correct: newCorrect, wrong: newWrong })
        ) {
          return false; // negatif/geçersiz sayı → reddet
        }
        const counts = sanitizeCounts(newQuestions, newCorrect, newWrong);
        const newApplied = sessionApplied(base, counts);

        const delta = deltaOf(newApplied, prev);
        const date = "date" in patch ? (patch.date ?? row.date) : row.date;

        // Kümülatif negatife düşecekse reddet (sessiz kırpma yok).
        if (
          n(topic.total) + delta.total < 0 ||
          n(topic.correct) + delta.correct < 0 ||
          n(topic.wrong) + delta.wrong < 0
        ) {
          return false;
        }

        const nextDaily = s.daily.map((d) =>
          d.id === id
            ? {
                ...d,
                questions: counts.total,
                correct: counts.correct,
                wrong: counts.wrong,
                applied: newApplied,
                date,
                ...("minutes" in patch ? { minutes: patch.minutes ?? null } : {}),
                ...("note" in patch ? { note: patch.note ?? "" } : {}),
              }
            : d,
        );

        set({
          topics: s.topics.map((t) => {
            if (t.id !== topic.id) return t;
            const next = {
              ...t,
              // Delta sonrası üçlü normalize edilir: toplam 0/boş kalırsa
              // sayaçlar da boşa çekilir (onarılamaz ara durum oluşmaz).
              ...normalizeCounts3({
                total: addCounts(t.total, delta.total),
                correct: addCounts(t.correct, delta.correct),
                wrong: addCounts(t.wrong, delta.wrong),
              }),
              lastStudy: t.lastStudy && t.lastStudy > date ? t.lastStudy : date,
            };
            if (!next.reviewDate) {
              next.reviewDate = suggestedReviewDate(next);
              next.reviewSource = "auto";
            }
            // SRS: tekrar tarihi kalan oturumlardan yeniden üretilir (tarih
            // değiştiyse basamak kayar). Manuel tarih korunur.
            if (next.reviewSource !== "manual") {
              const rd = reviewDateFromSessions(nextDaily, t.id, successOf(next));
              if (rd) {
                next.reviewDate = rd;
                next.reviewSource = "auto";
              }
            }
            return next;
          }),
          daily: nextDaily,
        });
        return true;
      },
      /**
       * Geçerli bağlı oturumu siler; `applied` katkısını kümülatiften çıkarır.
       *
       * - Negatif sonuç oluşacaksa REDDEDİLİR (sessiz `Math.max(0, …)` YOK).
       * - Orphan (hedef konu yok): yalnız `confirmOrphan: true` ile ve kümülatife
       *   DOKUNMADAN silinir; aksi hâlde reddedilir.
       * - Bağımsız/tutarsız eski kayıtlar bu işlemle kümülatiften düşülmez.
       */
      removeSession: (id, opts) => {
        const s = get();
        const row = s.daily.find((d) => d.id === id);
        if (!row) return false;
        // Oturum işlemi yalnız oturum kayıtları içindir; bağımsız kayıt `removeDaily`'ye aittir.
        if (classifyDaily(row, s.topics, s.archivedTopics) === "independent") return false;
        // `removeDaily` ile AYNI politika: bağlı → applied çıkar (negatifse reddet);
        // orphan/malformed → onay ister, yalnız daily'den çıkar, kümülatife dokunmaz.
        const res = removeDailyEntry(s, id, { confirm: opts?.confirmOrphan });
        if (!res.ok) return false;
        const patch: Partial<AppState> = {};
        if (res.daily) patch.daily = res.daily;
        if (res.topics) patch.topics = res.topics;
        if (res.archivedTopics) patch.archivedTopics = res.archivedTopics;
        set(patch);
        return true;
      },
      /**
       * Bir konuya bağlı oturumların bağını çözer (kalıcı). Kümülatif DEĞİŞMEZ;
       * `applied` korunur; `origin` ve `topicId` temizlenir; kullanıcı notuna
       * dokunulmaz. Yalnızca geçerli bağlı oturumlar çözülebilir; orphan/malformed
       * kayıtlar bu API ile çözülemez. Açık onay (`confirm`) şarttır; işlem geri
       * alınamaz. Başarılı çözmede `true` döner (aksi hâlde hiçbir şey yapılmadı).
       *
       * GEÇMİŞ ANLATIM BİLGİSİ KORUNUR: muhasebe bağı çözülürken satırın sınav
       * kimliği `topicRefs` alanına taşınır. Böylece "kümülatif düzenlenebilir"
       * (muhasebe) ile "konu anlatıldı" (planlama) ayrı kavramlar olarak kalır ve
       * konu yanlışlıkla yeniden planlanmaz.
       */
      unlockTopic: (topicId, opts) => {
        if (!opts?.confirm) return false;
        const s = get();
        const targets = s.daily.filter(
          (d) => d.topicId === topicId && isBoundSession(d, s.topics, s.archivedTopics),
        );
        if (targets.length === 0) return false;
        const ids = new Set(targets.map((d) => d.id));
        const all = [...s.topics, ...s.archivedTopics];
        set({
          daily: s.daily.map((d) => {
            if (!ids.has(d.id)) return d;
            // Referansı `topicId`'den türet; satır zaten geçerli bir bağlı oturum
            // olduğu için çözüm kesindir. Mevcut referans varsa korunur.
            const refs = d.topicRefs ?? resolveTopicKeys(d, all).keys;
            return {
              ...d,
              topicId: undefined,
              origin: undefined,
              ...(refs.length ? { topicRefs: refs } : {}),
            };
          }),
        });
        return true;
      },
      updateSettings: (patch) =>
        set((s) => {
          // Planı etkileyen bir ayar değiştiyse dondurulmuş pencere GEÇERSİZ olur.
          // Pencere ile çıpası TEK BİRİM olarak temizlenir (bkz. `resetAll`,
          // `restoreBackup`, `importData`); aksi hâlde tutarsız bir ara durum kalır.
          // Sınav tarihi sabit hedeftir; UI ya da başka bir çağrı gönderse bile
          // yok sayılır ve her zaman `EXAM_TARGETS.tyt` olarak yazılır.
          const safePatch: Partial<ScheduleSettings> = { ...patch };
          delete safePatch.examDate;
          const invalidate = planAffectingChange(safePatch);
          // Pencere geçersiz kılınmadan ÖNCE geçmiş günler kalıcı arşive taşınır;
          // aksi hâlde arşivlenmemiş son günler sessizce silinirdi. Yalnız
          // `date < bugün` günler arşivlenir (bkz. `archivePastDays`), yani
          // bugünün ve gelecek günlerin davranışı değişmez.
          const planHistory = invalidate
            ? archivePastDays(s.planHistory, s.frozenPlan, todayISO())
            : s.planHistory;
          return {
            settings: { ...s.settings, ...safePatch, examDate: EXAM_TARGETS.tyt },
            frozenPlan: invalidate ? {} : s.frozenPlan,
            frozenPlanFrom: invalidate ? "" : s.frozenPlanFrom,
            planHistory,
          };
        }),
      missYesterday: () => {
        const s = get();
        set({
          carry: [
            ...s.carry,
            {
              id: uid(),
              title: "Kaçırılan gün — sonraki günlere yayılacak",
              minutes: s.settings.studyMinutes,
              created: todayISO(),
            },
          ],
        });
      },
      clearCarry: () => set({ carry: [] }),
      ensurePlan: () => {
        const s = get();
        const inputs: PlanInputs = {
          topics: s.topics,
          daily: s.daily,
          wrongs: s.wrongs,
          tytExams: s.tytExams,
          aytExams: s.aytExams,
          settings: s.settings,
          carry: s.carry,
        };
        // Takvim ilerlemesi (gün geçişi) NORMAL bir pencere kaymasıdır; pencereyi
        // baştan kurma sebebi DEĞİLDİR. `ensureFrozen` mevcut günleri aynen korur
        // ve yalnızca henüz üretilmemiş yeni tarihleri ekler. Pencereyi gerçekten
        // yeniden kurmak gerektiğinde (`updateSettings`, `replanProgram`,
        // `resetAll`, `restoreBackup`, `importData`) `frozenPlan` zaten `{}`
        // yapılır; burada `stale` benzeri bir çıpa karşılaştırması YAPILMAZ, aksi
        // hâlde her gün geçişinde gelecekteki görevler yeniden üretilip kayardı.
        const from = frozenWindowStart(inputs);
        const next = ensureFrozen(inputs, s.frozenPlan, from);
        // Pencere geçmişi yalnız `KEEP_PAST_DAYS` gün tutar; budanmadan ÖNCE
        // (eski `frozenPlan` üzerinden) kalıcı arşive kopyalanır. Arşiv yalnızca
        // ekleme yapar: aynı gün ikinci kez yazılmaz.
        const planHistory = archivePastDays(s.planHistory, s.frozenPlan, todayISO());
        if (next === s.frozenPlan && s.frozenPlanFrom === from && planHistory === s.planHistory) return;
        set({ frozenPlan: next, frozenPlanFrom: from, planHistory });
      },
      markWrongsAnalyzed: (ids, date) =>
        set((s) => {
          const next = { ...s.analyzedWrongs };
          for (const id of ids) next[id] = date;
          return { analyzedWrongs: next };
        }),
      markBranchMock: (subject, date) =>
        set((s) => ({ branchMockHistory: { ...s.branchMockHistory, [`TYT|${subject}`]: date } })),
      /**
       * Gün içi ayarları uygular ve dondurulmuş pencerenin YALNIZCA saatlerini
       * günceller (bkz. `refreezeIntraday`).
       *
       * - Ayarlar yeni hâliyle kaydedilir.
       * - Geçmiş günler, bugünün tamamlanmış/başlamış görevleri ve bu görevlerin
       *   saatleri korunur.
       * - Bugünün başlamamış görevleri ile gelecek 30 gün yeni aralıklara yerleşir.
       * - Henüz üretilmemiş günler normal `ensureFrozen` akışıyla eklenir.
       * - Sığmayan görevler silinmez; `unplaced` işaretlenir ve günün `overflow`
       *   sayacı artar (arayüz uyarısı buradan türetilir).
       */
      applyIntradaySettings: (patch) =>
        set((s) => {
          const settings = { ...s.settings, ...patch };
          const inputs: PlanInputs = {
            topics: s.topics,
            daily: s.daily,
            wrongs: s.wrongs,
            tytExams: s.tytExams,
            aytExams: s.aytExams,
            settings,
            carry: s.carry,
          };
          const today = todayISO();
          const from = frozenWindowStart(inputs);
          // Bugünün tamamlanmış/başlamış görevleri korunur. Tamamlanmış görev, bugün
          // girilmiş günlük kaydıyla eşleşen (ders|konu) görevdir; başlamış görev ise
          // saati bugünkü ana göre geçmiş olan görevdir.
          const completedKeys = new Set(
            s.daily
              .filter((d) => d.date === today && d.subject && d.topic)
              .map((d) => `${d.subject}|${d.topic}`),
          );
          const now = new Date();
          const nowMin = now.getHours() * 60 + now.getMinutes();
          const protectedIds = new Set<string>();
          for (const slot of s.frozenPlan[today]?.slots ?? []) {
            if (completedKeys.has(`${slot.subject}|${slot.topic}`)) protectedIds.add(slot.id);
            else if (toMin(slot.start) < nowMin) protectedIds.add(slot.id);
          }
          // Bugün de yeniden yerleşir: tamamlanmış/başlamış görevler korunur,
          // kalanlar "şimdi"den sonraki boş aralıklara konur. Geçmiş günler
          // (çıpadan önce) dokunulmadan kalır.
          const floorByDate = { [today]: nowMin };
          const reflowed = refreezeIntraday(
            inputs,
            s.frozenPlan,
            from,
            new Set(),
            protectedIds,
            floorByDate,
          );
          // Henüz üretilmemiş günler normal akışla eklenir (mevcut günlere dokunmaz).
          const next = ensureFrozen(inputs, reflowed, from);
          const planHistory = archivePastDays(s.planHistory, s.frozenPlan, today);
          return { settings, frozenPlan: next, frozenPlanFrom: from, planHistory };
        }),

      /** Programı bugünden yeniden planlar: konu/deneme verisi korunur, takvim yeniden çapalanır. */
      replanProgram: (from) =>
        set((s) => ({
          settings: { ...s.settings, programStart: from ?? todayISO() },
          // Takvim yeniden çapalanınca eski dondurulmuş pencere geçersizdir;
          // geçmiş günler silinmez, kalıcı arşive taşınır.
          planHistory: archivePastDays(s.planHistory, s.frozenPlan, todayISO()),
          frozenPlan: {},
          frozenPlanFrom: "",
        })),
      resetAll: () => {
        const s = get();
        // Arşiv önce alınır: yedek anlık görüntüsü de dün dâhil geçmişi taşısın.
        const planHistory = archivePastDays(s.planHistory, s.frozenPlan, todayISO());
        set({
          backup: snapshot({ ...s, planHistory }),
          topics: seedTopics(),
          // Arşiv kullanıcı verisidir; sıfırlama yalnızca aktif çalışma
          // durumunu temizler, geçmiş kayıtları silmez.
          archivedTopics: s.archivedTopics,
          wrongs: [],
          tytExams: [],
          aytExams: [],
          daily: [],
          carry: [],
          // Yanlışlar ve denemeler silindiğine göre bunlara bağlı analiz/rotasyon
          // işaretleri de temizlenir; aksi hâlde yeni kayıtlar eski işaretlere
          // takılırdı. `backup` sayesinde geri alınabilir.
          analyzedWrongs: {},
          branchMockHistory: {},
          // Takvim bugüne çapalanır; eski dondurulmuş pencere geçersizdir.
          // Geçmiş planlar kullanıcı verisidir: arşive taşınır, silinmez.
          planHistory,
          frozenPlan: {},
          frozenPlanFrom: "",
          lastAiComment: null,
          settings: { ...s.settings, programStart: todayISO(), examDate: EXAM_TARGETS.tyt },
        });
      },
      restoreBackup: () => {
        const s = get();
        const b = s.backup;
        if (!b) return;
        // Pencere temizlenmeden önce arşivlenmemiş geçmiş günler taşınır; yedeğin
        // geçmişi varsa birleştirilir (aynı tarihte snapshot kazanır), yoksa/boşsa
        // yerel arşiv korunur. Diğer alanların geri alma davranışı değişmez.
        const localHistory = archivePastDays(s.planHistory, s.frozenPlan, todayISO());
        // Yedek v1 journal taşıyorsa geri yükleme de v2'ye yükseltir.
        const up = upgradeStateV1ToV2({ migration: b.migration, topics: b.topics });
        const merged = mergeTopicsWithArchive(up.state.topics ?? b.topics, b.archivedTopics ?? []);
        set({
          topics: merged.topics,
          archivedTopics: merged.archivedTopics,
          wrongs: b.wrongs,
          tytExams: b.tytExams,
          aytExams: b.aytExams,
          daily: b.daily,
          settings: sanitizeSettings(b.settings),
          carry: b.carry,
          // Yedek, işaretleri de taşır. Eski (alanı olmayan) bir yedekten
          // dönülüyorsa güvenli varsayılan: boş nesne. Böylece geri yükleme
          // sonrası eski kayıtlardan kalan işaretler yeni duruma sızmaz.
          analyzedWrongs: b.analyzedWrongs ?? {},
          branchMockHistory: b.branchMockHistory ?? {},
          // Journal varsa taşınır (gerekirse v2'ye yükseltilmiş hâliyle).
          migration: up.state.migration,
          // Yedekteki veriyle program yeniden kurulur; eski pencere geçersizdir.
          // Eski (alan taşımayan/boş) yedeklerde geçmiş yoktur: eldeki arşiv korunur.
          planHistory: mergePlanHistory(localHistory, b.planHistory),
          frozenPlan: {},
          frozenPlanFrom: "",
        });
      },

      /**
       * JSON yedeğinden veri yükler. Çağıran yalnızca doğrulanmış
       * (`parseBackup` ok:true) veri geçmelidir.
       *
       * Önce mevcut durum `backup` alanına alınır (sıfırlamadaki ile aynı
       * mekanizma); böylece içe aktarma sonrası "Yedeği geri al" çalışır.
       *
       * Arşiv BİRLEŞTİRİLİR, değiştirilmez: yedekteki arşiv kayıtları mevcut
       * arşivle birleşir. Böylece `archivedTopics` alanı olmayan (veya boş)
       * eski formatlı bir yedek, elde duran arşiv kayıtlarını silmez. Aynı
       * kimlik iki tarafta da varsa mevcut kayıt korunur; kayıt hiçbir alanını
       * yitirmez. Konular da `mergeTopicsWithArchive` ile birleştirilir: aktif
       * liste yalnızca müfredat kimliklerinden üretilir, arşiv aktif listeye
       * karışmaz ve müfredata dönen konu eski verisini geri alır.
       */
      importData: (data) => {
        if (!data || !Array.isArray(data.topics)) {
          return { ok: false, error: "Yedekte konu listesi bulunamadı." };
        }
        const s = get();

        // Journal v1 ise DOĞRULAMADAN ÖNCE v2'ye yükseltilir; aksi hâlde 53
        // gruplu yedek, güncel gruplu müfredatla karşılaştırılıp reddedilirdi.
        // Yükseltmeler idempotenttir; güncel journal'a dokunmaz.
        const up = upgradeStateV1ToV2({ migration: data.migration, topics: data.topics });
        // v2 → v3 → v4 (emekli gruplar) ve satır kimliği göçleri.
        const up3 = upgradeStateV2ToV3(up.state);
        const up4 = upgradeStateV3ToV4(up3.state);
        const remapped = remapRowsV4(
          remapRowsV3({
            topics: up4.state.topics ?? data.topics,
            archivedTopics: data.archivedTopics ?? [],
            daily: data.daily ?? [],
            wrongs: data.wrongs ?? [],
            frozenPlan: s.frozenPlan,
          }),
        );
        const incomingTopics = remapped.topics ?? data.topics;
        const incomingArchive = remapped.archivedTopics ?? [];
        const incomingJournal = up4.state.migration;

        // 0) Curriculum birleştirme tanımı sağlam değilse FAIL-CLOSED:
        //    tespit ve journal doğrulaması yapılamaz → hiçbir import kabul edilmez.
        const checked = checkedMergedGroups();
        if (!checked.ok) {
          return {
            ok: false,
            error:
              `Curriculum birleştirme tanımı eksik veya bozuk (${checked.error}). ` +
              "Güvenlik gereği içe aktarma durduruldu; hiçbir veri değişmedi.",
          };
        }
        const specs = checked.specs;

        // 1) Birleştirme öncesi (30 satırlık) yedek: journal yokken kaynak
        //    satırlar hâlâ ayrı aktif satır olarak duruyorsa import REDDEDİLİR.
        //    Bu kontroller `set()` öncesindedir; reddedilirse hiçbir alan değişmez.
        if (!incomingJournal) {
          const legacy = detectPreMigrationBackup(incomingTopics, incomingArchive, specs);
          if (legacy) {
            return {
              ok: false,
              error:
                legacy.kind === "pre-migration"
                  ? `Bu yedek birleştirme öncesi biçimde (${legacy.label}). ` +
                    "Önce migration betiğini çalıştırın ve üretilen dosyayı içe aktarın."
                  : `Bu yedek journal'sız birleştirilmiş biçimde (${legacy.label}). ` +
                    "Uygulama kendi journal'ını üretmez. Migration betiğini --reconstruct-journal " +
                    "seçeneğiyle çalıştırıp üretilen dosyayı içe aktarın.",
            };
          }
        }

        // 2) Journal ↔ veri tutarlılığı. Uyuşmazlıkta HİÇBİR state değişmez.
        if (incomingJournal) {
          const err = validateMigrationJournal(incomingJournal, incomingTopics, incomingArchive, specs);
          if (err) return { ok: false, error: `Migration journal tutarsız: ${err}.` };
        }

        // 3) Arşiv çakışması: aynı kimlik farklı içerikle gelirse sessiz seçim
        //    yapılmaz (ne dosya ne mevcut state kazanır) — import reddedilir.
        const conflict = findArchiveConflict(incomingArchive, s.archivedTopics);
        if (conflict) return { ok: false, error: conflict };

        // Aynı kimlikte içerik EŞİTSE tek kayıt kalır (yukarıdaki kontrol farklı
        // içeriği zaten reddetti). Mevcut arşiv sona eklenir.
        const archived = [...incomingArchive, ...s.archivedTopics];
        const merged = mergeTopicsWithArchive(incomingTopics, archived);
        // Plan etkileyen ayarlar değişmediyse dondurulmuş pencere KORUNUR:
        // salt veri geri yükleme takvimi yeniden kurup görevleri kaydırmaz.
        // Ayarlar farklıysa eski davranış: pencere ve çıpa birlikte temizlenir.
        const nextSettings = sanitizeSettings(data.settings);
        const sameSetting = (k: keyof ScheduleSettings) => {
          const a = s.settings[k];
          const b = nextSettings[k];
          if (Array.isArray(a) && Array.isArray(b)) {
            return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
          }
          return JSON.stringify(a) === JSON.stringify(b);
        };
        const settingsSame = planAffectingKeys.every(sameSetting);
        // Korunan penceredeki her konu görevi içe aktarılan aktif listede
        // bulunmalı; aksi hâlde tıklanamayan/bayat görev kalır → pencere
        // temizlenir. Deneme/yanlış analizi gibi sentetik görevler muaftır.
        const known = new Set(merged.topics.map((t) => `${t.exam}|${t.subject}|${t.topic}`));
        const topicKind = (k: string) => k === "Konu anlatımı" || k === "Soru çözümü" || k === "Tekrar";
        // Ana konu adı değişen görevler (v4) yeni anahtara çekilmiş hâliyle denetlenir.
        const currentPlan = remapped.frozenPlan ?? s.frozenPlan;
        const planIntact = Object.values(currentPlan).every((day) =>
          (day?.slots ?? []).every(
            (slot) =>
              slot.life ||
              !slot.topic ||
              !topicKind(slot.kind) ||
              known.has(`${slot.exam}|${slot.subject}|${slot.topic}`),
          ),
        );
        const keepPlan = settingsSame && planIntact;
        set({
          backup: snapshot(s),
          topics: merged.topics,
          archivedTopics: merged.archivedTopics,
          wrongs: remapped.wrongs ?? data.wrongs ?? [],
          tytExams: data.tytExams ?? [],
          aytExams: data.aytExams ?? [],
          daily: remapped.daily ?? [],
          watchedVideos: data.watchedVideos ?? {},
          settings: nextSettings,
          carry: data.carry ?? [],
          // Eski sürüm yedeklerinde bu alanlar yoktur; güvenli varsayılan boş
          // nesnedir. Yedekte varsa aynen geri yüklenir, yoksa eski işaretler
          // taşınmaz (yeni yedek üzerine eski durum sızmaz).
          analyzedWrongs: data.analyzedWrongs ?? {},
          branchMockHistory: data.branchMockHistory ?? {},
          // Önce MEVCUT penceredeki arşivlenmemiş geçmiş günler taşınır; aksi
          // hâlde `keepPlan=false` ile pencere temizlenirken kaybolurlardı.
          // Sonra yedeğin geçmişi birleştirilir (aynı tarihte yedek kazanır).
          // Alan yoksa/boşsa yerel geçmiş aynen korunur.
          planHistory: mergePlanHistory(
            archivePastDays(s.planHistory, currentPlan, todayISO()),
            data.planHistory,
          ),
          // Pencere yalnız ayarlar değiştiğinde veya plandaki bir konu yeni
          // veride yoksa geçersizdir (bkz. `keepPlan`).
          frozenPlan: keepPlan ? currentPlan : {},
          frozenPlanFrom: keepPlan ? s.frozenPlanFrom : "",
          // Journal dosyadan taşınır (gerekirse v2'ye yükseltilmiş hâliyle).
          migration: incomingJournal,
        });
        return { ok: true };
      },
      setAiComment: (text) => set({ lastAiComment: { at: new Date().toISOString(), text } }),
    }),
    {
      name: "netdefter-yks-v1",
      version: PERSIST_VERSION,
      skipHydration: true,
      // Eski kayıtlardaki `programStart: "2026-11-01"` değerini yeni takvime
      // taşır; kullanıcının elle girdiği tarihlere dokunmaz (bkz. fonksiyon).
      migrate: migratePersistedState,
      // `merge` sınav tarihini bellekte sabitler ama Zustand hidrasyon sırasında
      // diske geri YAZMAZ; bu yüzden bozuk ham kayıt (örn. 1999) diskte kalırdı.
      // `merge` onarım gerektiğini aşağıdaki bayrağa yazar; bu geri çağrı yalnızca
      // gerektiğinde (tek seferlik) düzeltilmiş değeri diske yazar.
      onRehydrateStorage: () => (state) => {
        const needsRepair = hydrateExamDateRepair;
        hydrateExamDateRepair = false;
        if (needsRepair && state) {
          useAppStore.setState((s) => ({
            settings: { ...s.settings, examDate: EXAM_TARGETS.tyt },
          }));
        }
        // Journal v1→v2 yükseltmesi `merge` içinde bellekte yapılır; Zustand
        // hidrasyonda diske yazmadığı için burada tek seferlik yazılır.
        const needsV2Write = hydrateV2Write;
        hydrateV2Write = false;
        if (needsV2Write && state) {
          useAppStore.setState((s) => ({
            topics: s.topics,
            archivedTopics: s.archivedTopics,
            daily: s.daily,
            migration: s.migration,
          }));
        }
      },
      partialize: (s) => ({
        topics: s.topics,
        archivedTopics: s.archivedTopics,
        wrongs: s.wrongs,
        tytExams: s.tytExams,
        aytExams: s.aytExams,
        daily: s.daily,
        settings: s.settings,
        carry: s.carry,
        analyzedWrongs: s.analyzedWrongs,
        branchMockHistory: s.branchMockHistory,
        migration: s.migration,
        frozenPlan: s.frozenPlan,
        frozenPlanFrom: s.frozenPlanFrom,
        planHistory: s.planHistory,
        backup: s.backup,
        lastAiComment: s.lastAiComment,
        watchedVideos: s.watchedVideos,
      }),
      merge: (persisted, current) => {
        const p =
          (persisted as Partial<
            Pick<
              AppState,
              | "topics"
              | "archivedTopics"
              | "wrongs"
              | "tytExams"
              | "aytExams"
              | "daily"
              | "settings"
              | "carry"
              | "analyzedWrongs"
              | "branchMockHistory"
              | "migration"
              | "frozenPlan"
              | "frozenPlanFrom"
              | "planHistory"
              | "backup"
              | "lastAiComment"
              | "watchedVideos"
            >
          >) ?? {};
        // Eski yedeklerde `archivedTopics` yoktur; boş arşivle güvenle devam edilir.
        // Journal v1 ise ÖNCE v2'ye yükseltilir: onarım hem aktif hem arşivden
        // dönen kayda uygulanmalı ve `migration` v2 olarak yazılmalıdır.
        const upgraded = upgradeStateV1ToV2({ migration: p.migration, topics: p.topics ?? [] });
        // v2 → v3 → v4: emekli birleştirme grupları düşürülür (idempotent).
        const up3 = upgradeStateV2ToV3(upgraded.state);
        const up4 = upgradeStateV3ToV4(up3.state);
        // Satır kimliği göçleri: adı değişen, bölünen ve birleşen satırların
        // verisi yeni satırlara taşınır; ana konu anahtarı değişen başvurular
        // (günlük, yanlış, donmuş plan) yeni anahtara çekilir.
        const remapped = remapRowsV4(
          remapRowsV3({
            topics: up4.state.topics ?? [],
            archivedTopics: p.archivedTopics ?? [],
            daily: p.daily ?? [],
            wrongs: p.wrongs ?? [],
            frozenPlan: p.frozenPlan ?? {},
          }),
        );
        const needsRowRemap =
          (p.topics ?? []).some(
            (t) => !!ROW_REMAP_V3[t.id] || !!ROW_REMAP_V4[t.id] || DISSOLVED_ROWS_V3.includes(t.id),
          ) ||
          (p.daily ?? []).some(
            (d) =>
              (!!d.topicId && (!!ROW_REMAP_V3[d.topicId] || !!ROW_REMAP_V4[d.topicId])) ||
              TOPIC_REMAP_V4[`AYT|${d.subject}|${d.topic}`] !== undefined ||
              (d.topicRefs ?? []).some((r) => !!TOPIC_REMAP_V4[r]),
          );
        hydrateV2Write = upgraded.upgraded || up3.upgraded || up4.upgraded || needsRowRemap;
        const merged = mergeTopicsWithArchive(remapped.topics ?? [], remapped.archivedTopics ?? []);
        // Ham kayıtta tarih VARSA ve hedeften farklıysa onarım gerekir. Alan hiç
        // yoksa ya da `settings` yoksa yazma yapılmaz (eksik alan zaten
        // `sanitizeSettings` ile bellekte tamamlanır; diskte kalması zararsızdır).
        const rawSettings = p.settings as { examDate?: unknown } | undefined;
        hydrateExamDateRepair =
          !!rawSettings &&
          rawSettings.examDate !== undefined &&
          rawSettings.examDate !== EXAM_TARGETS.tyt;
        return {
          ...current,
          ...p,
          topics: merged.topics,
          archivedTopics: merged.archivedTopics,
          daily: remapped.daily ?? [],
          watchedVideos: p.watchedVideos ?? {},
          settings: sanitizeSettings(p.settings),
          carry: p.carry ?? [],
          analyzedWrongs: p.analyzedWrongs ?? {},
          branchMockHistory: p.branchMockHistory ?? {},
          wrongs: remapped.wrongs ?? [],
          migration: up4.state.migration,
          // Eski kayıtlarda `frozenPlan` yoktur; boş pencere güvenlidir ve
          // uygulama açılışında `ensurePlan` ile doldurulur.
          frozenPlan: remapped.frozenPlan ?? p.frozenPlan ?? {},
          frozenPlanFrom: p.frozenPlanFrom ?? "",
          // Eski persist kayıtlarında alan yoktur; boş geçmiş güvenlidir ve
          // `ensurePlan` ilk açılışta son 7 günü buraya taşır.
          planHistory: sanitizePlanHistory(p.planHistory),
          backup: p.backup ?? null,
        };
      },
    },
  ),
);
