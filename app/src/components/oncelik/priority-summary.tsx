/**
 * Özet bölümü: `summarize()` çıktısını boyut boyut gösterir.
 *
 * Önemli: boyutlar birbirinden bağımsızdır. Sınıf, kapsam, dayanak, kaynak
 * ilişkisi ve kanıt durumu **ayrı ayrı** dağılımdır (her kayıt her boyutta tek
 * değer alır). Bağ uyarıları ise aynı 132 bağ üzerinde **örtüşen** sayımlardır;
 * bu yüzden hiçbir yerde toplanmaz ve "toplam" gibi sunulmaz.
 *
 * Sayılar sabit yazılmaz; tümü `summary` nesnesinden gelir.
 */

import type { ReactNode } from "react";
import { CLASS_ORDER, CLASS_LEGEND, BASIS_LABEL, PROVENANCE_LABEL, QUESTION_LABEL, RELATION_LABEL, SCOPE_LABEL } from "@/lib/priority/labels";
import type { PrioritySummary } from "@/lib/priority/view-model";
import { ClassChip } from "@/components/oncelik/conflict-badge";

function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-[var(--radius-xl)] border border-border bg-surface px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-subtle">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

function Dimension({
  title,
  caption,
  items,
}: {
  title: string;
  caption: string;
  items: { key: string; label: ReactNode; value: number }[];
}) {
  return (
    <div className="rounded-[var(--radius-xl)] border border-border bg-surface px-4 py-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-0.5 text-xs text-subtle">{caption}</p>
      <dl className="mt-2 space-y-1">
        {items.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 text-sm">
            <dt className="flex min-w-0 items-center gap-1.5 text-muted">{item.label}</dt>
            <dd className="tabular-nums font-medium">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PrioritySummaryPanel({ summary }: { summary: PrioritySummary }) {
  return (
    <section aria-labelledby="oncelik-ozet" className="space-y-3">
      <div>
        <h2 id="oncelik-ozet" className="text-lg font-semibold">
          Özet
        </h2>
        <p className="mt-0.5 text-xs text-subtle">
          Sayımlar kaynak katmandan hesaplanır; boyutlar birbirinden bağımsızdır.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Kayıt" value={summary.records} />
        <Kpi label="Bağ" value={summary.links} />
        <Kpi label="Kaynak çelişkisi" value={summary.sourceConflicts} hint="Çözüm bekliyor" />
        <Kpi label="Birinci el kanıt" value={summary.verified} hint="Doğrulanmış kayıt" />
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Dimension
          title="Sınıf dağılımı"
          caption="Her kayıt tek bir sınıf alır; A en yüksek önceliktir."
          items={CLASS_ORDER.map((letter) => ({
            key: letter,
            label: <ClassChip letter={letter} />,
            value: summary.classCounts[letter],
          }))}
        />
        <Dimension
          title="Görünüm kapsamı"
          caption="TYT dışındaki kayıtlar TYT önceliği değildir."
          items={(["TYT", "AYT_ADAYI", "DISARIDA"] as const).map((scope) => ({
            key: scope,
            label: SCOPE_LABEL[scope],
            value: summary.scopeCounts[scope],
          }))}
        />
        <Dimension
          title="Öncelik dayanağı"
          caption="Bireysel dayanak, kuraldan türetme veya bilinmiyor."
          items={(["individual", "rule-derived", "unknown"] as const).map((basis) => ({
            key: basis,
            label: BASIS_LABEL[basis],
            value: summary.basisCounts[basis],
          }))}
        />
        <Dimension
          title="Kaynak ilişkisi"
          caption="Kaydın kaynak tablodaki satır yapısı."
          items={(["own-row", "shared-row", "combined-row", "unknown"] as const).map((relation) => ({
            key: relation,
            label: RELATION_LABEL[relation],
            value: summary.relationCounts[relation],
          }))}
        />
        <Dimension
          title="Kanıt durumu"
          caption="Birinci el, ikinci el veya çelişkili."
          items={(["verified", "second-hand", "conflicting", "unknown"] as const).map((status) => ({
            key: status,
            label: PROVENANCE_LABEL[status],
            value: summary.provenanceCounts[status],
          }))}
        />
        <div className="rounded-[var(--radius-xl)] border border-border bg-surface px-4 py-3">
          <h3 className="text-sm font-semibold">Bağ uyarıları</h3>
          <p className="mt-0.5 text-xs text-subtle">
            Bu sayımlar aynı {summary.links} bağ üzerinde ayrı ayrı yapılmıştır; toplamları{" "}
            {summary.links} değildir.
          </p>
          <dl className="mt-2 space-y-1 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Kısmi eşleşme</dt>
              <dd className="tabular-nums font-medium">{summary.partialLinks}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Belirsiz eşleşme</dt>
              <dd className="tabular-nums font-medium">{summary.ambiguousLinks}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Güveni bilinmeyen bağ</dt>
              <dd className="tabular-nums font-medium">{summary.linkConfidenceUnknown}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="rounded-[var(--radius-xl)] border border-border bg-bg px-4 py-3 text-xs text-muted">
        <p>{CLASS_LEGEND}</p>
        <p className="mt-1">
          {summary.zeroQuestions} kayıtta soru verisi {QUESTION_LABEL.zero} olarak raporlanmıştır. Sıfır
          soru, konunun önemsiz olduğu anlamına gelmez ve D sınıfı çıkarılmaz.
        </p>
        <p className="mt-1">
          {summary.namedInRow} kayıt kaynakta adı geçen kanıt notu taşır; {summary.ruleDerived} kayıt
          kuraldan türetilmiştir.
        </p>
      </div>
    </section>
  );
}
