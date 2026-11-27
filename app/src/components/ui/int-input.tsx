import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { decideIntInput } from "@/lib/calc";

/**
 * Tam sayı girişi — soru sayısı alanları için.
 *
 * `NumInput` (input.tsx) DEĞİŞMEDİ: 27 kullanımı ondalık kabul etmeye devam eder.
 * Bu bileşen yalnız soru sayısı yazılan yerlerde kullanılır (deneme ekranı,
 * konular tablosu) ve şu sözleşmeyi uygular:
 *
 *  - Yazarken yalnız YEREL taslak (`draft`) değişir; store'a yazılmaz. Böylece
 *    limit 10 olan alana `12` yazarken ara değer `1` kaydedilmez (D-1).
 *  - Commit tek noktada, alan düzenlemesi bitince (blur veya Enter) yapılır:
 *    geçerli tam sayı → `onChange`, boş → `null`.
 *  - Geçersiz taslak (negatif, ondalık, harf, `1e3`, limit/safe-int aşımı)
 *    store'a GÖNDERİLMEZ; kayıtlı değer korunur, taslak ve hata mesajı
 *    kullanıcı düzeltebilsin diye ekranda kalır.
 *  - Dış `value` değişince taslak senkronlanır ve eski hata temizlenir.
 *  - Kayıt değişince taslak taşınmasın diye satırlar `key` ile ayrıştırılmalıdır.
 */
export function IntNumInput({
  value,
  onChange,
  limit,
  label,
  invalid,
  title,
  validate,
  disabled,
  readOnly,
  className,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  /** İzin verilen en büyük tam sayı (ders/soru sınırı). */
  limit?: number;
  label?: string;
  /** Dış veri geçersizse kırmızı çerçeve (ör. import edilmiş eski kayıt). */
  invalid?: boolean;
  title?: string;
  /**
   * Alanlar arası kural (ör. doğru + yanlış ≤ soru). Commit anında, store'a
   * yazmadan önce çağrılır; metin dönerse giriş reddedilir ve neden, iç
   * doğrulama hatalarıyla aynı yerde (`role="alert"` + `aria-describedby`)
   * gösterilir. Kural ortadan kalkınca hata kendiliğinden silinir.
   */
  validate?: (v: number | null) => string | null;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
}) {
  // Benzersiz, kararlı ID: aynı sayfadaki tüm IntNumInput'lar çakışmaz.
  // `useId` iki nokta üretebildiği için CSS-güvenli biçime indirgenir.
  const rawId = useId();
  const errorId = `int-error-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const [draft, setDraft] = useState(value == null ? "" : String(value));
  const [error, setError] = useState<string | null>(null);
  // Bu alanda commit denendi mi? Alanlar arası kural hatası yalnız kullanıcı
  // girişinden sonra gösterilir; kayıt yüklenirken kendiliğinden belirmez.
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    setDraft(value == null ? "" : String(value));
    setError(null);
    setAttempted(false);
  }, [value]);

  function commit() {
    setAttempted(true);
    const res = decideIntInput(draft, value, limit);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    if (validate?.(res.value)) return;
    const canonical = res.value == null ? "" : String(res.value);
    if (canonical !== draft) setDraft(canonical);
    if (res.commit) onChange(res.value);
  }

  // Kural her render'da yeniden değerlendirilir: başka alan düzeltilince
  // bayat mesaj kalmaz (ör. "soru yok" hatası, soru girilince kalkar).
  // Yalnız bu alanda commit denendiyse hesaplanır (tablo genelinde maliyet yok).
  const ruleError = attempted && validate
    ? (() => {
        const res = decideIntInput(draft, value, limit);
        return res.ok ? validate(res.value) : null;
      })()
    : null;
  const shownError = error ?? ruleError;

  const showError = shownError != null;

  return (
    <div className="min-w-0">
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        aria-invalid={showError || invalid ? true : undefined}
        aria-describedby={showError ? errorId : undefined}
        title={title ?? (showError ? shownError : undefined)}
        disabled={disabled}
        readOnly={readOnly}
        value={draft}
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={commit}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            commit();
          }
        }}
        className={cn(
          "h-9 w-full min-w-16 rounded-[var(--radius-xs)] border border-border bg-surface px-2 text-center text-sm tabular-nums",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
          (showError || invalid) && "border-red-500 text-red-600",
          className,
        )}
      />
      {showError ? (
        <p id={errorId} role="alert" className="mt-0.5 text-[10px] leading-tight text-red-600">
          {shownError}
        </p>
      ) : null}
    </div>
  );
}
