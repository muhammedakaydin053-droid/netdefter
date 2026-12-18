import { Fragment, useMemo, useState } from "react";
import { topicLabel } from "@/lib/topic-label";
import { createFileRoute } from "@tanstack/react-router";
import { Input } from "@/components/ui/input";
import { IntNumInput } from "@/components/ui/int-input";
import { HealthBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SessionDialog } from "@/components/session-dialog";
import { UnlockDialog } from "@/components/unlock-dialog";
import { useAppStore } from "@/lib/store";
import { topicDerived } from "@/lib/stats";
import { aggregateTopicCounts, countsIssue, topicCountsRule, type TopicCountField } from "@/lib/calc";
import { topicCountLabel } from "@/lib/field-labels";
import { topicLocked } from "@/lib/sessions";
import { practiceRowsByKey, topicHealth } from "@/lib/smart/engine";
import { explainStage, learningStage, STAGE_LABEL } from "@/lib/smart/progress";
import { formatNet, formatPct, todayISO } from "@/lib/utils";
import { AYT_SUBJECTS, STATUSES, TYT_SUBJECTS, type Status, type TopicRow } from "@/lib/types";
import { VIDEOS, manifestStats, type VideoEntry } from "@/lib/videos";
import { ChevronRight, Lock, Plus } from "lucide-react";

export const Route = createFileRoute("/konular")({ component: KonularPage });

/** Satır kimliği → videolar; manifest bir kez indekslenir. */
const VIDEOS_BY_ROW = new Map<string, VideoEntry[]>();
for (const v of VIDEOS) {
  // Savunmacı: bir girdinin rowIds'i hatalı biçimde kendini tekrar etse de
  // aynı satırda aynı video bir kez listelenir (sözleşme: videos.test.ts).
  for (const id of new Set(v.rowIds)) {
    const list = VIDEOS_BY_ROW.get(id);
    if (list) list.push(v);
    else VIDEOS_BY_ROW.set(id, [v]);
  }
}

const MANIFEST = manifestStats();
const UNMATCHED = VIDEOS.filter((v) => v.type === "unmatched");

const VIDEO_MARK: Record<VideoEntry["type"], string> = {
  direct: "",
  shared: "",
  partial: " (kısmen)",
  inside: " (satır içinde)",
  umbrella: " (şemsiye başlık)",
  unmatched: "",
  topic: "",
};

/** Ana konu düzeyindeki videolar (`sınav|ders|konu` → video listesi). */
const TOPIC_VIDEOS = new Map<string, VideoEntry[]>();
for (const v of VIDEOS) {
  if (v.type !== "topic" || !v.topicKey) continue;
  const list = TOPIC_VIDEOS.get(v.topicKey);
  if (list) list.push(v);
  else TOPIC_VIDEOS.set(v.topicKey, [v]);
}

/**
 * Tek video satırı — izlenme durumu video KİMLİĞİNE bağlıdır.
 *
 * Aynı video birden fazla satırda görünse de tek kayıt olduğu için bütün
 * görünümler aynı durumu gösterir. Konu takibi alanlarına dokunmaz.
 */
function VideoChip({ video }: { video: VideoEntry }) {
  const watchedAt = useAppStore((s) => s.watchedVideos[video.id]);
  const toggleVideoWatched = useAppStore((s) => s.toggleVideoWatched);
  const watched = !!watchedAt;
  return (
    <label
      className="flex cursor-pointer items-center gap-1"
      data-testid="video-item"
      data-video-id={video.id}
      data-watched={watched ? "1" : "0"}
      title={watched ? `${video.note || video.sourceTitle} — izlendi (${watchedAt})` : video.note || video.sourceTitle}
    >
      <input
        type="checkbox"
        className="size-3 shrink-0 accent-emerald-600"
        checked={watched}
        aria-label={`${video.sourceTitle} izlendi`}
        onChange={() => toggleVideoWatched(video.id)}
      />
      <span className={watched ? "text-subtle line-through opacity-60" : undefined}>
        <span className="text-subtle">▶</span> {video.sourceTitle}
        {VIDEO_MARK[video.type]}
      </span>
    </label>
  );
}

function KonularPage() {
  const topics = useAppStore((s) => s.topics);
  const archivedTopics = useAppStore((s) => s.archivedTopics);
  const daily = useAppStore((s) => s.daily);
  // Trend kayıtları konu kimliğine göre bir kez çözümlenir (motor ile aynı kaynak).
  const trendByKey = useMemo(() => practiceRowsByKey(topics, daily), [topics, daily]);
  const updateTopic = useAppStore((s) => s.updateTopic);
  const unlockTopic = useAppStore((s) => s.unlockTopic);
  const [exam, setExam] = useState<"Hepsi" | "TYT" | "AYT">("Hepsi");
  const [subject, setSubject] = useState("Hepsi");
  const [status, setStatus] = useState<"Hepsi" | Status>("Hepsi");
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sessionTopic, setSessionTopic] = useState<TopicRow | null>(null);
  const [unlockTopic_, setUnlockTopic_] = useState<TopicRow | null>(null);

  // Kilitli konular (bağlı oturumu olanlar) tek geçişte hesaplanır.
  const lockedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of topics) {
      if (topicLocked(t.id, daily, topics, archivedTopics)) ids.add(t.id);
    }
    return ids;
  }, [topics, daily, archivedTopics]);

  const lockedCountOf = (id: string) =>
    daily.filter((d) => d.topicId === id && lockedIds.has(id)).length;

  /**
   * Alanlar arası kural: reddedilen giriş store'a HİÇ gönderilmez (sessiz
   * kırpma yok). `IntNumInput` kuralı commit anında çalıştırır, nedenini alan
   * altında gösterir ve değer düzelince hata kendiliğinden kalkar.
   */
  const countsGuard = (t: TopicRow, field: TopicCountField) => (v: number | null) =>
    topicCountsRule({ total: t.total, correct: t.correct, wrong: t.wrong, [field]: v }, field);

  const subjects =
    exam === "AYT"
      ? AYT_SUBJECTS
      : exam === "TYT"
        ? TYT_SUBJECTS
        : [...TYT_SUBJECTS, ...AYT_SUBJECTS.filter((s) => !(TYT_SUBJECTS as readonly string[]).includes(s))];

  const rows = useMemo(() => {
    const query = q.trim().toLocaleLowerCase("tr");
    return topics.filter((t) => {
      if (exam !== "Hepsi" && t.exam !== exam) return false;
      if (subject !== "Hepsi" && t.subject !== subject) return false;
      if (status !== "Hepsi" && t.status !== status) return false;
      if (!query) return true;
      return `${t.topic} ${t.subtopic} ${t.subject}`.toLocaleLowerCase("tr").includes(query);
    });
  }, [topics, exam, subject, status, q]);

  /** Ana konu → alt konu grupları; toplamlar alt konulardan türetilir. */
  const groups = useMemo(() => {
    const map = new Map<string, TopicRow[]>();
    for (const t of rows) {
      const key = `${t.exam}|${t.subject}|${t.topic}`;
      const list = map.get(key);
      if (list) list.push(t);
      else map.set(key, [t]);
    }
    return [...map.entries()].map(([key, items]) => {
      const videoIds = new Set<string>();
      for (const t of items) for (const v of VIDEOS_BY_ROW.get(t.id) ?? []) videoIds.add(v.id);
      return { key, items, agg: aggregateTopicCounts(items), videoCount: videoIds.size };
    });
  }, [rows]);

  /** Filtre öncesi alt konu sayısı — başlıkta "3/10 alt konu" için. */
  const fullCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of topics) {
      const key = `${t.exam}|${t.subject}|${t.topic}`;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
    return m;
  }, [topics]);

  const searching = q.trim().length > 0;
  const isOpen = (key: string) => searching || expanded.has(key);
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allOpen = groups.length > 0 && groups.every((g) => expanded.has(g.key));
  const toggleAll = () =>
    setExpanded(allOpen ? new Set() : new Set(groups.map((g) => g.key)));

  const renderRow = (t: TopicRow) => {
    const d = topicDerived(t);
    const issue = countsIssue(t.total, t.correct, t.wrong);
    // "Öğrenildi" bir konu yine de tekrar isteyebilir; bu bilgi ayrı
    // gösterilir ki öğrenme aşaması ile karışmasın.
    const repeatDue = !!t.reviewDate && t.reviewDate <= todayISO();
    const videos = VIDEOS_BY_ROW.get(t.id) ?? [];
    return (
      <Fragment key={t.id}>
        <tr className="border-t border-border odd:bg-bg-elevated" data-testid="subtopic-row" data-row-id={t.id}>
          <td className="px-2 py-1.5 text-xs text-muted">{t.exam}</td>
          <td className="px-2 py-1.5">{t.subject}</td>
          <td className="px-2 py-1.5 font-medium">{topicLabel(t)}</td>
          <td className="px-2 py-1.5 text-muted">{t.subtopic}</td>
          <td className="px-2 py-1.5">
            <select
              className="h-8 rounded-[var(--radius-xs)] border border-border bg-surface px-1 text-xs"
              value={t.status}
              onChange={(e) => updateTopic(t.id, { status: e.target.value as Status })}
            >
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <div className="mt-1">
              <StatusBadge status={t.status} />
            </div>
          </td>
          <td className="px-2 py-1.5 text-xs">
            {(() => {
              const stage = learningStage(t);
              const ex = explainStage(t);
              return (
                <span
                  title={`${ex.summary}${ex.missing.length ? " — Eksik: " + ex.missing.join("; ") : ""}`}
                  className={
                    stage === "ogrenildi"
                      ? "font-medium text-emerald-600"
                      : stage === "tekrar-gerekli"
                        ? "text-amber-600"
                        : "text-muted"
                  }
                >
                  {STAGE_LABEL[stage]}
                  {ex.invalid ? (
                    <span className="ml-1 text-red-600" title={ex.summary}>
                      ⚠ geçersiz veri
                    </span>
                  ) : ex.completed && ex.enoughSuccess && !ex.enoughQuestions ? (
                    <span className="ml-1 text-amber-600" title={ex.summary}>
                      (soru verisi yetersiz)
                    </span>
                  ) : null}
                  {repeatDue ? (
                    <span className="ml-1 text-sky-600" title="Tekrar tarihi geldi">
                      ↻ tekrar zamanı
                    </span>
                  ) : null}
                </span>
              );
            })()}
          </td>
          <td className="px-2 py-1.5">
            <HealthBadge
              health={topicHealth(
                { total: t.total, correct: t.correct, wrong: t.wrong, lastStudy: t.lastStudy, status: t.status, topic: t.topic },
                daily,
                undefined,
                trendByKey.get(`${t.exam}|${t.subject}|${t.topic}`) ?? [],
              )}
            />
          </td>
          <td className="w-20 px-1 py-1.5">
            <IntNumInput
              value={t.total}
              label={topicCountLabel(t, "total")}
              invalid={issue != null}
              title={issue ?? undefined}
              validate={countsGuard(t, "total")}
              disabled={lockedIds.has(t.id)}
              className="h-8 text-xs"
              onChange={(v) => updateTopic(t.id, { total: v })}
            />
          </td>
          <td className="w-16 px-1 py-1.5">
            <IntNumInput
              value={t.correct}
              limit={t.total != null && t.total > 0 ? t.total : undefined}
              label={topicCountLabel(t, "correct")}
              invalid={issue != null}
              title={issue ?? undefined}
              validate={countsGuard(t, "correct")}
              disabled={lockedIds.has(t.id)}
              className="h-8 text-xs"
              onChange={(v) => updateTopic(t.id, { correct: v })}
            />
          </td>
          <td className="w-16 px-1 py-1.5">
            <IntNumInput
              value={t.wrong}
              limit={t.total != null && t.total > 0 ? t.total : undefined}
              label={topicCountLabel(t, "wrong")}
              invalid={issue != null}
              title={issue ?? undefined}
              validate={countsGuard(t, "wrong")}
              disabled={lockedIds.has(t.id)}
              className="h-8 text-xs"
              onChange={(v) => updateTopic(t.id, { wrong: v })}
            />
          </td>
          <td className="w-16 px-1 py-1.5">
            <IntNumInput
              value={d.blank}
              label="Boş"
              title={
                t.correct == null || t.wrong == null
                  ? "Boş girmek için önce doğru ve yanlış sayılarını gir."
                  : "Boş = Toplam − Doğru − Yanlış. Değiştirince soru sayısı buna göre ayarlanır."
              }
              disabled={lockedIds.has(t.id) || t.correct == null || t.wrong == null}
              className="h-8 text-xs"
              onChange={(v) =>
                updateTopic(t.id, { total: (t.correct ?? 0) + (t.wrong ?? 0) + (v ?? 0) })
              }
            />
          </td>
          <td className="px-2 py-1.5 font-medium tabular-nums">{formatNet(d.net)}</td>
          <td className="px-2 py-1.5 tabular-nums">{formatPct(d.pct)}</td>
          <td className="px-1 py-1.5">
            <input
              type="date"
              className={dateCls}
              value={t.lastStudy}
              onChange={(e) => updateTopic(t.id, { lastStudy: e.target.value })}
            />
          </td>
          <td className="px-1 py-1.5">
            <div className="flex items-center gap-1">
              <input
                type="date"
                className={dateCls}
                value={t.reviewDate}
                onChange={(e) => updateTopic(t.id, { reviewDate: e.target.value })}
              />
              {t.reviewSource === "manual" ? (
                <button
                  type="button"
                  className="rounded-[var(--radius-xs)] border border-amber-300 bg-amber-50 px-1 py-0.5 text-[10px] font-medium text-amber-700"
                  title="Manuel tarih: otomatik SRS hesabı bu tarihi ezmez. Otomatiğe dönmek için tıkla."
                  onClick={() => updateTopic(t.id, { reviewSource: "auto" })}
                >
                  Manuel
                </button>
              ) : (
                <span
                  className="rounded-[var(--radius-xs)] border border-border px-1 py-0.5 text-[10px] text-muted"
                  title={
                    t.reviewSource === "auto"
                      ? "Otomatik SRS tarihi (1 → 3 → 7 → 14 → 30 → 45 gün). Tarihi elle değiştirirsen manuel olur."
                      : "Kaynak kayıtlı değil (eski kayıt): varsayılan otomatik davranır."
                  }
                >
                  {t.reviewSource === "auto" ? "Oto" : "Oto*"}
                </span>
              )}
            </div>
          </td>
          <td className="px-1 py-1.5">
            <input
              className="h-8 w-28 rounded-[var(--radius-xs)] border border-border bg-surface px-2 text-xs"
              value={t.source}
              onChange={(e) => updateTopic(t.id, { source: e.target.value })}
            />
          </td>
          <td className="px-1 py-1.5">
            <div className="flex items-center gap-1">
              <Button size="sm" variant="secondary" title="Çalışma ekle" onClick={() => setSessionTopic(t)}>
                <Plus className="size-3.5" />
                Çalışma
              </Button>
              {lockedIds.has(t.id) && (
                <Button
                  size="sm"
                  variant="ghost"
                  title={`Kilitli: ${lockedCountOf(t.id)} bağlı oturum. Kümülatif düzenlenemez.`}
                  onClick={() => setUnlockTopic_(t)}
                >
                  <Lock className="size-3.5" />
                  Kilitli
                </Button>
              )}
              {issue != null && !lockedIds.has(t.id) && (
                <Button
                  size="sm"
                  variant="ghost"
                  title={`Geçersiz soru verisi: ${issue}. Soru/doğru/yanlış alanlarını birlikte temizler.`}
                  onClick={() => updateTopic(t.id, { total: null, correct: null, wrong: null })}
                >
                  Sıfırla
                </Button>
              )}
            </div>
          </td>
        </tr>
        {videos.length > 0 && (
          <tr className="border-t border-border/40 bg-surface" data-testid="video-strip" data-row-id={t.id}>
            <td colSpan={17} className="px-3 pb-1.5 pt-1">
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                {videos.map((v) => (
                  <li key={v.id}>
                    <VideoChip video={v} />
                  </li>
                ))}
              </ul>
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="mt-1 text-3xl font-semibold">Konu takibi</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          2026 MEB/ÖSYM müfredatı hazır. Sadece durum, soru sayıları ve tarihleri gir — net, boş ve başarı otomatik.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={sel}
          value={exam}
          onChange={(e) => {
            setExam(e.target.value as typeof exam);
            setSubject("Hepsi");
          }}
        >
          <option>Hepsi</option>
          <option>TYT</option>
          <option>AYT</option>
        </select>
        <select className={sel} value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option>Hepsi</option>
          {subjects.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className={sel} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option>Hepsi</option>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <Input className="max-w-xs" placeholder="Konu ara" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button
          size="sm"
          variant="ghost"
          onClick={toggleAll}
          disabled={searching}
          title="Arama sırasında tüm gruplar açıktır"
        >
          {allOpen ? "Tümünü kapat" : "Tümünü aç"}
        </Button>
        <span className="self-center text-xs text-muted tabular-nums" data-testid="group-count">
          {groups.length} ana konu · {rows.length} alt konu
        </span>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface shadow-[var(--shadow-soft)]">
        <table className="min-w-[1100px] w-full text-left text-sm">
          <thead className="bg-ink text-primary-fg">
            <tr className="text-xs">
              {["Sınav", "Ders", "Konu", "Alt konu", "Durum", "Aşama", "Akıllı", "Soru", "D", "Y", "Boş", "Net", "Başarı", "Son çalışma", "Tekrar", "Kaynak", "Çalışma"].map((h) => (
                <th key={h} className="px-2 py-2.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => {
            const first = g.items[0];
            const open = isOpen(g.key);
            const full = fullCount.get(g.key) ?? g.items.length;
            return (
              <tbody key={g.key} className="border-t border-border" data-testid="topic-group" data-group-key={g.key}>
                <tr className="bg-bg-elevated">
                  <td colSpan={17} className="px-0 py-0">
                    <button
                      type="button"
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-surface"
                      onClick={() => toggle(g.key)}
                      aria-expanded={open}
                      data-testid="topic-group-toggle"
                    >
                      <ChevronRight className={`size-4 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
                      <span className="text-xs text-muted">{first.exam}</span>
                      <span className="text-xs text-muted">{first.subject}</span>
                      <span className="font-semibold">{topicLabel(first)}</span>
                      <span className="text-xs text-muted tabular-nums" data-testid="group-subtopics">
                        {g.items.length === full ? `${full} alt konu` : `${g.items.length}/${full} alt konu`}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-3 text-xs tabular-nums">
                        <span>Soru {g.agg.total}</span>
                        <span>D {g.agg.correct}</span>
                        <span>Y {g.agg.wrong}</span>
                        <span>Boş {g.agg.blank ?? "—"}</span>
                        <span className="font-medium">Net {formatNet(g.agg.net)}</span>
                        <span>Başarı {formatPct(g.agg.success)}</span>
                        <span className="text-muted" data-testid="group-videos">
                          {g.videoCount} video
                        </span>
                      </span>
                    </button>
                  </td>
                </tr>
                {open && (TOPIC_VIDEOS.get(`${first.exam}|${first.subject}|${first.topic}`)?.length ?? 0) > 0 && (
                  <tr className="border-t border-border/40 bg-surface" data-testid="topic-video-strip">
                    <td colSpan={17} className="px-6 pb-1.5 pt-1">
                      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                        {TOPIC_VIDEOS.get(`${first.exam}|${first.subject}|${first.topic}`)!.map((v) => (
                          <li key={v.id}>
                            <VideoChip video={v} />
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
                {open && g.items.map(renderRow)}
              </tbody>
            );
          })}
        </table>
        {groups.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">Eşleşen konu yok.</p>}
      </div>

      <p className="text-xs text-subtle">
        Net = Doğru − Yanlış / 4 · Boş = Toplam − Doğru − Yanlış · Başarı = Doğru / Toplam. Negatif sayı, toplamdan fazla doğru/yanlış
        ve toplam yokken doğru/yanlış kabul edilmez; başarı %100'ü aşmaz.
      </p>
      <p className="text-xs text-subtle">
        Bağlı çalışma oturumu olan konularda kümülatif soru alanları kilitlidir; elle düzeltmek için önce kilidi çöz.
      </p>

      <details className="rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-xs text-muted">
        <summary className="cursor-pointer select-none">
          Video manifesti: {MANIFEST.total} girdi · {MANIFEST.realTitles} gerçek başlık · {MANIFEST.umbrella} şemsiye ·{" "}
          {UNMATCHED.length} eşleşmeyen
        </summary>
        <p className="mt-2">
          Ortak (TYT-AYT) video başlıkları iki sınav bağlamında da listelenir; tek kimlik taşır ve ana konu sayımında bir kez sayılır.
        </p>
        <ul className="mt-2 space-y-1">
          {UNMATCHED.map((v) => (
            <li key={v.id}>
              <span className="text-subtle">▶</span> {v.exam} · {v.subject} · {v.sourceTitle} — müfredatta karşılığı yok
            </li>
          ))}
        </ul>
      </details>

      <SessionDialog open={!!sessionTopic} topic={sessionTopic} onClose={() => setSessionTopic(null)} />
      <UnlockDialog
        open={!!unlockTopic_}
        topicLabel={unlockTopic_ ? `${unlockTopic_.exam} · ${unlockTopic_.subject} · ${topicLabel(unlockTopic_)}` : ""}
        sessionCount={unlockTopic_ ? lockedCountOf(unlockTopic_.id) : 0}
        onCancel={() => setUnlockTopic_(null)}
        onConfirm={() => {
          if (unlockTopic_) unlockTopic(unlockTopic_.id, { confirm: true });
          setUnlockTopic_(null);
        }}
      />
    </div>
  );
}

const sel = "h-10 rounded-[var(--radius-sm)] border border-border bg-surface px-3 text-sm";
const dateCls = "h-8 rounded-[var(--radius-xs)] border border-border bg-surface px-1 text-xs";
