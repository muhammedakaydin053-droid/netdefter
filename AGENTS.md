# AGENTS.md — NetDefter (YKS Takip Sistemi)

## Repo layout

- `app/` — the actual project (TanStack Start + React 19 + Vite 8 + Tailwind 4 + TypeScript).
- `uploads/` — inbound files from the user (see "File transfer" below). Gitignored.
- `upload_server.py` — throwaway file-receiving server on port 12000.
- `proxy.py` — raw-TCP reverse proxy: port 12001 → dev server 8080.

The Grok-generated workspace zip extracted into `app/`; nothing else is tracked yet
(the root git repo still has zero commits).

## Commands (run from `app/`)

```bash
npm install
npm run dev          # dev server on 0.0.0.0:8080 (the live-preview contract)
npm run typecheck    # tsc --noEmit
npm test             # node --test over scripts/ + src/ (data, budget, engine helpers)
npm run test:plan    # program-simulation tests (needs vite; runs separately from npm test)
npm run lint         # eslint .
npm run build        # vite build + db:migrate (Vercel/Nitro preset)
npm run check:auth   # asserts dev and build agree on the auth flag
npm run archive      # regenerate the auditor zip from a committed ref
npm run archive:check # verify the committed archive against its source commit
```

## Auditor archive

`npm run archive` regenerates the source snapshot the auditor downloads
(`app/public/netdefter-kaynak.zip`) from a COMMITTED ref via `git archive`
(default `HEAD`, or `--ref <ref>`). The zip, `ZIP-icerigi.txt` and
`ARSIV-BILGISI.txt` come from one run, so they always describe the same source
version; `ARSIV-BILGISI.txt` records the source commit and the SHA-256.

- The archive is a tracked file, so it cannot be part of the commit it is built
  from: commit the code, then run `npm run archive` and commit the archive as a
  separate commit. That is expected, not a bug.
- `npm run archive:check` reads the source commit from `ARSIV-BILGISI.txt`,
  rebuilds the zip from that commit, and compares content. It passes both before
  and after the archive is committed, and fails (exit 1) if the metadata commit
  is missing, the zip drifted, or a mirror (the root `ZIP-icerigi.txt`,
  `app/.vercel/output/static/`) is stale.
- `git archive` never emits `.git`; extra excludes drop `app/.grok/**`,
  `proxy.py`, `upload_server.py`, dotfiles, `app/AGENTS.md` and the archive's
  own outputs. Writes are atomic, so a failed run leaves the previous archive in
  place.

## Domain logic you must not break

- **Exam anchor.** `DEFAULT_SETTINGS` in `src/lib/smart/types.ts` pins `examDate`
  `"2027-06-19"` (TYT, Cumartesi) and `programStart` `"2026-11-27"` (Cuma). The whole
  plan engine reads these; do not hardcode a different date elsewhere.
- **Curriculum is the single source of truth for topics.** `src/data/curriculum.json`
  (235 records / 188 topics) is ordered per subject, and `src/data/sequence.ts`
  derives study order from that file order. Adding a topic means appending to the
  right `exam|subject` block so `orderIndex` stays meaningful.
- **Splitting a merged row means retiring its journal group.** `mergedFrom` marks
  an approved merge group; `store.ts checkedMergedGroups()` fails closed on a
  count mismatch (39 groups / 99 sources). When a merged row is split into named
  rows, add its id to `RETIRED_MERGED_GROUPS_V<n>`, bump `MIGRATION_VERSION`,
  add an `upgradeStateV<n-1>ToV<n>`, and map every old id (canonical **and**
  `mergedFrom` sources still sitting in the archive) in `ROW_REMAP_V<n>` — plus
  `SPLIT_SEEDS_V<n>` when one old row becomes several. Otherwise an existing
  v3 journal is rejected on import and the old data falls back to the archive.
- **Phase math lives in `src/data/timeline.ts`** and is pure (no `@/` imports,
  no JSON) so `node --test` can load it directly. `sequence.ts` re-exports it.
  Five phases; the last 14 days never open new topics. Keep the math there —
  duplicating it inside `engine.ts` is what previously caused drift.
- **Reference integrity.** Every topic referenced by `roadmap.ts` / `guaranteed.ts`
  must exist in `curriculum.json`. Verify with a grep-and-compare before
  committing; a missing reference silently drops a topic from the plan.
- **Distribution data (`src/data/distribution.ts`) is independent of the
  curriculum.** `DISTRIBUTION` rows are *not* required to exist in
  `curriculum.json` (10 rows already don't, e.g. `AYT Matematik / Temel
  Kavramlar`). Where the source table is finer-grained than NetDefter, the row
  keeps the source's own topic label so no number is split or invented. So the
  `references.test.ts` curriculum check does **not** cover distribution rows —
  validate them by hand.
- **Year-column meaning.** `DIST_YEARS = [2018…2026]`. The source PDFs are
  per-subject: AYT Matematik/Geometri span 2018–2025 (8 columns), while
  **AYT Fizik/Kimya/Biyoloji span 2019–2025 (7 columns)** — their `counts`
  arrays are `[null, 2019…2025, null]`. 2026 is `null` everywhere (no source rows).
- **Source data quirks are preserved, not "fixed".** The Reyhanlı AYT Kimya
  table sums to 14–16 per column against its own printed total of 13 (13
  questions/year). Values were transcribed as-is; the discrepancy is documented
  in `DIST_SOURCE.note`. Do not silently adjust source figures.
- **Daily budget math lives in `src/lib/smart/budget.ts`** and is pure (no `@/`
  imports, no JSON) so `node --test` loads it directly. `splitBudget`,
  `slotsPerDay` and `capacity` are the only place the "how much fits in a day"
  question is answered. Do not re-derive it inline in `engine.ts`.
- **Cumulative counts: `null` = bilinmiyor, `0` = girildi.** `addCounts` sıfır
  deltayı yutar (`null + 0 = null`), bu yüzden oturumdan gelen alanlar
  `sessions.ts` içindeki `mergeCount` ile yazılır. `addSession`,
  `updateSession` ve `removeDailyEntry` sonrası üçlü `normalizeCounts3` ile
  kapatılır: toplam yok/0 ise doğru/yanlış da boşaltılır. Aksi hâlde
  "Toplam 0 iken doğru/yanlış girilmiş" geçersiz durumu doğar ve satır elle
  onarılamaz hâle gelir (Konular'daki "Sıfırla" düğmesi bu yüzden var).

## The planning bug class that keeps coming back

`buildDailyPlan` decides what a day contains, then `freeWindows` lays the tasks
into clock slots **in list order**, dropping whatever no longer fits. Three
independent mistakes all produce the same symptom — the program produces a
schedule for a few days and then stops opening new topics:

1. **Task order.** New-topic tasks must be pushed *before* reviews and
   question-solving tasks. If they go last, the fixed paragraph + problem tasks
   eat the budget and no new topic ever gets a slot.
2. **Review cap.** Three reviews at 55 min (70 if kritik) plus paragraph (50)
   plus problem (50) is 265 min against a 240 min budget. `splitBudget` reserves
   a slice for new topics and caps reviews at the remainder.
3. **Capacity model.** `planPace` must subtract Sundays, mock weekdays and the
   100 min of fixed daily tasks, and must stop counting once the phase closes
   new topics. `capacity()` in `budget.ts` does this.

`src/lib/smart/engine.plan.test.ts` simulates the whole program and asserts that
every non-Paragraf/Problemler topic is actually taught before the exam. It needs
`vite` for module resolution, so it runs via `npm run test:plan`, not `npm test`.
When touching `buildDailyPlan` or `planPace`, run it.

## Two things that will bite you

**1. Vite `allowedHosts`.** The platform preview proxy forwards the public
runtime hostname, so without `server.allowedHosts` every request through the
public URL returns `403 Blocked request. This host is not allowed.` The dev
server works fine on localhost, which makes this look like a proxy problem when
it is not. `vite.config.ts` now allows `*.prod-runtime.all-hands.dev`.

**2. `npm test` is cwd-sensitive.** `scripts/grok-pwa-plugin.test.mjs` asserts
template-default naming ("Wild Race", "Solo"). `injectGrokPwaHead` falls back to
`process.cwd()` and reads `src/lib/og/site.json`, which names this app
`"NetDefter"` — that title wins and breaks 6 tests. From an empty directory the
suite is 47/47; from `app/` it was 41/47. Fixed by passing an explicit
`cwd: EMPTY_CWD` (a mkdtemp dir) in those tests. Any new test asserting default
naming needs the same isolation.

## File transfer

The user cannot attach files over 3 MB and the GitHub token here is a scoped
integration token — it cannot create repos or gists, and the user's account owns
no repos. So inbound files come through the upload server instead:

- Browser form: `https://work-1-hwzlkmoflhdcqavl.prod-runtime.all-hands.dev/`
- `curl -T file.zip https://work-1-.../upload/file.zip`
- Lands in `uploads/`; 100 MB cap.

Multipart parsing in `upload_server.py` strips exactly one trailing `\r\n` from
each part — do not use `rstrip(b"\r\n")`, which silently corrupts files that
end in newline bytes.

## Live preview

- `https://work-2-hwzlkmoflhdcqavl.prod-runtime.all-hands.dev/` → `proxy.py` (12001) → Vite (8080).
- Restarting Vite requires `allowedHosts` to stay in place, or the public URL 403s again.
- `app/startup.sh` must `cd` to the real project dir (`/workspace/project/app`),
  not `/workspace` — the platform runs it after a hibernate/revive.

## Verification that actually catches problems

`node scripts/browser-smoke.mjs <url> <out.png>` drives real Chromium and reports
per-viewport status, console errors, page errors and horizontal overflow. All 9
routes pass clean on desktop (1280×800) and mobile (390×844). Needs
`npx playwright install chromium` once per sandbox.

## Konu anlatımı sınav kimliği (Faz 1–4)

`DailyRow` sınav bilgisini yalnız `topicId` içinde taşıyabiliyordu; o alan eski
kayıtlarda, elle girilen Günlük satırlarında ve `unlockTopic` sonrasında yoktu.
Eski `taughtTopics` her satırı TYT+AYT'ye birlikte yazdığı için bir TYT anlatımı
aynı adlı AYT konusunu da bloke ediyordu (ölçüm: 8 AYT konusu hiç açılmıyordu).

- Tek çözümleyici: `src/lib/topic-link.ts` (`resolveTopicKeys`, `gateKeys`).
  Veri değiştirmez; sınav kimliğini yalnız `topicRefs` → `topicId` → müfredat
  sırasıyla çözer. İki kaynak çelişirse hiçbiri kullanılmaz.
- `DailyRow.topicRefs?: string[]` = `sınav|ders|konu`, en fazla 2. Muhasebe
  anlamı yoktur; `topicId`/`origin`/`applied` ile karıştırılmamalıdır.
- `unlockTopic` muhasebe bağını çözerken `topicRefs`'i korur. `addSession` de
  yazar. Yeni "Konu anlatımı" satırı açık bağ olmadan oluşturulamaz/çevrilemez
  (`addDaily`/`updateDaily` guard); onarım `linkLectureTopic` iledir.
- Kimliksiz + iki sınavda ortak çift = KARANTİNA: iki anahtar da `avoid`a girer,
  yalnız o çift etkilenir. Tek sınavlı çift müfredattan güvenle bağlanır.
- `taughtTopics` yalnız bu kapıyı kullanır; ikinci tüketici (`engine.ts` AYT
  sıralaması) Faz 5'e kadar DEĞİŞTİRİLMEZ.
- Testler: `topic-link.test.ts` (saf), `store.topic-link.test.ts` (store/yedek),
  `smart/engine.resolver.test.ts` (213 gün, gerçek `addSession`, eski/yeni kapı).

## AYT kapısı ve kotası (Faz 5B)

AYT ilk turu 23.04.2027'ye yetişmiyordu: kapı "ustalık" (Bitti + 15 soru + %70)
istediği için planın tek pratik yazdığı çok alt konulu TYT konuları hiç
"ogrenildi" olmuyor, Fizik/Kimya/Biyoloji kapıları kapanık kalıyordu.

- Kapı ölçütü artık ANLATILDI: `roadmap.ts topicLectured` = tüm alt satırlar
  `status !== "Başlamadım"` VEYA günlükte çözülmüş "Konu anlatımı" kaydı var.
  Tek kaynak `topic-link.ts lecturedKeys`; `engine.ts taughtTopics` da onu
  kullanır (iki ayrı "anlatıldı" tanımı yok).
- Kota kuralı TEK yerde: `engine.ts aytRoundGate(tytUnstarted, today)`.
  `AYT_ROUND_THRESHOLD = 3`, `AYT_GATE_SAFETY_DATE = "2027-02-08"`.
  ≤3 anlatılmamış TYT konusu → 2 slot; emniyet tarihi → 1 slot; aksi hâlde 0.
  `planPace` bu kotayı kullanır; TYT kotası `tytPerDayTarget`ı aşmaz (pratik
  kuyruğu şişmesin), son 20 konuda AYT kapalıyken +1 telafi slotu vardır.
- `Bitti` + `total=0` konuya pratik yazılabilir (`addTask` istisnası); aksi
  hâlde konu ve aynı dersin sonraki konuları kalıcı kilitleniyordu.
- İkinci tüketici `engine.ts lastLectureBySubject`: yalnız `gateKeys` ile
  çözülen AYT anahtarları. Eski "ders+konu TYT'de varsa atla" heuristiği ortak
  konularda gerçek AYT anlatımını da atlıyordu.
- `aytMockReady` AYT tam denemesi için %15 kapsam tabanı ister (kapılar erken
  açıldığında TYT önceliği bozulmasın).
- Ölçüm (213 gün, %78, 25.11.2026 başlangıcı — ESKİ ölçüm): anlatım 115/69,
  mükerrer 0, kapasite aşımı 0. 26.11.2026 başlangıcında aynı test koşumu
  `teachingDays = 114` veriyor. "AYT 19.03.2027" değeri tek koşum ölçümüdür ve
  güncel/sabit sonuç olarak kullanılmamalıdır (senaryosu doğrulanmadı).
  Pratiği ≥3 gün geciktiren öğrencide hedefler tutmaz (sert sıra kuralı
  ustalık istiyor) — açık risk, Faz 5C.
- Testler: `smart/ayt-gate.test.ts` (kural + 4 senaryo).

### 08.02.2027 — üç ayrı kavram (karıştırılmamalı)

| Kavram | Değer | Kaynak |
|---|---|---|
| TYT iç tempo çapası | 2027-02-08 | `targets.ts tytPaceAnchor` |
| AYT kapı emniyet tarihi | 2027-02-08 | `engine.ts AYT_GATE_SAFETY_DATE` |
| TYT görünür ilk tur hedefi | 2027-02-15 | `targets.ts tytRound1` |
| AYT görünür ilk tur hedefi | 2027-04-23 | `targets.ts aytRound1` |

Sınavlar: TYT 2027-06-19, AYT 2027-06-20. Program başlangıcı: 2026-11-26.

### Günlük kararlar (kaynaktan doğrulanmış)

| Kural | Değer | Kaynak |
|---|---|---|
| Günlük bütçe | 330 → 390 → 480 dk | `budget.ts:36-38` |
| Konu anlatımı | 55 dk | `budget.ts:16 TOPIC_MINUTES` |
| Sabit günlük süre (paragraf + problem) | 100 dk | `budget.ts:22 FIXED_DAILY_MINUTES` |
| AYT ders bekleme tavanı | 10 gün | `engine.ts AYT_MAX_WAIT_DAYS` |
| SRS basamakları | 0, +3, +7, +14, +30, +45 (tavan 45) | `smart/srs.ts` |

### Komutlar

```
npm test            # birim testleri
npm run test:plan   # plan motoru testleri
npx tsc --noEmit
npx eslint src
```

## Açık araştırma riskleri

### R1 — `taughtTopics` test kapsamı

Üretim mimarisinde `taughtTopics` ve `gateKeys` tutarlı bir kaynak kullanıyor.
Bununla birlikte mevcut test çağrılarında dolu `taughtTopics` senaryosu
doğrulanmış değil. Bazı testler açıkça `new Set()` geçiriyor, bazıları
dokuzuncu argümanı hiç geçmiyor. Bu nedenle dolu geçmiş verisiyle davranışın
doğrulanması **açık test kapsamı eksiğidir**.

### R2 — AYT tekrar yerleştirmesi

`selectFairReviews` (`engine.ts`) mevcut tekrar seçim mekanizmasıdır;
`selectFairReviews(out, 8)` çağrısı vardır. AYT tekrar adaylarının seçim ve
günlük plana yerleşme akışı ayrıca araştırılmalıdır. Aday, seçilen ve
yerleşen tekrar sayıları arasındaki fark araştırılması gereken bir konudur.
Mevcut ölçümler **tek koşum ve belirli senaryoya bağlıdır**; tek başına kök
neden veya kesin performans kaybı kanıtı değildir. **R2 çözülmüş kabul
edilmemelidir.**

## Ders zinciri: başlama ≠ ustalık (Faz 5C)

Faz 5B'de kalan iki risk (pratiği geciktiren öğrenci, "Bitti" işaretleyip soru
girmeyen öğrenci) tek bir nedenin belirtisiydi: ders içi sıra kapısı USTALIK
istiyordu (`Bitti` + ≥15 soru + %70). Pratik birkaç gün gecikince ya da konu
yanlışlıkla "Bitti" işaretlenip soru girilmeyince dersin TÜM zinciri donuyordu.

- Sıra kapısı artık BAŞLAMA ister (`sequence.ts orderAllowed`): önceki konular
  `Başlamadım` değilse sonraki açılır. Ustalık eşiği DEĞİŞMEDİ
  (`progress.ts learningStage`): `Bitti` tek başına "öğrenildi" demek değil.
- Bekleyen pratik birikimi dersi tamamen KİLİTLEMEZ: birikim ≥2 ise o derste
  günde en fazla 1 yeni konu açılır (eski kod 0 açıyordu).
- Sıra atlamasını önleyen ayrıntı: aynı gün ÜRETİLEN ama bütçeye sığmayıp düşen
  konu `chainStarted`a EKLENMEZ. Eklenince sıradaki konu aynı gün açılıyor,
  önceki konu hiç anlatılmıyordu (ölçüm: "Maddenin Halleri" atlanıp
  "Doğa ve Kimya" anlatıldı).
- `tier` artık yerleştirmede GERÇEKTEN kullanılıyor (kararlı sıralama):
  0 sabit günlük işler + yeni konu/pratik, 1 eksik kapatma, 2 SRS tekrarı.
  Önceden yalnız taşınıyordu; bütçe dolunca eksik kapatma hep düşüyordu.
  Sabit işler (Paragraf, Problemler, yanlış analizi, hedefli soru) `tier: 0`.
- Eksik kapatma sırası: en uzun süredir dokunulmayan takılı konu önce (eşitlikte
  düşük başarı). Salt başarı sırası diğer takılı konuları günlerce bekletiyordu.
- Ölçüm (213 gün, `sim5e`): S1 08.02/19.03, S2 (2g gecikme) 08.02/24.03,
  S3 (3g) 08.02/24.03, S4 (5g) 08.02/19.03, S5 (Bitti+0 soru) 16.01/01.03,
  S6 (TYT'de 4 takılı) 05.02/08.04. Hepsi hedef içinde; mükerrer 0, aşım 0.
  Pratiği 5 gün geciktiren senaryo Faz 5B'de AYT'yi 05.04'e taşıyordu.
- BİLİNEN SINIR: %50–60 başarıda zincir ilerlediği için takılı bir konu
  rotasyonda seyrekleşir (ölçüm: 30 günde 3 görev; ilk 13 günde 10 görevsiz gün).
  Konu kaybolmaz ama günlük 8 görev tavanı + bütçe nedeniyle sık işlenemez.
  Bu yüzden eski "≤4 gün görevsiz" testi ≤12'ye çekildi; gerçek çözüm ayrı bir
  faz (öncelik/tavan) işidir.
- Testler: `smart/progression.test.ts` (11 test: başlama kapısı, sıra öneki,
  Bitti+0, ustalık eşiği, AYT kapısı, TYT→AYT sızıntısı), güncellenen
  `engine.plan.test.ts` sıra testleri (ustalık → başlama) ve
  `ayt-gate.test.ts` S2/S3 (artık hedef tutuyor).

## Tekrar dengelemesi (Faz 5F.3)

- `dueReviews` adayları `exam|subject|topic` başına YAPILMIŞ tekrar sayısına göre sıralar (az tekrar alan önde).
- 5C takılı konular (`recoveryKeys`) her zaman ilk sırada; tek kaynak `recoveryRows`, ham başarı hesabı tekrarlanmaz.
- Sayaç `daily.topicRefs` ile tutulur. `topicRefs` yoksa ve sınav belirsizse kayıt SAYILMAZ (yanlış sınava yazılmaz).
- `buildDailyPlan`, `recoveryRows/recoveryKeys` bloğunu `dueReviews` çağrısından ÖNCE hesaplar.
- Sıralama kararlıdır: eşitlikte `rankTopics` sırası korunur. Test: `src/lib/smart/review-balance.test.ts`.

## Günlük görev tavanı (Faz 5F.1)

- Tavan KESİN: normal gün **8**, pazar **5** (deneme ve Paragraf/Problemler dahil).
- `addTask` içinde `>=` kullanılır; ayrıca 2. geçiş (doğrudan `tasks`'a ekler),
  yerleştirme döngüsü ve "Senaryo A" ekstra tekrar döngüsü de aynı tavanı denetler.
- Eski `> 8` kontrolü 9. görevi ekliyordu (ölçüm: %50 senaryoda 58 gün).
- `tasks` ara listesi 8'i aşabilir (sabit/rotin/hedefli görevler doğrudan push edilir);
  garanti **plana yerleşen** görev sayısı içindir. Test: `src/lib/smart/task-limit.test.ts`.

## SRS tekrar tarihi (Faz 5E)

Faz 5D'nin kök nedeni: `reviewDate` yalnız BOŞSA yazılıyordu (`store.ts`
`addSession`/`updateTopic`), hiçbir yerde ilerletilmiyordu. `dueReviews`
`dates[0] || autoDue` kullandığı için ilk pratikten sonra her konu kalıcı
"gecikmiş" kalıyor, SRS merdiveni (1/3/7/14/30/45) hiç çalışmıyordu.

- Çekirdek `src/lib/smart/srs.ts` (SAF): `SRS_STEPS`, `srsIntervalDays`,
  `srsStepIndex`, `nextReviewDate`, `reviewDays`. `engine.ts` bunları yeniden
  dışa aktarır (eski import yolları korunur).
- Basamak ilerlemesi TAMAMLANMIŞ "Tekrar" oturumlarından türetilir; ayrı sayaç
  alanı YOK. `completedReviews` = bu oturumdan önceki FARKLI tekrar günü sayısı
  → aynı gün iki kayıt basamağı iki kez artırmaz (idempotent).
- Basamaklar SIRAYLA tüketilir (5E.1): ilk pratik +1 gün (0. basamak), sonra
  +3, +7, +14, +30, +45 (tavan). Hiçbir basamak atlanmaz; durum (`Bitti` /
  `Çalışıyorum`) basamağı değiştirmez, yalnız başarı oranı aralığı ölçekler.
- Yalnız `kind === "Tekrar"` tarihi ilerletir. Konu anlatımı, soru çözümü ve
  yanlış analizi dokunmaz.
- Oturum DÜZENLEME/SİLME tarihi yeniden üretir (`reviewDateFromSessions`):
  kalan tekrarların son günü + basamak; hiç tekrar kalmadıysa ilk tekrar
  tarihine dönülür. Manuel tarih bu işlemlerde de korunur.
- SİLME `lastStudy`'yi de yeniden hesaplar (`lastStudyFromDaily`, Faz 5E.2):
  kalan günlük kayıtların en son tarihi; kayıt kalmadıysa `""` (eski tarih
  KORUNMAZ). `removeDailyEntry` içinde tek yerde yapılır → `removeSession` ve
  `removeDaily` aynı davranır. Kayıt yoksa otomatik `reviewDate` de `""` olur.
  Sonuç: elle girilmiş `lastStudy` (oturum kaydı olmadan) son oturum silinince
  kaybolur — model manuel/otomatik ayrımını tutmuyor (bilinen sınır).
- `TopicRow.reviewSource?: "auto" | "manual"` (opsiyonel, migration YOK).
  Arayüzden tarih yazmak (`updateTopic` içinde `reviewDate` alanı) `"manual"`
  işaretler ve otomatik hesap EZMEZ; tarihi temizlemek (`""`) otomatiğe döner.
  Eski kayıtlarda alan yoktur: kaynak güvenilir bilinemediği için tahmini
  dönüşüm yapılmadı; tanımsız = otomatik davranır ve yalnız tamamlanan bir
  "Tekrar" oturumunda ilerler (geçiş güvenli).
- Arayüz (`konular.tsx`): "Tekrar" kolonunda kaynak göstergesi — `Manuel`
  (tıklanınca otomatiğe döner) / `Oto` / `Oto*` (kaynak kayıtlı değil, eski
  kayıt). Tarihi elle yazmak manuel yapar.
- Tekrar SEÇİM sırası DEĞİŞMEDİ (`rankTopics` puan sırası). Sıralamayı tarihe
  veya "en uzun süredir dokunulmayan"a çevirmek denendi: 5C'nin takılı konu
  garantisini bozuyor (ölçüm: 30 günde 4 görev → 0). Zayıf konu tarihi gelsin
  gelmesin listeye girdiği için SRS tarihi tek başına rotasyon üretmez; bu
  bilinen sınırdır (kapasite/tekrar kotası ayrı faz).
- Ölçüm (213 gün, A varyantı): ilk tur tarihleri DEĞİŞMEDİ (%78: 08.02/19.03).
  %78'de tekrar aralığı p90 2 → 45 gün (merdiven gerçekten çalışıyor); en çok
  seçilen konunun tüm tekrarlardaki payı %1.5. %50-60'ta eksik kapatma rotasyonu
  baskın (tarih yalnız "Tekrar" turlarında ilerler), pay ~%21'de kalır. %70
  sınırında konu ustalık eşiğinde salındığı için pay %41'e çıkar — bilinen
  sınır. 184 konudan %78'de 103'ü, %50'de 23'ü en az bir tekrar aldı (kapasite).
- Testler: `src/lib/store.srs.test.ts` (24 test: tam basamak dizisi, başarı
  ölçeklemesi, aynı gün, düzenleme/silme ile yeniden üretim, manuel koruma,
  otomatiğe dönüş, eski kayıt, yedek, TYT/AYT kimliği, seçim kuralları).
- Ölçüm 5E.1 (tam dizi): ilk tur tarihleri ve kapasite 5E ile AYNI (08.02/19.03;
  ort. 332, maks. 470, aşım 0). D varyantı yine yalnız %50-60'ta devreye giriyor.

## v4 göçü — konu anlatımı kimliği (günlük `topicId`)

- Ana konu birleşmesi (AYT Kimya Dengesi) satır kimliklerini değiştirir. Göç
  sırasında `daily.topic` metni (`TOPIC_REMAP_V4`) ve `topicRefs` düzeltilip
  `daily.topicId` ATLANIRSA `resolveTopicKeys` kaydı `mismatch` sayar: kimlik
  eski ana konuyu, metin yenisini gösterir → kayıt karantinaya düşer ve konu
  "anlatıldı" bilgisi kaybolur (aynı konu yeniden anlatılır). Üç alan BİRLİKTE
  eşlenmeli: `ROW_REMAP_V4[topicId]`, aksi halde `TOPIC_REMAP_V4` ile yalnız
  ana konu parçası çevrilir (`remapTopicId`).
- Doğrulama `src/lib/store.split.test.ts` → "göç sonrası konu anlatımı kimliği
  hâlâ çözülebilir (karantina yok)": bağlı kayıt, yalnız alt konu kimliği
  değişen kayıt ve eski/bağsız kayıt için `resolveTopicKeys` anahtarı boş
  olmamalı ve `reason` `mismatch` olmamalı.
- Tarayıcı doğrulaması (gerçek migrasyon): v3 şeklinde durum yaz → /gunluk
  "kimlik çelişkili" bandı çıkmamalı (satırlar "bağlı"). Arşivin BOŞALMASI
  beklenmez (gerçek yedekte 74 → 63 kaldı): ölçüt, anlamlı kayıtların
  korunması, birleşen satırın toplamlarının değişmemesi ve /program'da
  dondurulmuş günün yeni konu adıyla görünmesi. Deney verisi iş sonunda SİLİNİR.
