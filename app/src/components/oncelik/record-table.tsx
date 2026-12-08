/**
 * Kayıt listesi: masaüstü tablo + mobil kart + kayıt detayı.
 *
 * Kırılımlar (plan §6.3):
 *  - < 768 px  : kart listesi; sayfa yatay kaymaz.
 *  - 768–1099  : tablo; yalnız tablo kapsayıcısı yatay kayar.
 *  - ≥ 1100 px : tablo kaydırmasız.
 *
 * Kaynak sırası korunur (satırlar `rows` dizisinin sırasıyla basılır).
 * Detay yalnız mevcut alanlardan üretilir; olmayan kanıt/kaynak uydurulmaz.
 */

import { Fragment, useState } from "react";
import type { EvidenceLevel, PriorityLink } from "@/lib/priority/schema";
import { classBadge, type PriorityRow } from "@/lib/priority/view-model";
import {
  BASIS_LABEL,
  CONFIDENCE_LABEL,
  COVERAGE_LABEL,
  EVIDENCE_NOTE_LABEL,
  MATCH_LABEL,
  PROVENANCE_LABEL,
  QUESTION_LABEL,
  RELATION_LABEL,
  SCOPE_LABEL,
  ZERO_NOTE,
} from "@/lib/priority/labels";
import {
  AmbiguityBadge,
  ClassChip,
  ConflictBadge,
  QuestionChip,
  ScopeChip,
} from "@/components/oncelik/conflict-badge";
import { cn } from "@/lib/utils";

const EVIDENCE_LEVEL_LABEL: Record<EvidenceLevel, string> = {
  "first-hand": "birinci el",
  "second-hand": "ikinci el",
};

const ambiguousCount = (row: PriorityRow) =>
  row.links.filter((link) => link.matchType === "BELIRSIZ").length;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-subtle">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

function LinkItem({ link }: { link: PriorityLink }) {
  return (
    <li className="rounded-[var(--radius-sm)] border border-border bg-surface px-3 py-2">
      <p className="text-sm font-medium">
        {link.target.exam} · {link.target.subject} · {link.target.topic}
      </p>
      <p className="mt-1 text-xs text-muted">
        {MATCH_LABEL[link.matchType]} · {COVERAGE_LABEL[link.coverage]} ·{" "}
        {CONFIDENCE_LABEL[link.confidence]}
      </p>
      <p className="mt-0.5 text-xs text-muted">
        Aktarım: {link.transferAllowed ? "izinli" : "izinli değil"} · Hedef sınıf:{" "}
        {link.priorityForTarget ?? "gösterilmez"}
      </p>
      {link.warnings.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-warn">
          {link.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {link.evidence.curriculumSubtopic ? (
        <p className="mt-1 text-xs text-subtle">
          Müfredat alt başlığı: {link.evidence.curriculumSubtopic}
        </p>
      ) : null}
      {link.evidence.note ? (
        <p className="mt-1 text-xs text-subtle">Kanıt notu: {link.evidence.note}</p>
      ) : null}
    </li>
  );
}

export function RecordDetail({ row }: { row: PriorityRow }) {
  const { record, links } = row;
  const badge = classBadge(record);
  const zero = record.questionData.status === "zero";

  return (
    <div className="space-y-4">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        <Field label="Strateji kimliği">
          <code className="font-mono text-xs">{record.strategyId}</code>
        </Field>
        <Field label="Sınıf">
          <ClassChip letter={badge.letter} marker={badge.marker} />
        </Field>
        <Field label="Kapsam">{SCOPE_LABEL[record.viewScope]}</Field>
        <Field label="Ders / konu">
          {record.subject} · {record.topic}
        </Field>
        <Field label="Öncelik dayanağı">{BASIS_LABEL[record.priorityBasis]}</Field>
        <Field label="Kaynak ilişkisi">{RELATION_LABEL[record.sourceRelation]}</Field>
        <Field label="Kanıt durumu">{PROVENANCE_LABEL[record.provenanceStatus]}</Field>
        <Field label="Soru verisi">
          {record.questionData.status === "reported"
            ? `${record.questionData.value} ${record.questionData.unit}`
            : QUESTION_LABEL[record.questionData.status]}
        </Field>
        <Field label="Kaynak">
          <span className="text-xs text-muted">{record.sourceRef}</span>
        </Field>
      </dl>

      {zero ? (
        <p className="rounded-[var(--radius-sm)] border border-warn/40 bg-warn-bg/40 px-3 py-2 text-xs text-warn">
          {ZERO_NOTE}
        </p>
      ) : null}

      {record.sourceConflict ? (
        <div className="rounded-[var(--radius-sm)] border border-bad/40 bg-bad-bg/40 px-3 py-2">
          <p className="text-xs font-semibold text-bad">Kaynak çelişkisi — karar bekliyor</p>
          <p className="mt-1 text-xs text-bad">
            Tablo sınıfı: {record.sourceConflict.tableClass} · Liste sınıfı:{" "}
            {record.sourceConflict.listClass} · Kanıt düzeyi:{" "}
            {EVIDENCE_LEVEL_LABEL[record.sourceConflict.evidenceLevel]}
          </p>
        </div>
      ) : null}

      {record.evidenceNote ? (
        <div>
          <h4 className="text-xs uppercase tracking-wide text-subtle">{EVIDENCE_NOTE_LABEL}</h4>
          <p className="mt-1 text-sm">{record.evidenceNote}</p>
        </div>
      ) : null}

      {record.notes.length > 0 ? (
        <div>
          <h4 className="text-xs uppercase tracking-wide text-subtle">Notlar</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
            {record.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h4 className="text-xs uppercase tracking-wide text-subtle">
          Kaynak bağları ({links.length})
        </h4>
        {links.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Bu kayıt için bağ yok.</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {links.map((link, index) => (
              <LinkItem key={`${link.strategyId}-${link.target.exam}-${link.target.topic}-${index}`} link={link} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function RecordTable({ rows }: { rows: PriorityRow[] }) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <>
      {/* Mobil: kart listesi (< 768 px) */}
      <ul className="space-y-2 md:hidden">
        {rows.map((row) => {
          const { record } = row;
          const badge = classBadge(record);
          const muted = badge.muted;
          return (
            <li
              key={record.strategyId}
              className={cn(
                "overflow-hidden rounded-[var(--radius-xl)] border bg-surface",
                muted ? "border-dashed border-border-strong" : "border-border",
                muted && "opacity-70",
              )}
            >
              <details className="group">
                <summary className="cursor-pointer list-none px-3 py-3 [&::-webkit-details-marker]:hidden">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold leading-snug">{record.topic}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {record.subject} · {record.exam}
                      </p>
                    </div>
                    <ClassChip letter={badge.letter} marker={badge.marker} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ScopeChip scope={record.viewScope} />
                    <QuestionChip data={record.questionData} />
                    {record.sourceConflict ? <ConflictBadge conflict={record.sourceConflict} /> : null}
                    <AmbiguityBadge count={ambiguousCount(row)} />
                  </div>
                  <p className="mt-2 text-xs text-primary">
                    <span className="group-open:hidden">Detayı aç</span>
                    <span className="hidden group-open:inline">Detayı kapat</span>
                  </p>
                </summary>
                <div className="border-t border-border bg-bg px-3 py-3">
                  <RecordDetail row={row} />
                </div>
              </details>
            </li>
          );
        })}
      </ul>

      {/* Tablet + masaüstü: tablo (≥ 768 px) */}
      <div className="hidden overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface md:block">
        <div className="overflow-x-auto min-[1100px]:overflow-x-visible">
          <table className="w-full min-w-[1100px] border-collapse text-sm min-[1100px]:min-w-0">
            <caption className="sr-only">TYT öncelik kayıtları</caption>
            <thead>
              <tr className="bg-bg text-left text-xs uppercase tracking-wide text-subtle">
                <th scope="col" className="px-3 py-2 font-medium">Sınıf</th>
                <th scope="col" className="px-3 py-2 font-medium">Ders / konu</th>
                <th scope="col" className="px-3 py-2 font-medium">Kapsam</th>
                <th scope="col" className="px-3 py-2 font-medium">Dayanak</th>
                <th scope="col" className="px-3 py-2 font-medium">Kanıt</th>
                <th scope="col" className="px-3 py-2 font-medium">Soru</th>
                <th scope="col" className="px-3 py-2 font-medium">Uyarı</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Detay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const { record } = row;
                const badge = classBadge(record);
                const muted = badge.muted;
                const open = openId === record.strategyId;
                return (
                  <Fragment key={record.strategyId}>
                    <tr className={cn("border-t border-border align-top", muted && "opacity-70")}>
                      <td
                        className={cn(
                          "px-3 py-2",
                          muted && "border-l-2 border-dashed border-border-strong",
                        )}
                      >
                        <ClassChip letter={badge.letter} marker={badge.marker} />
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-medium leading-snug">{record.topic}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {record.subject} · {record.exam}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <ScopeChip scope={record.viewScope} />
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {BASIS_LABEL[record.priorityBasis]}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {PROVENANCE_LABEL[record.provenanceStatus]}
                      </td>
                      <td className="px-3 py-2">
                        <QuestionChip data={record.questionData} />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col items-start gap-1">
                          {record.sourceConflict ? (
                            <ConflictBadge conflict={record.sourceConflict} />
                          ) : null}
                          <AmbiguityBadge count={ambiguousCount(row)} />
                          {!record.sourceConflict && ambiguousCount(row) === 0 ? (
                            <span className="text-xs text-subtle">—</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={`oncelik-detail-${record.strategyId}`}
                          onClick={() => setOpenId(open ? null : record.strategyId)}
                          className="rounded-[var(--radius-sm)] border border-border px-2 py-1 text-xs text-primary hover:bg-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                        >
                          {open ? "Kapat" : "Detay"}
                        </button>
                      </td>
                    </tr>
                    {open ? (
                      <tr id={`oncelik-detail-${record.strategyId}`} className="border-t border-border">
                        <td colSpan={8} className="bg-bg px-4 py-3">
                          <RecordDetail row={row} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
