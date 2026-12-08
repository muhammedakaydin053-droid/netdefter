/**
 * Kayıt düzeyi rozetler: sınıf, kapsam, soru verisi, kaynak çelişkisi,
 * belirsiz bağ ve `C*` işareti.
 *
 * Sınıf renkleri plan §6.4'te sabitlenmiştir: A accent, B ink, C idle, D nötr.
 * A rozeti `accent` yerine `warn` kullanır: krem metinle `accent` 3.79:1 kalıyordu,
 * `warn` açık temada 6.39:1, koyu temada 8.12:1 verir (WCAG AA ≥ 4.5).
 * C sınıfı bilinçli olarak "ok" (yeşil/başarı) rengi ALMAZ; D sınıfı da
 * "kapsam dışı" veya "önemsiz" anlamına gelmez.
 */

import type { CurriculumPriority, PriorityQuestionData, PrioritySourceConflict, ViewScope } from "@/lib/priority/schema";
import { CLASS_LABEL, CLASS_NONE_LABEL, CONFLICT_LABEL, CONFLICT_PENDING_LABEL, QUESTION_LABEL, SCOPE_LABEL } from "@/lib/priority/labels";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const CLASS_CHIP: Record<CurriculumPriority, string> = {
  A: "bg-warn text-primary-fg",
  B: "bg-ink text-primary-fg",
  C: "bg-idle-bg text-idle",
  D: "border border-border bg-surface text-muted",
};

export function ClassChip({
  letter,
  marker,
  className,
}: {
  letter: CurriculumPriority | null;
  marker?: "C*" | null;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Badge className={letter ? CLASS_CHIP[letter] : "border border-border bg-surface text-muted"}>
        {letter ? CLASS_LABEL[letter] : CLASS_NONE_LABEL}
      </Badge>
      {marker ? (
        <span title="Kuraldan türetildi">
          <Badge className="border border-warn bg-warn-bg text-warn">{marker}</Badge>
        </span>
      ) : null}
    </span>
  );
}

export function ScopeChip({ scope }: { scope: ViewScope }) {
  if (scope === "TYT") {
    return <Badge className="bg-primary/10 text-primary">TYT</Badge>;
  }
  return (
    <Badge className="border border-dashed border-border-strong bg-bg text-muted">
      {SCOPE_LABEL[scope]}
    </Badge>
  );
}

export function QuestionChip({ data }: { data: PriorityQuestionData }) {
  if (data.status === "no-data") {
    return <Badge className="bg-idle-bg text-idle">{QUESTION_LABEL["no-data"]}</Badge>;
  }
  if (data.status === "zero") {
    return (
      <span title="Kaynakta 0 (0,0/yıl) — D sınıfı anlamına gelmez">
        <Badge className="bg-warn-bg text-warn">{QUESTION_LABEL.zero}</Badge>
      </span>
    );
  }
  return (
    <Badge className="bg-bg text-muted">
      {data.value} {data.unit}
    </Badge>
  );
}

export function ConflictBadge({ conflict }: { conflict: PrioritySourceConflict }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span title="Tablo ve liste farklı sınıf veriyor">
        <Badge className="bg-bad-bg text-bad">{CONFLICT_LABEL}</Badge>
      </span>
      <Badge className="border border-bad/40 bg-surface text-bad">
        Tablo {conflict.tableClass} · Liste {conflict.listClass} · {CONFLICT_PENDING_LABEL}
      </Badge>
    </span>
  );
}

export function AmbiguityBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span title="Eşleşme belirsiz; sınıf aktarılmadı">
      <Badge className="bg-warn-bg text-warn">Belirsiz bağ: {count}</Badge>
    </span>
  );
}
