import { aggregateTopicCounts, netOf, n, sanitizeCounts, topicCounts } from "@/lib/calc";
import type { TopicRow, TytExam, AytExam, DailyRow, Status } from "@/lib/types";
import { AYT_SUBJECTS, TYT_SUBJECTS } from "@/lib/types";

/** Tek satırın ham soru sayılarını güvenli aralığa indirger. */
function safeCounts(t: Pick<TopicRow, "total" | "correct" | "wrong">) {
  return sanitizeCounts(t.total, t.correct, t.wrong);
}

export function topicDerived(t: TopicRow) {
  const c = topicCounts(t);
  return { blank: c.blank, net: c.net, pct: c.success };
}

export function examBlock(topics: TopicRow[], exam: "TYT" | "AYT") {
  const rows = topics.filter((t) => t.exam === exam);
  const count = (s: Status) => rows.filter((t) => t.status === s).length;
  const safe = rows.map(safeCounts);
  const totalQ = safe.reduce((a, c) => a + n(c.total), 0);
  const correct = safe.reduce((a, c) => a + n(c.correct), 0);
  const wrong = safe.reduce((a, c) => a + n(c.wrong), 0);
  // Ham sayaçlar toplanır; türetilmiş değerler ortak toplayıcıdan gelir:
  // soru verisi olan bir satırda doğru bilinmiyorsa başarı/net/boş null kalır.
  const agg = aggregateTopicCounts(rows);
  const done = count("Bitti");
  return {
    total: rows.length,
    done,
    studying: count("Çalışıyorum"),
    notStarted: count("Başlamadım"),
    review: count("Tekrar Gerekli"),
    progress: rows.length ? done / rows.length : 0,
    totalQ,
    correct,
    wrong,
    blank: agg.blank,
    net: agg.net,
    success: agg.success,
  };
}

export function subjectProgress(topics: TopicRow[]) {
  const list: { exam: "TYT" | "AYT"; subject: string; total: number; done: number; progress: number; success: number | null }[] = [];
  const push = (exam: "TYT" | "AYT", subjects: readonly string[]) => {
    for (const subject of subjects) {
      const rows = topics.filter((t) => t.exam === exam && t.subject === subject);
      const done = rows.filter((t) => t.status === "Bitti").length;
      // Konu bitirme oranı ham veriye dayanır; yalnız başarı ortak kurala bağlı.
      const success = aggregateTopicCounts(rows).success;
      list.push({
        exam,
        subject,
        total: rows.length,
        done,
        progress: rows.length ? done / rows.length : 0,
        success,
      });
    }
  };
  push("TYT", TYT_SUBJECTS);
  push("AYT", AYT_SUBJECTS);
  return list;
}

export function topicAggregates(topics: TopicRow[]) {
  const groups = new Map<string, { exam: "TYT" | "AYT"; subject: string; topic: string; rows: TopicRow[] }>();
  for (const t of topics) {
    const key = `${t.exam}|${t.subject}|${t.topic}`;
    const g = groups.get(key) ?? { exam: t.exam, subject: t.subject, topic: t.topic, rows: [] };
    g.rows.push(t);
    groups.set(key, g);
  }
  return [...groups.values()].map(({ exam, subject, topic, rows }) => {
    const agg = aggregateTopicCounts(rows);
    return {
      exam,
      subject,
      topic,
      total: agg.total,
      correct: agg.correct,
      wrong: agg.wrong,
      blank: agg.blank,
      net: agg.net,
      success: agg.success,
    };
  });
}

export function tytNets(e: TytExam) {
  const tur = e.turD == null && e.turY == null ? null : netOf(e.turD, e.turY);
  const mat = e.matD == null && e.matY == null ? null : netOf(e.matD, e.matY);
  const sos = e.sosD == null && e.sosY == null ? null : netOf(e.sosD, e.sosY);
  const fen = e.fenD == null && e.fenY == null ? null : netOf(e.fenD, e.fenY);
  const total =
    tur == null && mat == null && sos == null && fen == null
      ? null
      : n(tur) + n(mat) + n(sos) + n(fen);
  return { tur, mat, sos, fen, total };
}

export function aytNets(e: AytExam) {
  const mat = e.matD == null && e.matY == null ? null : netOf(e.matD, e.matY);
  const fiz = e.fizD == null && e.fizY == null ? null : netOf(e.fizD, e.fizY);
  const kim = e.kimD == null && e.kimY == null ? null : netOf(e.kimD, e.kimY);
  const bio = e.bioD == null && e.bioY == null ? null : netOf(e.bioD, e.bioY);
  const total =
    mat == null && fiz == null && kim == null && bio == null
      ? null
      : n(mat) + n(fiz) + n(kim) + n(bio);
  return { mat, fiz, kim, bio, total };
}

/**
 * Günlük kayıttaki doğru sayısı. `correct` girilmemişse yalnız `wrong` ile
 * tutarlı biçimde türetilebiliyorsa (`questions >= wrong`) hesaplanır; aksi
 * hâlde `null` döner — "başarı bilinmiyor", "0 doğru" değildir.
 */
export function dailyCorrect(row: Pick<DailyRow, "questions" | "correct" | "wrong">): number | null {
  if (row.correct != null) return Math.max(0, n(row.correct));
  if (row.wrong == null) return null;
  const q = n(row.questions);
  const w = n(row.wrong);
  if (q <= 0 || w < 0 || w > q) return null;
  return q - w;
}

export function dailyTotals(rows: DailyRow[], fromISO: string, toISO: string) {
  const slice = rows.filter((r) => r.date >= fromISO && r.date <= toISO);
  return {
    minutes: slice.reduce((a, r) => a + n(r.minutes), 0),
    questions: slice.reduce((a, r) => a + n(r.questions), 0),
    // Başarısı bilinmeyen satır nete katılmaz (eksik veri = başarısızlık değil).
    net: slice.reduce((a, r) => {
      const correct = dailyCorrect(r);
      return correct == null ? a : a + n(netOf(correct, r.wrong));
    }, 0),
    count: slice.length,
  };
}
