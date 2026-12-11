import { useEffect, useState, type ReactNode } from "react";
import { topicLabel } from "@/lib/topic-label";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReplanDialog } from "@/components/replan-dialog";
import { IntradayDialog, IntradayOverflowNotice } from "@/components/intraday-dialog";
import { HealthBadge } from "@/components/ui/badge";
import { Kpi } from "@/components/kpi";
import {
  useAppStore,
  planAffectingChange,
  intradayChange,
  intradayOverflow,
  type IntradayOverflow,
} from "@/lib/store";
import {
  aytMockStatus,
  aytUnlocks,
  gateBlockers,
  GATE_DEFS,
  lastExamNet,
  ROADMAP_PHASES,
  tytMockReady,
} from "@/data/roadmap";
import { examNetNote } from "@/lib/calc";
import { lecturedKeys } from "@/lib/topic-link";
import { buildDailyPlan, planPace, weeklyBlueprint } from "@/lib/smart/engine";
import { frozenDaySlots, frozenTimeline, frozenWeekGrid } from "@/lib/smart/frozen";
import { historyRange, latestHistoryDate } from "@/lib/smart/plan-history";
import { phaseFor } from "@/data/sequence";
import { PLANNING_BANDS_NOTE, SOURCES, SOURCES_CHECKED_AT, TARGETS } from "@/data/targets";
import { addDaysISO, formatDate, formatNet, todayISO } from "@/lib/utils";
import { programStartNotice } from "@/lib/start-notice";
import { EXAM_TARGETS, type PlanSlot, type ScheduleSettings } from "@/lib/smart/types";

export const Route = createFileRoute("/program")({ component: ProgramPage });

const DAYS = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];

/** Birleştirilmiş satırın görev türleri; ör. "Konu anlatımı + Soru çözümü". */
function kindLabel(s: PlanSlot): string {
  const kinds = s.kinds && s.kinds.length > 1 ? s.kinds : [s.kind];
  return kinds.join(" + ");
}

const KIND_SHORT: Record<string, string> = {
  "Konu anlatımı": "konu",
  "Soru çözümü": "test",
  Tekrar: "tekrar",
  Deneme: "deneme",
  "Yanlış analizi": "analiz",
};

/** Hafta ızgarası için kısa tür etiketi; ör. "konu + test". */
function kindShort(s: PlanSlot): string {
  const kinds = s.kinds && s.kinds.length > 1 ? s.kinds : [s.kind];
  return kinds.map((k) => KIND_SHORT[k] ?? k).join(" + ");
}

function ProgramPage() {
  const topics = useAppStore((s) => s.topics);
  const daily = useAppStore((s) => s.daily);
  const wrongs = useAppStore((s) => s.wrongs);
  const tytExams = useAppStore((s) => s.tytExams);
  const aytExams = useAppStore((s) => s.aytExams);
  const settings = useAppStore((s) => s.settings);
  const carry = useAppStore((s) => s.carry);
  const analyzedWrongs = useAppStore((s) => s.analyzedWrongs);
  const markWrongsAnalyzed = useAppStore((s) => s.markWrongsAnalyzed);
  const branchMockHistory = useAppStore((s) => s.branchMockHistory);
  const markBranchMock = useAppStore((s) => s.markBranchMock);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const applyIntradaySettings = useAppStore((s) => s.applyIntradaySettings);
  const missYesterday = useAppStore((s) => s.missYesterday);
  const clearCarry = useAppStore((s) => s.clearCarry);
  const replanProgram = useAppStore((s) => s.replanProgram);
  const [replanOpen, setReplanOpen] = useState(false);
  const frozenPlan = useAppStore((s) => s.frozenPlan);
  const planHistory = useAppStore((s) => s.planHistory);
  const ensurePlan = useAppStore((s) => s.ensurePlan);
  // Geçmiş görünümü: yalnız program başlangıcı ile DÜN arası seçilebilir.
  const [historyPick, setHistoryPick] = useState("");
  const { analyzedWrongIds, branchMockSubject } = buildDailyPlan(
    topics,
    daily,
    wrongs,
    tytExams,
    aytExams,
    settings,
    carry,
    todayISO(),
    undefined,
    analyzedWrongs,
    branchMockHistory,
  );
  // Dondurulmuş program penceresini tamamla. Yalnızca HENÜZ dondurulmamış günler
  // üretilir; konu/soru verisi değişince mevcut görevler kaymaz (bkz. `frozen.ts`).
  useEffect(() => {
    ensurePlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    settings.programStart,
    settings.examDate,
    settings.studyMinutes,
    settings.weeklyHours,
    settings.mockWeekdays.join(","),
  ]);
  // Gün değişince dün geçmişe düşer; arşivleme sayfa açıkken de çalışsın diye
  // dakikada bir gün kontrol edilir (yeniden yükleme gerekmez).
  useEffect(() => {
    let last = todayISO();
    const id = window.setInterval(() => {
      const now = todayISO();
      if (now !== last) {
        last = now;
        ensurePlan();
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [ensurePlan]);
  // Yalnızca kullanıcının bugün "Yanlış analizi" günlük kaydıyla GERÇEKTEN
  // tamamladığı yanlışlar işaretlenir. Görev üretmek/yerleştirmek tek başına
  // yeterli değildir; bu yüzden `analyzedWrongIds` artık tamamlanmış görevlerin
  // kimliklerini taşır (bkz. `buildDailyPlan` sonu).
  useEffect(() => {
    if (analyzedWrongIds.length) markWrongsAnalyzed(analyzedWrongIds, todayISO());
    if (branchMockSubject) markBranchMock(branchMockSubject, todayISO());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyzedWrongIds.join(","), branchMockSubject]);
  const week = weeklyBlueprint(topics, daily, wrongs, settings);
  const pace = planPace(topics, settings);
  // Görünüm DONDURULMUŞ pencereden gelir; canlı motordan değil. Böylece
  // konu/soru kaydı bugünün ve önümüzdeki günlerin görevlerini kaydırmaz.
  const timeline = frozenTimeline(frozenPlan[todayISO()]);
  // Kapı paneli motorla AYNI kaynağı kullanır: konu durumu + günlük konu
  // anlatımı kayıtları (`lecturedKeys`). Böylece ekran ile plan çelişmez.
  const unlock = aytUnlocks(topics, { daily });
  const lectured = lecturedKeys(topics, daily);
  const gateNames = Object.fromEntries(GATE_DEFS.map((g) => [g.subject, g.names]));
  const MAT_NAMES = gateNames["Matematik"];
  const FIZ_NAMES = gateNames["Fizik"];
  const KIM_NAMES = gateNames["Kimya"];
  const nets = lastExamNet(tytExams, aytExams);
  const tytReady = tytMockReady(topics, tytExams, daily);
  const aytStatus = aytMockStatus(topics, tytExams, aytExams, daily);
  const weekGrid = frozenWeekGrid(frozenPlan, pace.from, pace.start);
  // Alt sınır: program başlangıcı ile arşivdeki en eski günün ERKEN olanı;
  // üst sınır daima dün. Yeniden planlama `programStart`'ı bugüne çekse bile
  // geçmiş görünür kalır, bugün/gelecek kilitli kalır.
  const { min: historyMin, max: historyMax, available: historyAvailable } = historyRange(
    settings.programStart,
    planHistory,
    todayISO(),
  );
  const historyLatest = latestHistoryDate(planHistory);
  const historyDate = historyAvailable
    ? historyPick && historyPick >= historyMin && historyPick <= historyMax
      ? historyPick
      : historyLatest && historyLatest >= historyMin && historyLatest <= historyMax
        ? historyLatest
        : historyMax
    : "";
  const historyDay = historyDate ? planHistory[historyDate] : undefined;
  // TÜM ÇALIŞMA görevleri: hafta ızgarasındaki `WEEK_MAX_SLOTS` sınırı burada
  // UYGULANMAZ. `frozenDaySlots` yalnız `slots`'u döndürür; kahvaltı/öğle/spor
  // gibi `life` blokları çalışma görevi sayılmaz (arşivde saklanmaya devam eder).
  const historySlots = frozenDaySlots(historyDay);
  const shiftHistory = (delta: number) => {
    if (!historyDate) return;
    const next = addDaysISO(historyDate, delta);
    if (next < historyMin || next > historyMax) return;
    setHistoryPick(next);
  };
  const phaseId = phaseFor(pace.timeline, todayISO()).id;
  const sunday = new Date().getDay() === 0;
  const beforeStart = settings.programStart > todayISO();
  // Başlangıç tarihi ile bugün uyuşmuyorsa bilgilendir (H.4). Bu blok yalnızca
  // metin üretir; ayarı, planı veya kullanıcı verisini değiştirmez.
  const startNotice = programStartNotice(settings.programStart, todayISO());

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">Akıllı program</p>
        <h1 className="mt-1 text-3xl font-semibold">Günlük ve haftalık plan</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Başlangıç {formatDate(pace.start)}. Sınava {pace.daysLeft} gün var ({pace.studyDays}{" "}
          çalışma günü, pazarlar hariç). Bu tempoda günde {pace.perDay} yeni konu. Daha geç
          başlarsan kalan gün azalır, günlük yük artar.
        </p>
        {startNotice ? (
          <p className="mt-2 max-w-2xl rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 py-2 text-sm text-muted">
            {startNotice.text}
          </p>
        ) : null}
        <p className={`mt-2 text-sm ${pace.fits ? "text-muted" : "text-warn"}`}>
          {pace.fits
            ? `Yeni konu penceresi: ${pace.teachingDays} gün, kapasite ${pace.capacity} konu. Kalan ${pace.leftTopics} konu sığıyor.`
            : `Uyarı: yeni konu penceresi ${pace.teachingDays} gün, kapasite ${pace.capacity} konu ama ${pace.leftTopics} konu kaldı. Günlük ders süresini artır ya da programı öne çek.`}
        </p>
        <p className="mt-1 text-sm text-muted">
          TYT tek başına: {pace.tytLeft} konu kaldı, günde {pace.perDay} konu ile yaklaşık{" "}
          {pace.tytStudyDays} çalışma günü. Tahmini bitiş {formatDate(pace.tytEta)}. Bu, AYT
          kapıları kapalıyken TYT'ye ağırlık verildiği varsayımıdır; deneme ve tekrar bu sürenin
          içindedir.
        </p>
      </div>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Faz takvimi</h2>
        <p className="mt-1 text-sm text-muted">
          Program başlangıçtan sınava kadar beş faza bölünür. Son iki haftada yeni konu açılmaz;
          tekrar ve deneme kalır.
        </p>
        <ol className="mt-4 grid gap-2 lg:grid-cols-5">
          {pace.timeline.map((p) => {
            const active = phaseId === p.id;
            return (
              <li
                key={p.id}
                className={`rounded-[var(--radius-md)] border p-3 ${active ? "border-primary bg-bg-elevated" : "border-border"}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-sm font-medium">{p.title}</span>
                  {active ? (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] text-primary-fg">
                      şimdi
                    </span>
                  ) : null}
                </div>
                <div className="mt-1 text-xs text-muted">
                  {formatDate(p.from)} – {formatDate(p.to)}
                </div>
                <div className="mt-1 text-xs text-muted">
                  {p.newTopics ? "yeni konu açık" : "yeni konu kapalı"}
                  {p.mockIntensity >= 2
                    ? " · deneme haftada iki"
                    : p.mockIntensity >= 1
                      ? " · deneme haftada bir"
                      : ""}
                </div>
                <p className="mt-2 text-xs leading-snug">{p.body}</p>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">TYT ne kadar sürer</h2>
        <p className="mt-1 text-sm text-muted">
          TYT'de {pace.tytLeft} konu var. Günde kaç yeni konu çalıştığına göre bitiş tarihi değişir;
          pazar günü sayılmaz.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {pace.tytScenarios.map((s) => (
            <div
              key={s.per}
              className={`rounded-[var(--radius-md)] border p-3 ${s.per === pace.perDay ? "border-primary bg-bg-elevated" : "border-border"}`}
            >
              <div className="text-xs text-muted">Günde {s.per} yeni konu</div>
              <div className="mt-1 text-lg font-semibold">{formatDate(s.eta)}</div>
              <div className="mt-1 text-xs text-muted">{s.studyDays} çalışma günü</div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-sm text-muted">
          Gerçekçi beklenti: konu anlatımı + soru çözümü + tekrar aynı güne sığdığı için günde 1–2
          konu en sürdürülebilir tempodur. Günde 3 konu kısa vadede hızlıdır ama tekrar yükü
          birikir. AYT kapısı, ilgili TYT konuları ANLATILINCA açılır (soru çözümü beklenmez).
          AYT günlük kotası ise TYT ilk turu bitmeye yakınken (en fazla 3 konu kaldığında) ya da
          08.02.2027 emniyet tarihinde devreye girer.
        </p>
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Hızlı yol ve kapılar</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Gate
            title="AYT Mat / Geo"
            ready={unlock.mat.ready}
            detail={`${unlock.mat.done}/${unlock.mat.total} TYT sayı çekirdeği anlatıldı`}
            blockers={gateBlockers(topics, "Matematik", MAT_NAMES, lectured)}
          />
          <Gate
            title="AYT Fizik"
            ready={unlock.fiz.ready}
            detail={`${unlock.fiz.done}/${unlock.fiz.total} TYT fizik konusu anlatıldı`}
            blockers={gateBlockers(topics, "Fizik", FIZ_NAMES, lectured)}
          />
          <Gate
            title="AYT Kimya"
            ready={unlock.kim.ready}
            detail={`${unlock.kim.done}/${unlock.kim.total} TYT kimya konusu anlatıldı`}
            blockers={gateBlockers(topics, "Kimya", KIM_NAMES, lectured)}
          />
          <Gate
            title="AYT Biyoloji"
            ready={unlock.bio.ready}
            detail={
              unlock.bio.allDone
                ? "TYT biyoloji tamamlandı"
                : unlock.bio.fast
                  ? "Hızlı geçiş (kalıtım bekleyebilir)"
                  : "TYT biyoloji konuları anlatılınca açılır"
            }
          />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <p className="text-sm text-muted">
            TYT deneme: {tytReady ? "açık" : "çekirdek matematiğin ~%40’ı bitince"}.
            {examNetNote(nets.tyt, tytExams.some((e) => e.date), "TYT")}
          </p>
          <p className="text-sm text-muted">
            AYT deneme:{" "}
            {aytStatus.reason === "coverage"
              ? `AYT konu kapsamı henüz yeterli değil (ortalama %${Math.floor(aytStatus.coverage * 100)}; en az %25 ya da iki kapı + %15)`
              : aytStatus.reason === "net"
                ? `son TYT net eşiğin altında (${aytStatus.net?.toFixed(1) ?? "—"} < 70)`
                : "açık"}
            .{examNetNote(nets.ayt, aytExams.some((e) => e.date), "AYT")}
          </p>
        </div>
        {sunday ? (
          <p className="mt-2 text-sm">
            Bugün pazar — süre yarıya iner, yeni konu yok, tekrar ve paragraf kalır.
          </p>
        ) : null}
        <ol className="mt-4 space-y-2 text-sm text-muted">
          {ROADMAP_PHASES.map((p) => (
            <li key={p.id}>
              <span className="font-medium text-fg">{p.title}.</span> {p.body}
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Önümüzdeki 7 gün</h2>
        <p className="mt-1 text-sm text-muted">
          {beforeStart
            ? `Bugün program günü değil. İlk gün ${formatDate(pace.start)}.`
            : "Bugünden itibaren. Pazar hafif. Deneme, hazır olunca cumartesi."}{" "}
          Sıfırlarsan başlangıç sıfırladığın güne alınır ve kalan süre yeniden hesaplanır.
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
          {weekGrid.map((d) => (
            <div
              key={d.date}
              className={`rounded-[var(--radius-md)] border p-2 ${d.today ? "border-primary bg-bg-elevated" : "border-border"}`}
            >
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-sm font-medium">{DAYS[d.weekday]}</span>
                <span className="text-xs text-muted">
                  {d.date.slice(8)}.{d.date.slice(5, 7)}
                </span>
              </div>
              {d.light ? <div className="mt-1 text-xs text-muted">hafif gün</div> : null}
              {d.startDay ? <div className="mt-1 text-xs text-muted">başlangıç</div> : null}
              <ul className="mt-2 space-y-1">
                {d.slots.length === 0 ? (
                  <li className="text-xs text-muted">Boş</li>
                ) : (
                  d.slots.map((s) => (
                    <li key={s.id} className="text-xs leading-snug">
                      <span className={s.unplaced ? "text-warn" : "text-muted"}>
                        {s.start}
                        {s.unplaced ? " (eski)" : ""}
                      </span>{" "}
                      {topicLabel(s)}
                      <span className="text-muted"> · {kindShort(s)}</span>
                      {s.unplaced ? <span className="text-warn"> · sığmadı</span> : null}
                    </li>
                  ))
                )}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={missYesterday}>
          Dünü kaçırdım (yay)
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setReplanOpen(true)}
          disabled={settings.programStart === todayISO()}
          title="Programı bugünden yeniden planlar. Konu ve deneme kayıtları korunur."
        >
          Programı bugünden yeniden planla
        </Button>
        {carry.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={clearCarry}>
            Devirleri temizle ({carry.reduce((a, c) => a + c.minutes, 0)} dk)
          </Button>
        ) : null}
      </div>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Bugünün sırası</h2>
        <ol className="mt-3 space-y-2">
          {timeline.map((s) => (
            <li
              key={s.id}
              className={`rounded-[var(--radius-md)] border px-3 py-2 ${s.life ? "border-border bg-bg-elevated text-muted" : "border-border bg-surface"}`}
            >
              <span className={`tabular-nums font-medium${s.unplaced ? " text-warn" : ""}`}>
                {s.ranges?.length ? s.ranges.join(" · ") : `${s.start}–${s.end}`}
                {s.unplaced ? " (eski saat)" : ""}
              </span>
              <span className="ml-2">
                {s.life ? topicLabel(s) : `${s.exam} ${s.subject} — ${topicLabel(s)}`}
              </span>
              {!s.life ? (
                <span className="ml-2 text-xs text-muted">
                  {kindLabel(s)} · {s.minutes} dk {s.targetQ ? `· ${s.targetQ} soru` : ""} ·{" "}
                  {s.priority}
                </span>
              ) : (
                <span className="ml-2 text-xs">korunan blok</span>
              )}
              {s.unplaced ? (
                <span className="ml-2 text-xs font-medium text-warn">
                  · yeni zaman ayarlarına sığmadı
                </span>
              ) : null}
              {!s.life ? <div className="text-xs text-muted">{s.reason}</div> : null}
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Program geçmişi</h2>
        <p className="mt-1 text-sm text-muted">
          Geçmiş günler, plan oluşturulduğu andaki hâliyle saklanır; sonradan yeniden
          hesaplanmaz. Kaydı olmayan gün için tahmini plan üretilmez.
        </p>
        {historyAvailable ? (
          <>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => shiftHistory(-1)}
                disabled={!historyDate || historyDate <= historyMin}
              >
                ← Önceki gün
              </Button>
              <label className="flex flex-col gap-1 text-xs text-muted">
                <span>Tarih</span>
                <Input
                  type="date"
                  className="w-44"
                  value={historyDate}
                  min={historyMin}
                  max={historyMax}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v >= historyMin && v <= historyMax) setHistoryPick(v);
                  }}
                />
              </label>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => shiftHistory(1)}
                disabled={!historyDate || historyDate >= historyMax}
              >
                Sonraki gün →
              </Button>
              {historyLatest ? (
                <Button variant="ghost" size="sm" onClick={() => setHistoryPick(historyLatest)}>
                  En son kayıt
                </Button>
              ) : null}
            </div>
            <p className="mt-3 text-sm text-muted">
              {formatDate(historyDate)}
              {historyDay ? ` · ${historySlots.length} görev · arşiv ${formatDate(historyDay.archivedAt.slice(0, 10))}` : ""}
            </p>
            {!historyDay ? (
              <p className="mt-2 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 py-2 text-sm text-muted">
                Bu tarih için kayıtlı plan bulunamadı. Geçmiş, gün geçtikçe arşivlenir;
                arşivlenmemiş günler için plan yeniden üretilmez.
              </p>
            ) : (
              <ol className="mt-3 space-y-2">
                {historySlots.map((s) => (
                  <li
                    key={s.id}
                    className="rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2"
                  >
                    <span className={`tabular-nums font-medium${s.unplaced ? " text-warn" : ""}`}>
                      {s.ranges?.length ? s.ranges.join(" · ") : `${s.start}–${s.end}`}
                      {s.unplaced ? " (eski saat)" : ""}
                    </span>
                    <span className="ml-2">
                      {s.exam ? `${s.exam} ${s.subject} — ${topicLabel(s)}` : topicLabel(s)}
                    </span>
                    <span className="ml-2 text-xs text-muted">
                      {kindLabel(s)} · {s.minutes} dk
                      {s.targetQ ? ` · ${s.targetQ} soru` : ""} · {s.priority}
                    </span>
                    {s.unplaced ? (
                      <span className="ml-2 text-xs font-medium text-warn">
                        · yeni zaman ayarlarına sığmadı
                      </span>
                    ) : null}
                    {s.reason ? <div className="text-xs text-muted">{s.reason}</div> : null}
                  </li>
                ))}
              </ol>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Henüz geçmiş gün yok: program {formatDate(settings.programStart)} tarihinde başlıyor.
          </p>
        )}
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Hedef takvimi</h2>
        <p className="mt-1 text-sm text-muted">
          Fazlar bu tarihlere çapalanır. TYT önce bitmeli; AYT dersleri kapı konuları bittikçe açar.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi
            label="TYT ilk tur hedefi"
            value={formatDate(TARGETS.tytRound1)}
            hint={`Tempo çapası: ${formatDate(TARGETS.tytPaceAnchor)}`}
          />
          <Kpi label="AYT ilk tur hedefi" value={formatDate(TARGETS.aytRound1)} />
          <Kpi label="Eksik kapatma" value={formatDate(TARGETS.gapFill)} />
          <Kpi label="Sınav" value={formatDate(TARGETS.tytExam)} />
        </div>
        <ul className="mt-4 space-y-2 text-sm">
          {pace.timeline.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{p.title}</span>
              <span className="text-muted">
                {formatDate(p.from)} – {formatDate(p.to)}
              </span>
              <span className="text-xs text-muted">
                {p.newTopics ? "yeni konu açık" : "yeni konu kapalı"} · deneme yoğunluğu{" "}
                {p.mockIntensity}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Kalan yeni konu" value={pace.leftTopics} />
          <Kpi label="TYT kalan" value={pace.tytLeft} />
          <Kpi label="TYT günlük tempo" value={pace.tytPerDay} />
          <Kpi label="AYT günlük tempo" value={pace.aytPerDay} />
        </div>
        <p className="mt-3 text-sm text-muted">
          TYT tahmini bitiş: {formatDate(pace.tytEta)} · Öğretim günü: {pace.teachingDays} ·
          Kapasite: {pace.capacity}
        </p>
      </section>

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Haftalık çerçeve</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="7 gün süre (dk)" value={week.week.minutes} />
          <Kpi label="7 gün soru" value={week.week.questions} />
          <Kpi label="7 gün net" value={formatNet(week.week.net)} />
          <Kpi label="Kayıt" value={week.week.count} />
        </div>
        <h3 className="mt-5 text-sm font-medium">Öncelikli konular</h3>
        <ul className="mt-2 space-y-2">
          {week.focus.map((f) => (
            <li key={`${f.exam}-${f.topic}`} className="flex flex-wrap items-center gap-2 text-sm">
              <HealthBadge health={f.health} />
              <span>
                {f.exam} {f.subject} — {topicLabel(f)}
              </span>
              <span className="text-xs text-muted">{f.reasons[0]}</span>
            </li>
          ))}
        </ul>
        {week.weakest ? (
          <p className="mt-4 text-sm text-muted">
            En zayıf ölçülen alan: {week.weakest.exam} {week.weakest.subject} — {topicLabel(week.weakest)}
            {week.nextWeekExtra ? ` · Gelecek hafta ek ağırlık: ${week.nextWeekExtra}` : ""}
          </p>
        ) : (
          <p className="mt-4 text-sm text-muted">
            Haftalık zayıf alan için henüz yeterli soru yok.
          </p>
        )}
        <p className="mt-2 text-sm text-muted">
          Bu hafta {week.hoursLabel} çalışıldı (hedef {week.weeklyTargetHours} saat) ·{" "}
          {week.week.questions} soru · {week.finishedThisWeek} konu bitirildi
          {week.overdue ? ` · ${week.overdue} tekrar gecikti` : ""}. Kaçırılan gün yarına yığılmaz;
          “Dünü kaçırdım” ile sonraki günlere yayılır.
        </p>
      </section>

      <SettingsForm
        settings={settings}
        onChange={updateSettings}
        onIntraday={applyIntradaySettings}
        overflow={intradayOverflow(frozenPlan)}
      />

      <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Plan kararlarının kaynakları</h2>
        <p className="mt-1 text-sm text-muted">
          Son kontrol: {formatDate(SOURCES_CHECKED_AT)}. Kaynağın ne dediği ve bu programda ne için
          kullanıldığı ayrı yazılı.
        </p>
        <ul className="mt-3 space-y-3 text-sm">
          {SOURCES.map((s) => (
            <li key={s.id} className="rounded-[var(--radius-md)] border border-border bg-bg p-3">
              <div className="flex flex-wrap items-baseline gap-2">
                <a
                  className="font-medium underline decoration-dotted hover:text-accent"
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {s.title}
                </a>
                <span className="text-xs text-muted">{s.publisher}</span>
                <span className="rounded-[var(--radius-xs)] border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">
                  {s.strength}
                </span>
              </div>
              <p className="mt-1 text-muted">{s.finding}</p>
              <p className="mt-1 text-xs text-muted">Bu programda: {s.usedFor}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 rounded-[var(--radius-md)] border border-border bg-bg p-3 text-xs text-muted">
          {PLANNING_BANDS_NOTE}
        </p>
      </section>
      <ReplanDialog
        open={replanOpen}
        onCancel={() => setReplanOpen(false)}
        onConfirm={() => {
          replanProgram();
          setReplanOpen(false);
        }}
      />
    </div>
  );
}

function SettingsForm({
  settings,
  onChange,
  onIntraday,
  overflow,
}: {
  settings: ScheduleSettings;
  onChange: (p: Partial<ScheduleSettings>) => void;
  onIntraday: (p: Partial<ScheduleSettings>) => void;
  overflow: IntradayOverflow | null;
}) {
  // Planı etkileyen bir ayar değiştiğinde kullanıcıyı bilgilendir. Yalnızca
  // gerçekten değeri değişen alanlarda uyarı çıkar; aynı değeri yeniden yazmak
  // veya yalnızca gün içi blokları etkileyen bir ayar uyarı göstermez.
  const [planNotice, setPlanNotice] = useState(false);
  // Gün içi ayarlar görev saatlerini değiştirir; onay alınmadan uygulanmaz.
  const [pending, setPending] = useState<Partial<ScheduleSettings> | null>(null);
  const apply = (patch: Partial<ScheduleSettings>) => {
    const changed = Object.entries(patch).some(
      ([k, v]) => JSON.stringify((settings as never)[k]) !== JSON.stringify(v),
    );
    if (!changed) return;
    if (planAffectingChange(patch)) {
      setPlanNotice(true);
      onChange(patch);
      return;
    }
    if (intradayChange(patch)) {
      setPending(patch);
      return;
    }
    onChange(patch);
  };
  const toggleDay = (key: "mockWeekdays" | "sportDays", d: number) => {
    const cur = settings[key];
    apply({ [key]: cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d] });
  };
  return (
    <section className="rounded-[var(--radius-xl)] border border-border bg-surface p-5">
      <h2 className="text-lg font-semibold">Program ayarları</h2>
      <p className="mt-1 text-sm text-muted">
        Uyanma, uyku, spor ve serbest zaman dersin üzerine yazılmaz.
      </p>
      {planNotice ? (
        <div
          role="status"
          className="mt-3 flex items-start justify-between gap-3 rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3 text-sm"
        >
          <span>
            Programı etkileyen bir ayarı değiştirdin. Bu ayar, önümüzdeki günlerin planını yeniden
            oluşturur; mevcut ve gelecek görevlerin tarihleri veya sırası değişebilir. Kaydettiğin
            konu ve soru sonuçları silinmez.
          </span>
          <Button variant="ghost" size="sm" onClick={() => setPlanNotice(false)}>
            Tamam
          </Button>
        </div>
      ) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Uyanma">
          <Input
            type="time"
            value={settings.wake}
            onChange={(e) => apply({ wake: e.target.value })}
          />
        </Field>
        <Field label="Uyuma">
          <Input
            type="time"
            value={settings.sleep}
            onChange={(e) => apply({ sleep: e.target.value })}
          />
        </Field>
        <Field label="Günlük ders (dk)">
          <Input
            type="number"
            value={settings.studyMinutes}
            onChange={(e) => apply({ studyMinutes: Number(e.target.value) })}
          />
        </Field>
        <Field label="Haftalık hedef (saat)">
          <Input
            type="number"
            value={settings.weeklyHours}
            onChange={(e) => apply({ weeklyHours: Number(e.target.value) })}
          />
        </Field>
        <Field label="Hedef sınav (sabit)">
          {/* Sınav tarihi projenin DEĞİŞMEZ hedefidir; düzenlenemez. */}
          <div
            aria-readonly="true"
            title="TYT 19.06.2027 Cumartesi. Bu tarih projenin sabit hedefidir; değiştirilemez."
            className="flex h-10 items-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-sm text-muted"
          >
            {formatDate(EXAM_TARGETS.tyt)}
          </div>
        </Field>
        <Field label="Program başlangıcı">
          <Input
            type="date"
            value={settings.programStart}
            onChange={(e) => apply({ programStart: e.target.value })}
          />
        </Field>
        <Field label="Günlük paragraf">
          <Input
            type="number"
            value={settings.paragraphTarget}
            onChange={(e) => apply({ paragraphTarget: Number(e.target.value) })}
          />
        </Field>
        <Field label="Günlük problem">
          <Input
            type="number"
            value={settings.problemTarget}
            onChange={(e) => apply({ problemTarget: Number(e.target.value) })}
          />
        </Field>
        <Field label="Spor saati">
          <div className="flex gap-2">
            <Input
              type="time"
              value={settings.sportStart}
              onChange={(e) => apply({ sportStart: e.target.value })}
            />
            <Input
              type="time"
              value={settings.sportEnd}
              onChange={(e) => apply({ sportEnd: e.target.value })}
            />
          </div>
        </Field>
      </div>
      <div className="mt-4">
        <div className="text-xs font-medium text-muted">Deneme günleri</div>
        <DayToggles
          selected={settings.mockWeekdays}
          onToggle={(d) => toggleDay("mockWeekdays", d)}
        />
      </div>
      <div className="mt-3">
        <div className="text-xs font-medium text-muted">Spor günleri</div>
        <DayToggles selected={settings.sportDays} onToggle={(d) => toggleDay("sportDays", d)} />
      </div>
      <div className="mt-4 space-y-2">
        <div className="text-xs font-medium text-muted">Yemekler</div>
        {settings.meals.map((m, i) => (
          <div key={m.name} className="flex flex-wrap items-center gap-2">
            <span className="w-20 text-sm">{m.name}</span>
            <Input
              className="w-32"
              type="time"
              value={m.start}
              onChange={(e) => {
                const meals = settings.meals.map((x, j) =>
                  j === i ? { ...x, start: e.target.value } : x,
                );
                apply({ meals });
              }}
            />
            <Input
              className="w-32"
              type="time"
              value={m.end}
              onChange={(e) => {
                const meals = settings.meals.map((x, j) =>
                  j === i ? { ...x, end: e.target.value } : x,
                );
                apply({ meals });
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-4 space-y-2">
        <div className="text-xs font-medium text-muted">
          Serbest zaman (oyun, dizi, YouTube, dinlenme)
        </div>
        {settings.leisure.map((l, i) => (
          <div
            key={l.name}
            className="space-y-1 rounded-[var(--radius-md)] border border-border p-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-36 text-sm">{l.name}</span>
              <Input
                className="w-32"
                type="time"
                value={l.start}
                onChange={(e) => {
                  const leisure = settings.leisure.map((x, j) =>
                    j === i ? { ...x, start: e.target.value } : x,
                  );
                  apply({ leisure });
                }}
              />
              <Input
                className="w-32"
                type="time"
                value={l.end}
                onChange={(e) => {
                  const leisure = settings.leisure.map((x, j) =>
                    j === i ? { ...x, end: e.target.value } : x,
                  );
                  apply({ leisure });
                }}
              />
            </div>
            <DayToggles
              selected={l.days}
              onToggle={(d) => {
                const leisure = settings.leisure.map((x, j) =>
                  j === i
                    ? {
                        ...x,
                        days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d],
                      }
                    : x,
                );
                apply({ leisure });
              }}
            />
          </div>
        ))}
      </div>
      <IntradayOverflowNotice overflow={overflow} />
      <IntradayDialog
        open={pending !== null}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) onIntraday(pending);
          setPending(null);
        }}
      />
    </section>
  );
}

function Gate({
  title,
  ready,
  detail,
  blockers,
}: {
  title: string;
  ready: boolean;
  detail: string;
  blockers?: {
    topic: string;
    stageLabel: string;
    reason: string;
    correct: number;
    total: number;
    subtopics: {
      name: string;
      stageLabel: string;
      reason: string;
      correct: number;
      total: number;
    }[];
  }[];
}) {
  const [open, setOpen] = useState(false);
  const subtopicCount = (blockers ?? []).reduce((n, b) => n + Math.max(b.subtopics.length, 1), 0);
  return (
    <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3">
      <div className="text-xs text-muted">{title}</div>
      <div className="mt-1 text-sm font-medium">{ready ? "Açık" : "Kapalı"}</div>
      <div className="mt-1 text-xs text-muted">{detail}</div>
      {!ready && blockers && blockers.length > 0 ? (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="mt-2 text-xs font-medium underline underline-offset-2"
          >
            Kapatan {blockers.length} konu / {subtopicCount} alt konu {open ? "▲" : "▼"}
          </button>
          {open ? (
            <ul className="mt-2 space-y-1.5 text-xs">
              {blockers.map((b) => (
                <li key={b.topic} className="border-l-2 border-amber-400 pl-2">
                  <div className="font-medium">{b.topic}</div>
                  {b.subtopics.length > 1 ? (
                    <ul className="mt-1 space-y-1">
                      {b.subtopics.map((s) => (
                        <li key={s.name} className="border-l border-border pl-2">
                          <div>{s.name}</div>
                          <div className="text-muted">{s.stageLabel}</div>
                          <div className="text-muted">{s.reason}</div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <>
                      <div className="text-muted">{b.stageLabel}</div>
                      <div className="text-muted">{b.reason}</div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-medium text-muted">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function DayToggles({ selected, onToggle }: { selected: number[]; onToggle: (d: number) => void }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {DAYS.map((label, i) => (
        <button
          key={label}
          type="button"
          onClick={() => onToggle(i)}
          className={`h-8 rounded-[var(--radius-sm)] px-2 text-xs ${selected.includes(i) ? "bg-primary text-primary-fg" : "border border-border bg-surface"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
