/**
 * v1 durumu üreteci — testler için.
 *
 * Gerçek kullanıcı verisi YERİNE kullanılır: 219 satırlık eski müfredat,
 * 53 gruplu v1 journal ve 83 kayıtlık arşiv (9'u yeni müfredatta geri döner).
 * Böylece v1→v2 geçişi gerçek şekille, kişisel veri olmadan test edilir.
 */
import oldCurriculum from "./curriculum-v1.json";
import type { MigrationGroupRecord, MigrationState, TopicRow } from "@/lib/types";

type OldRow = { exam: string; subject: string; topic: string; subtopic: string; mergedFrom?: string[] };

export const INORGANIC_ID =
  "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)";

export function rowId(r: OldRow): string {
  return `${r.exam}|${r.subject}|${r.topic}|${r.subtopic}`;
}

/** 219 eski satır; İnorganik kaydı birleştirme sonrası durumu taşır. */
export function v1Topics(): TopicRow[] {
  return (oldCurriculum as OldRow[]).map((r) => {
    const id = rowId(r);
    const merged = id === INORGANIC_ID;
    return {
      id,
      exam: r.exam as TopicRow["exam"],
      subject: r.subject,
      topic: r.topic,
      subtopic: r.subtopic,
      status: merged ? "Çalışıyorum" : "Başlamadım",
      total: null,
      correct: null,
      wrong: null,
      lastStudy: merged ? "2026-12-04" : "",
      reviewDate: merged ? "2026-12-05" : "",
      source: "",
      note: "",
      ...(r.mergedFrom ? { mergedFrom: [...r.mergedFrom] } : {}),
    } as TopicRow;
  });
}

/** 53 gruplu v1 journal — müfredattaki `mergedFrom` kayıtlarından üretilir. */
export function v1Journal(): MigrationState {
  const groups: Record<string, MigrationGroupRecord> = {};
  for (const r of oldCurriculum as OldRow[]) {
    if (!r.mergedFrom?.length) continue;
    const id = rowId(r);
    const prefix = `${r.exam}|${r.subject}|${r.topic}|`;
    const sourceIds = r.mergedFrom.map((s) => `${prefix}${s}`);
    const merged = id === INORGANIC_ID;
    groups[id] = {
      migrationVersion: 1,
      canonicalId: id,
      sourceIds,
      mergedFrom: [...r.mergedFrom],
      archivedIds: sourceIds.slice(1),
      dailyRemapped: 0,
      result: {
        status: merged ? "Çalışıyorum" : "Başlamadım",
        total: null,
        correct: null,
        wrong: null,
        lastStudy: merged ? "2026-12-04" : "",
        reviewDate: merged ? "2026-12-05" : "",
        reviewSource: "auto",
      },
      deferredAuto: [],
      appliedAt: "2026-12-08T10:33:00.000Z",
      reconstructed: false,
    };
  }
  return { migrationVersion: 1, groups };
}

/**
 * 83 kayıtlık arşiv — gerçek dağılımın aynısı.
 *
 * 53 grubun kanonik olmayan kaynakları toplam 83 tanedir (136 − 53).
 * Bunlardan 9'u yeni müfredatta geri döner, 74'ü arşivde kalır.
 */
export function v1Archive(): TopicRow[] {
  const rows: TopicRow[] = [];
  for (const [id, rec] of Object.entries(v1Journal().groups)) {
    const prefix = id.slice(0, id.lastIndexOf("|") + 1);
    for (const sub of rec.mergedFrom.slice(1)) {
      rows.push({
        id: `${prefix}${sub}`,
        exam: id.split("|")[0] as TopicRow["exam"],
        subject: id.split("|")[1],
        topic: id.split("|")[2],
        subtopic: sub,
        status: "Başlamadım",
        total: null,
        correct: null,
        wrong: null,
        lastStudy: "",
        reviewDate: "",
        source: "",
        note: "",
      });
    }
  }
  return rows;
}

/** Persist zarfı için hazır v1 durumu. */
export function v1State() {
  return {
    topics: v1Topics(),
    archivedTopics: v1Archive(),
    migration: v1Journal(),
    wrongs: [],
    tytExams: [],
    aytExams: [],
    daily: [],
    carry: [],
    analyzedWrongs: {},
    branchMockHistory: {},
    frozenPlan: {},
    frozenPlanFrom: "",
    backup: null,
    lastAiComment: null,
  };
}
