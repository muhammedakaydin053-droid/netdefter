#!/usr/bin/env node
/**
 * NetDefter — 7 grup konu birleştirme migration'ı (M1)
 *
 * Kullanım:
 *   node scripts/migrate-7-groups.mjs <yedek.json> [--write] [--reconstruct-journal]
 *   node scripts/migrate-7-groups.mjs --selftest
 *
 * Varsayılan mod DRY-RUN'dur: hiçbir dosya yazılmaz, yalnız rapor üretilir.
 *   --write                : "<yedek>-migrated.json" üretir; hedef varsa ÜZERİNE YAZMAZ.
 *   --reconstruct-journal  : yalnız EKSİK journal kaydını yeniden üretir
 *                            ("reconstructed": true, appliedAt: null).
 *   --selftest             : sentetik veriyle izole testler (yedek okumaz, dosya yazmaz).
 *
 * SRS hesabı YENİDEN YAZILMAZ. Gerçek `src/lib/smart/srs.ts` modülü Vite SSR ile
 * yüklenir; böylece `Math.round` davranışı uygulamayla birebir aynı kalır.
 *
 * Orijinal yedek hiçbir koşulda değiştirilmez.
 */
import {
  readFileSync,
  writeFileSync,
  existsSync,
  linkSync,
  unlinkSync,
  mkdtempSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BACKUP_FORMAT = "netdefter-yks-backup";
const BACKUP_VERSION = 1;
const MIGRATION_VERSION = 1;

/**
 * Sabit birleştirme kapsamı. Kimlikler yedekteki sıradan DEĞİL, buradan gelir.
 */
const GROUPS = [
  {
    label: "TYT Türkçe — Sözcükte Anlam",
    canonicalId: "TYT|Türkçe|Sözcükte Anlam|Gerçek, mecaz ve terim anlam",
    sources: [
      "TYT|Türkçe|Sözcükte Anlam|Gerçek, mecaz ve terim anlam",
      "TYT|Türkçe|Sözcükte Anlam|Eş anlam, zıt anlam, eş seslilik",
      "TYT|Türkçe|Sözcükte Anlam|Deyimler ve atasözleri",
      "TYT|Türkçe|Sözcükte Anlam|Söz yorumu",
    ],
  },
  {
    label: "TYT Türkçe — Cümlede Anlam",
    canonicalId: "TYT|Türkçe|Cümlede Anlam|Cümle yorumu",
    sources: [
      "TYT|Türkçe|Cümlede Anlam|Cümle yorumu",
      "TYT|Türkçe|Cümlede Anlam|Anlatım özellikleri",
      "TYT|Türkçe|Cümlede Anlam|Anlam ilişkileri (neden-sonuç, amaç, koşul)",
    ],
  },
  {
    label: "TYT Türkçe — Paragraf",
    canonicalId: "TYT|Türkçe|Paragraf|Konu ve ana düşünce",
    sources: [
      "TYT|Türkçe|Paragraf|Konu ve ana düşünce",
      "TYT|Türkçe|Paragraf|Yardımcı düşünce",
      "TYT|Türkçe|Paragraf|Paragrafta yapı",
      "TYT|Türkçe|Paragraf|Anlatım teknikleri",
      "TYT|Türkçe|Paragraf|Düşünceyi geliştirme yolları",
    ],
  },
  {
    label: "TYT Türkçe — Ses Bilgisi",
    canonicalId: "TYT|Türkçe|Ses Bilgisi|Ünlü ve ünsüz olayları",
    sources: [
      "TYT|Türkçe|Ses Bilgisi|Ünlü ve ünsüz olayları",
      "TYT|Türkçe|Ses Bilgisi|Hece bilgisi",
    ],
  },
  {
    label: "TYT Türkçe — Sözcük Türleri",
    canonicalId: "TYT|Türkçe|Sözcük Türleri|İsimler",
    sources: [
      "TYT|Türkçe|Sözcük Türleri|İsimler",
      "TYT|Türkçe|Sözcük Türleri|Zamirler",
      "TYT|Türkçe|Sözcük Türleri|Sıfatlar",
      "TYT|Türkçe|Sözcük Türleri|Zarflar",
      "TYT|Türkçe|Sözcük Türleri|Edat, bağlaç, ünlem",
    ],
  },
  {
    label: "TYT Türkçe — Fiiller",
    canonicalId: "TYT|Türkçe|Fiiller|Kip, kişi ve yapı",
    sources: [
      "TYT|Türkçe|Fiiller|Kip, kişi ve yapı",
      "TYT|Türkçe|Fiiller|Ek fiil",
      "TYT|Türkçe|Fiiller|Fiilde çatı",
    ],
  },
  {
    label: "TYT Türkçe — Sözel Mantık",
    canonicalId: "TYT|Türkçe|Sözel Mantık|Tablo ve grafik",
    sources: [
      "TYT|Türkçe|Sözel Mantık|Tablo ve grafik",
      "TYT|Türkçe|Sözel Mantık|Akıl yürütme",
    ],
  },
  {
    label: "TYT Geometri — Özel Üçgenler",
    canonicalId: "TYT|Geometri|Özel Üçgenler|Dik üçgen",
    sources: [
      "TYT|Geometri|Özel Üçgenler|Dik üçgen",
      "TYT|Geometri|Özel Üçgenler|İkizkenar üçgen",
      "TYT|Geometri|Özel Üçgenler|Eşkenar üçgen",
    ],
  },
  {
    label: "TYT Geometri — Özel Dörtgenler",
    canonicalId: "TYT|Geometri|Özel Dörtgenler|Paralelkenar",
    sources: [
      "TYT|Geometri|Özel Dörtgenler|Paralelkenar",
      "TYT|Geometri|Özel Dörtgenler|Dikdörtgen ve kare",
      "TYT|Geometri|Özel Dörtgenler|Eşkenar dörtgen ve deltoid",
      "TYT|Geometri|Özel Dörtgenler|Yamuk",
    ],
  },
  {
    label: "TYT Geometri — Çember ve Daire",
    canonicalId: "TYT|Geometri|Çember ve Daire|Çemberde açı",
    sources: [
      "TYT|Geometri|Çember ve Daire|Çemberde açı",
      "TYT|Geometri|Çember ve Daire|Çemberde uzunluk",
      "TYT|Geometri|Çember ve Daire|Dairede çevre ve alan",
    ],
  },
  {
    label: "TYT Geometri — Analitik Geometri",
    canonicalId: "TYT|Geometri|Analitik Geometri|Noktanın analitiği",
    sources: [
      "TYT|Geometri|Analitik Geometri|Noktanın analitiği",
      "TYT|Geometri|Analitik Geometri|Doğrunun analitiği",
    ],
  },
  {
    label: "TYT Geometri — Katı Cisimler",
    canonicalId: "TYT|Geometri|Katı Cisimler|Prizma ve küp",
    sources: [
      "TYT|Geometri|Katı Cisimler|Prizma ve küp",
      "TYT|Geometri|Katı Cisimler|Silindir",
      "TYT|Geometri|Katı Cisimler|Piramit ve koni",
      "TYT|Geometri|Katı Cisimler|Küre",
    ],
  },
  {
    label: "TYT Fizik — Madde ve Özellikleri",
    canonicalId: "TYT|Fizik|Madde ve Özellikleri|Kütle, hacim, özkütle",
    sources: [
      "TYT|Fizik|Madde ve Özellikleri|Kütle, hacim, özkütle",
      "TYT|Fizik|Madde ve Özellikleri|Dayanıklılık, adezyon, kohezyon, yüzey gerilimi",
    ],
  },
  {
    label: "TYT Fizik — Hareket ve Kuvvet",
    canonicalId: "TYT|Fizik|Hareket ve Kuvvet|Konum, yer değiştirme, sürat, hız",
    sources: [
      "TYT|Fizik|Hareket ve Kuvvet|Konum, yer değiştirme, sürat, hız",
      "TYT|Fizik|Hareket ve Kuvvet|Kuvvet, denge, Newton yasaları",
    ],
  },
  {
    label: "TYT Fizik — Isı ve Sıcaklık",
    canonicalId: "TYT|Fizik|Isı ve Sıcaklık|Isı, sıcaklık, genleşme",
    sources: [
      "TYT|Fizik|Isı ve Sıcaklık|Isı, sıcaklık, genleşme",
      "TYT|Fizik|Isı ve Sıcaklık|Hal değişimi, ısı alışverişi",
    ],
  },
  {
    label: "TYT Fizik — Basınç ve Kaldırma Kuvveti",
    canonicalId: "TYT|Fizik|Basınç ve Kaldırma Kuvveti|Katı, sıvı ve gaz basıncı",
    sources: [
      "TYT|Fizik|Basınç ve Kaldırma Kuvveti|Katı, sıvı ve gaz basıncı",
      "TYT|Fizik|Basınç ve Kaldırma Kuvveti|Kaldırma kuvveti",
    ],
  },
  {
    label: "TYT Fizik — Optik",
    canonicalId: "TYT|Fizik|Optik|Aydınlanma ve gölge",
    sources: [
      "TYT|Fizik|Optik|Aydınlanma ve gölge",
      "TYT|Fizik|Optik|Yansıma, düzlem ve küresel aynalar",
      "TYT|Fizik|Optik|Kırılma, mercekler, renk",
    ],
  },
  {
    label: "TYT Kimya — Atom ve Periyodik Sistem",
    canonicalId: "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller",
    sources: [
      "TYT|Kimya|Atom ve Periyodik Sistem|Atomun yapısı ve modeller",
      "TYT|Kimya|Atom ve Periyodik Sistem|Periyodik sistem ve periyodik özellikler",
    ],
  },
  {
    label: "TYT Kimya — Kimyasal Türler Arası Etkileşimler",
    canonicalId: "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)",
    sources: [
      "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Güçlü etkileşimler (iyonik, kovalent, metalik)",
      "TYT|Kimya|Kimyasal Türler Arası Etkileşimler|Zayıf etkileşimler (hidrojen bağı, van der Waals)",
    ],
  },
  {
    label: "TYT Biyoloji — Canlıların Temel Bileşenleri",
    canonicalId: "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)",
    sources: [
      "TYT|Biyoloji|Canlıların Temel Bileşenleri|İnorganik bileşikler (su, mineraller)",
      "TYT|Biyoloji|Canlıların Temel Bileşenleri|Karbonhidratlar ve yağlar",
      "TYT|Biyoloji|Canlıların Temel Bileşenleri|Proteinler, enzimler, nükleik asitler, vitaminler",
    ],
  },
  {
    label: "TYT Biyoloji — Hücre",
    canonicalId: "TYT|Biyoloji|Hücre|Hücre teorisi, prokaryot ve ökaryot",
    sources: [
      "TYT|Biyoloji|Hücre|Hücre teorisi, prokaryot ve ökaryot",
      "TYT|Biyoloji|Hücre|Organeller",
      "TYT|Biyoloji|Hücre|Hücre zarından madde geçişi",
    ],
  },
  {
    label: "TYT Biyoloji — Hücre Bölünmeleri",
    canonicalId: "TYT|Biyoloji|Hücre Bölünmeleri|Mitoz ve eşeysiz üreme",
    sources: [
      "TYT|Biyoloji|Hücre Bölünmeleri|Mitoz ve eşeysiz üreme",
      "TYT|Biyoloji|Hücre Bölünmeleri|Mayoz ve eşeyli üreme",
    ],
  },
  {
    label: "TYT Tarih — Orta Çağ'da Dünya",
    canonicalId: "TYT|Tarih|Orta Çağ'da Dünya|Orta Çağ'da siyasi ve sosyal yapılar",
    sources: [
      "TYT|Tarih|Orta Çağ'da Dünya|Orta Çağ'da siyasi ve sosyal yapılar",
      "TYT|Tarih|Orta Çağ'da Dünya|Orta Çağ'da tarım ve ticaret",
      "TYT|Tarih|Orta Çağ'da Dünya|Orta Çağ'da askerî organizasyon ve yaşam tarzları",
      "TYT|Tarih|Orta Çağ'da Dünya|İlk Çağ'ın sonlarından itibaren hukuki düzenlemeler",
    ],
  },
  {
    label: "TYT Tarih — İlk ve Orta Çağlarda Türk Dünyası",
    canonicalId: "TYT|Tarih|İlk ve Orta Çağlarda Türk Dünyası|Orta Asya Türk devletleri",
    sources: [
      "TYT|Tarih|İlk ve Orta Çağlarda Türk Dünyası|Orta Asya Türk devletleri",
      "TYT|Tarih|İlk ve Orta Çağlarda Türk Dünyası|Göktürk, Uygur ve diğerleri",
    ],
  },
  {
    label: "TYT Tarih — İslam Tarihi",
    canonicalId: "TYT|Tarih|İslam Tarihi|İslam medeniyetinin doğuşu",
    sources: [
      "TYT|Tarih|İslam Tarihi|İslam medeniyetinin doğuşu",
      "TYT|Tarih|İslam Tarihi|İlk İslam devletleri",
    ],
  },
  {
    label: "TYT Tarih — Türk-İslam Devletleri",
    canonicalId: "TYT|Tarih|Türk-İslam Devletleri|Türklerin İslamiyet'i kabulü",
    sources: [
      "TYT|Tarih|Türk-İslam Devletleri|Türklerin İslamiyet'i kabulü",
      "TYT|Tarih|Türk-İslam Devletleri|Karahanlı, Gazneli, Büyük Selçuklu",
    ],
  },
  {
    label: "TYT Tarih — Osmanlı Kuruluş ve Yükselme",
    canonicalId: "TYT|Tarih|Osmanlı Kuruluş ve Yükselme|Beylikten devlete",
    sources: [
      "TYT|Tarih|Osmanlı Kuruluş ve Yükselme|Beylikten devlete",
      "TYT|Tarih|Osmanlı Kuruluş ve Yükselme|Dünya gücü Osmanlı",
    ],
  },
  {
    label: "TYT Tarih — Osmanlı Yönetim ve Toplum",
    canonicalId: "TYT|Tarih|Osmanlı Yönetim ve Toplum|Merkez teşkilatı, timar, millet sistemi",
    sources: [
      "TYT|Tarih|Osmanlı Yönetim ve Toplum|Merkez teşkilatı, timar, millet sistemi",
      "TYT|Tarih|Osmanlı Yönetim ve Toplum|Klasik çağda toplum ve kültür",
    ],
  },
  {
    label: "TYT Tarih — Osmanlı'da Değişim",
    canonicalId: "TYT|Tarih|Osmanlı'da Değişim|Gerileme dönemi siyaseti",
    sources: [
      "TYT|Tarih|Osmanlı'da Değişim|Gerileme dönemi siyaseti",
      "TYT|Tarih|Osmanlı'da Değişim|Islahatlar ve Tanzimat",
    ],
  },
  {
    label: "TYT Coğrafya — Atmosfer ve İklim",
    canonicalId: "TYT|Coğrafya|Atmosfer ve İklim|Atmosfer, sıcaklık, basınç, rüzgar, nem",
    sources: [
      "TYT|Coğrafya|Atmosfer ve İklim|Atmosfer, sıcaklık, basınç, rüzgar, nem",
      "TYT|Coğrafya|Atmosfer ve İklim|İklim tipleri, Türkiye iklimi",
    ],
  },
  {
    label: "TYT Coğrafya — Yerin Yapısı",
    canonicalId: "TYT|Coğrafya|Yerin Yapısı|İç kuvvetler, levha tektoniği, deprem",
    sources: [
      "TYT|Coğrafya|Yerin Yapısı|İç kuvvetler, levha tektoniği, deprem",
      "TYT|Coğrafya|Yerin Yapısı|Dış kuvvetler, kayaçlar",
    ],
  },
  {
    label: "TYT Coğrafya — Ekonomik Faaliyetler",
    canonicalId: "TYT|Coğrafya|Ekonomik Faaliyetler|Tarım, hayvancılık, ormancılık",
    sources: [
      "TYT|Coğrafya|Ekonomik Faaliyetler|Tarım, hayvancılık, ormancılık",
      "TYT|Coğrafya|Ekonomik Faaliyetler|Sanayi, enerji, turizm, ulaşım",
    ],
  },
  {
    label: "AYT Matematik — Fonksiyonlar",
    canonicalId: "AYT|Matematik|Fonksiyonlar|Fonksiyon kavramı ve türleri",
    sources: [
      "AYT|Matematik|Fonksiyonlar|Fonksiyon kavramı ve türleri",
      "AYT|Matematik|Fonksiyonlar|Bileşke ve ters fonksiyon",
      "AYT|Matematik|Fonksiyonlar|Fonksiyonlarda dönüşümler",
    ],
  },
  {
    label: "AYT Matematik — Polinomlar",
    canonicalId: "AYT|Matematik|Polinomlar|Polinom işlemleri",
    sources: [
      "AYT|Matematik|Polinomlar|Polinom işlemleri",
      "AYT|Matematik|Polinomlar|Çarpanlara ayırma, kökler",
    ],
  },
  {
    label: "AYT Matematik — Eşitsizlikler ve Sistemler",
    canonicalId: "AYT|Matematik|Eşitsizlikler ve Sistemler|2. dereceden eşitsizlikler",
    sources: [
      "AYT|Matematik|Eşitsizlikler ve Sistemler|2. dereceden eşitsizlikler",
      "AYT|Matematik|Eşitsizlikler ve Sistemler|Denklem ve eşitsizlik sistemleri",
    ],
  },
  {
    label: "AYT Matematik — Trigonometri",
    canonicalId: "AYT|Matematik|Trigonometri|Yönlü açılar, trigonometrik fonksiyonlar",
    sources: [
      "AYT|Matematik|Trigonometri|Yönlü açılar, trigonometrik fonksiyonlar",
      "AYT|Matematik|Trigonometri|Toplam-fark ve iki kat açı",
      "AYT|Matematik|Trigonometri|Trigonometrik denklemler",
    ],
  },
  {
    label: "AYT Matematik — Türev",
    canonicalId: "AYT|Matematik|Türev|Türev tanımı, polinomsal fonksiyonların türevi",
    sources: [
      "AYT|Matematik|Türev|Türev tanımı, polinomsal fonksiyonların türevi",
      "AYT|Matematik|Türev|Türev uygulamaları (artan-azalan, ekstremum)",
    ],
  },
  {
    label: "AYT Matematik — İntegral",
    canonicalId: "AYT|Matematik|İntegral|Belirsiz integral (polinomsal)",
    sources: [
      "AYT|Matematik|İntegral|Belirsiz integral (polinomsal)",
      "AYT|Matematik|İntegral|Belirli integral ve alan",
    ],
  },
  {
    label: "AYT Geometri — Üçgenler",
    canonicalId: "AYT|Geometri|Üçgenler|Eşlik",
    sources: [
      "AYT|Geometri|Üçgenler|Eşlik",
      "AYT|Geometri|Üçgenler|Benzerlik",
      "AYT|Geometri|Üçgenler|Yardımcı elemanlar (açıortay, kenarortay, yükseklik)",
      "AYT|Geometri|Üçgenler|Üçgende alan",
      "AYT|Geometri|Üçgenler|Dik üçgen ve trigonometrik bağıntılar",
    ],
  },
  {
    label: "AYT Geometri — Özel Dörtgenler",
    canonicalId: "AYT|Geometri|Özel Dörtgenler|Paralelkenar, dikdörtgen, kare",
    sources: [
      "AYT|Geometri|Özel Dörtgenler|Paralelkenar, dikdörtgen, kare",
      "AYT|Geometri|Özel Dörtgenler|Eşkenar dörtgen, deltoid, yamuk",
    ],
  },
  {
    label: "AYT Geometri — Çember ve Daire",
    canonicalId: "AYT|Geometri|Çember ve Daire|Çemberde açılar",
    sources: [
      "AYT|Geometri|Çember ve Daire|Çemberde açılar",
      "AYT|Geometri|Çember ve Daire|Teğet ve kiriş",
      "AYT|Geometri|Çember ve Daire|Dairenin çevresi ve alanı",
    ],
  },
  {
    label: "AYT Geometri — Analitik Geometri",
    canonicalId: "AYT|Geometri|Analitik Geometri|Doğrunun analitik incelenmesi",
    sources: [
      "AYT|Geometri|Analitik Geometri|Doğrunun analitik incelenmesi",
      "AYT|Geometri|Analitik Geometri|Çemberin analitiği",
    ],
  },
  {
    label: "AYT Geometri — Katı Cisimler",
    canonicalId: "AYT|Geometri|Katı Cisimler|Prizma, küp, silindir",
    sources: [
      "AYT|Geometri|Katı Cisimler|Prizma, küp, silindir",
      "AYT|Geometri|Katı Cisimler|Piramit, koni, küre",
    ],
  },
  {
    label: "AYT Fizik — Hareket",
    canonicalId: "AYT|Fizik|Hareket|Bir boyutta sabit ivmeli hareket",
    sources: [
      "AYT|Fizik|Hareket|Bir boyutta sabit ivmeli hareket",
      "AYT|Fizik|Hareket|Atışlar (yatay, eğik, dikey)",
    ],
  },
  {
    label: "AYT Fizik — İndüksiyon ve Alternatif Akım",
    canonicalId: "AYT|Fizik|İndüksiyon ve Alternatif Akım|İndüksiyon, Faraday, Lenz",
    sources: [
      "AYT|Fizik|İndüksiyon ve Alternatif Akım|İndüksiyon, Faraday, Lenz",
      "AYT|Fizik|İndüksiyon ve Alternatif Akım|Transformatör, alternatör, AA devreleri",
    ],
  },
  {
    label: "AYT Kimya — Modern Atom Teorisi",
    canonicalId: "AYT|Kimya|Modern Atom Teorisi|Kuantum sayıları, orbitaller",
    sources: [
      "AYT|Kimya|Modern Atom Teorisi|Kuantum sayıları, orbitaller",
      "AYT|Kimya|Modern Atom Teorisi|Elektron dizilimi, periyodik özellikler",
    ],
  },
  {
    label: "AYT Kimya — Sıvı Çözeltiler",
    canonicalId: "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri",
    sources: [
      "AYT|Kimya|Sıvı Çözeltiler|Derişim birimleri",
      "AYT|Kimya|Sıvı Çözeltiler|Çözünürlük, koligatif özellikler",
    ],
  },
  {
    label: "AYT Kimya — Kimya ve Elektrik",
    canonicalId: "AYT|Kimya|Kimya ve Elektrik|Redoks, elektrot potansiyeli",
    sources: [
      "AYT|Kimya|Kimya ve Elektrik|Redoks, elektrot potansiyeli",
      "AYT|Kimya|Kimya ve Elektrik|Elektroliz, Faraday yasaları",
    ],
  },
  {
    label: "AYT Kimya — Organik Kimyaya Giriş",
    canonicalId: "AYT|Kimya|Organik Kimyaya Giriş|Karbon kimyası, hibritleşme, izomeri (optik izomeri hariç)",
    sources: [
      "AYT|Kimya|Organik Kimyaya Giriş|Karbon kimyası, hibritleşme, izomeri (optik izomeri hariç)",
      "AYT|Kimya|Organik Kimyaya Giriş|Fonksiyonel gruplar",
    ],
  },
  {
    label: "AYT Kimya — Organik Bileşikler",
    canonicalId: "AYT|Kimya|Organik Bileşikler|Alkoller ve eterler",
    sources: [
      "AYT|Kimya|Organik Bileşikler|Alkoller ve eterler",
      "AYT|Kimya|Organik Bileşikler|Aldehitler ve ketonlar",
      "AYT|Kimya|Organik Bileşikler|Karboksilli asitler",
    ],
  },
  {
    label: "AYT Biyoloji — Dolaşım ve Bağışıklık",
    canonicalId: "AYT|Biyoloji|Dolaşım ve Bağışıklık|Kalp, damar, kan",
    sources: [
      "AYT|Biyoloji|Dolaşım ve Bağışıklık|Kalp, damar, kan",
      "AYT|Biyoloji|Dolaşım ve Bağışıklık|Lenf, bağışıklık",
    ],
  },
  {
    label: "AYT Biyoloji — Canlılık ve Enerji",
    canonicalId: "AYT|Biyoloji|Canlılık ve Enerji|ATP, metabolizma",
    sources: [
      "AYT|Biyoloji|Canlılık ve Enerji|ATP, metabolizma",
      "AYT|Biyoloji|Canlılık ve Enerji|Fotosentez",
      "AYT|Biyoloji|Canlılık ve Enerji|Hücresel solunum",
    ],
  },
  {
    label: "AYT Biyoloji — Bitki Biyolojisi",
    canonicalId: "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular ve organlar",
    sources: [
      "AYT|Biyoloji|Bitki Biyolojisi|Bitkisel dokular ve organlar",
      "AYT|Biyoloji|Bitki Biyolojisi|Madde taşınması",
      "AYT|Biyoloji|Bitki Biyolojisi|Bitkilerde eşeyli üreme",
    ],
  },
].map((g) => ({ ...g, subtopics: g.sources.map((id) => id.split("|")[3]) }));


const ALL_SOURCE_IDS = new Set(GROUPS.flatMap((g) => g.sources));

/* ---------------------------------------------------------------- yardımcı */

const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const sum = (arr, pick) => arr.reduce((a, x) => a + n(pick(x)), 0);
/**
 * Yapısal derin eşitlik. Anahtar sırası ÖNEMSİZ, dizi sırası ÖNEMLİ.
 * JSON dışı değer (undefined/function/symbol/bigint/NaN/Infinity) sessizce
 * yutulmaz; hata fırlatılır (çağıran DUR eder).
 */
function eq(a, b) {
  const seen = new Map();
  const walk = (x, y, path) => {
    if (x === null || y === null) return x === y;
    const tx = typeof x;
    if (tx !== typeof y) return false;
    if (tx === "undefined" || tx === "function" || tx === "symbol" || tx === "bigint") {
      throw new Error(`JSON dışı değer (${tx}) karşılaştırılamaz: ${path}`);
    }
    if (tx === "number") {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`JSON dışı sayı karşılaştırılamaz: ${path}`);
      return x === y;
    }
    if (tx === "string" || tx === "boolean") return x === y;
    if (tx !== "object") return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    let pairs = seen.get(x);
    if (pairs?.has(y)) return true;
    if (!pairs) {
      pairs = new Set();
      seen.set(x, pairs);
    }
    pairs.add(y);
    if (Array.isArray(x)) {
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i += 1) if (!walk(x[i], y[i], `${path}[${i}]`)) return false;
      return true;
    }
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    if (kx.length !== ky.length) return false;
    for (const k of kx) {
      if (!Object.prototype.hasOwnProperty.call(y, k)) return false;
      if (!walk(x[k], y[k], `${path}.${k}`)) return false;
    }
    return true;
  };
  return walk(a, b, "$");
}
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** Uygulamanın kendi başarı tanımı (store.ts:38 `successOf`) — yuvarlama içermez. */
const successOf = (t) => (t.total && t.total > 0 ? n(t.correct) / t.total : null);

class Halt extends Error {}

/** DUR: exitCode ayarlanır; `process.exit()` KULLANILMAZ (finally blokları çalışsın). */
function fail(lines) {
  const msg = Array.isArray(lines) ? lines.join("\n") : String(lines);
  console.error(`\n✗ DUR\n${msg}\n`);
  process.exitCode = 1;
  throw new Halt(msg);
}

/**
 * Sayaç birleştirme. Model: `number | null` (calc.ts `countsIssue`: negatif
 * olmayan tam sayı). En az bir geçerli sayı varsa toplanır (gerçek 0 korunur);
 * hiçbiri yoksa `null`. Geçersiz tip/aralık sessizce yutulmaz — hata fırlatılır.
 */
function aggregateCount(rows, field) {
  let any = false;
  let total = 0;
  for (const r of rows) {
    const v = r[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0) {
      throw new Error(`${field} alanı geçersiz (${r.id}): ${JSON.stringify(v)}`);
    }
    any = true;
    total += v;
  }
  return any ? total : null;
}

/**
 * Kanonik dolu ise onu koru; boşsa sabit kaynak sırasında ilk dolu değeri al.
 * Model: `string`. Metin dışı değer sessizce `""`'a çevrilmez — hata fırlatılır.
 */
function pickText(rows, canonicalId, sources, field) {
  const read = (r) => {
    if (!r) return "";
    const v = r[field];
    if (v === undefined || v === null) return "";
    if (typeof v !== "string") throw new Error(`${field} alanı metin değil (${r.id}): ${typeof v}`);
    return v;
  };
  const own = read(rows.find((r) => r.id === canonicalId));
  if (own.trim() !== "") return own;
  for (const id of sources) {
    const v = read(rows.find((r) => r.id === id));
    if (v.trim() !== "") return v;
  }
  return own;
}

/* -------------------------------------------------------------------- SRS */

/**
 * Gerçek SRS modülünü yükler. Hata durumunda Vite sunucusu `finally` ile kapatılır
 * ve istisna çağırana iletilir (process.exit yok).
 */
async function loadSrs() {
  const { createServer } = await import("vite");
  let server;
  try {
    try {
      server = await createServer({ root: APP_ROOT, configFile: false, server: { middlewareMode: true }, logLevel: "silent" });
    } catch {
      server = await createServer({ root: APP_ROOT, server: { middlewareMode: true }, logLevel: "silent" });
    }
    const srs = await server.ssrLoadModule("/src/lib/smart/srs.ts");
    for (const fn of ["srsIntervalDays", "srsStepIndex", "reviewDays", "nextReviewDate", "reviewDateFromSessions", "addDaysISO", "SRS_STEPS"]) {
      if (!(fn in srs)) throw new Error(`srs.ts beklenen dışa aktarımı vermedi: ${fn}`);
    }
    return srs;
  } finally {
    if (server) {
      try {
        await server.close();
      } catch {
        /* kapanış hatası yükleme sonucunu değiştirmez */
      }
    }
  }
}

/* ------------------------------------------------------------------- CLI */

function parseArgs(argv) {
  const args = { input: null, write: false, reconstruct: false, help: false, selftest: false };
  for (const a of argv) {
    if (a === "--write") args.write = true;
    else if (a === "--reconstruct-journal") args.reconstruct = true;
    else if (a === "--selftest") args.selftest = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("-")) fail(`Bilinmeyen bayrak: ${a}`);
    else if (args.input) fail("Birden fazla girdi dosyası verildi.");
    else args.input = a;
  }
  return args;
}

const USAGE = `Kullanım: node scripts/migrate-7-groups.mjs <yedek.json> [--write] [--reconstruct-journal]
       node scripts/migrate-7-groups.mjs --selftest

  (varsayılan)           dry-run: hiçbir dosya yazılmaz
  --write                <yedek>-migrated.json üretir (varsa üzerine yazmaz)
  --reconstruct-journal  eksik journal kaydını "reconstructed" olarak üretir
  --selftest             sentetik veriyle izole testler (yedek okumaz)`;

/* ---------------------------------------------------------------- yedek */

function readBackup(path) {
  if (!existsSync(path)) fail(`Girdi dosyası bulunamadı: ${path}`);
  const raw = readFileSync(path);
  let parsed;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    fail("Girdi geçerli JSON değil.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail("Yedek kökü nesne değil.");
  if (parsed.format !== BACKUP_FORMAT) fail(`Bu dosya NetDefter yedeği değil (format: ${parsed.format}).`);
  const version = parsed.version;
  if (typeof version !== "number" || !Number.isFinite(version) || version < 1) fail("Yedek sürümü okunamadı.");
  if (version > BACKUP_VERSION) fail(`Yedek daha yeni sürüm (v${version}); bu betik v${BACKUP_VERSION} destekliyor.`);
  const data = parsed.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.topics)) fail("Yedekte `data.topics` bulunamadı.");
  if (!Array.isArray(data.daily)) fail("Yedekte `data.daily` bulunamadı.");
  return { raw, parsed, data };
}

/* ------------------------------------------------------------ sınıflandırma */

function indexById(rows) {
  const map = new Map();
  const dups = [];
  for (const r of rows) {
    if (!r || typeof r.id !== "string" || r.id === "") continue;
    if (map.has(r.id)) dups.push(r.id);
    map.set(r.id, r);
  }
  return { map, dups };
}

/**
 * Kimlik bütünlüğü:
 *  - her aktif konu satırının boş olmayan string id'si olmalı,
 *  - 7 grubun kaynak satırlarında id = exam|subject|topic|subtopic (4 boş olmayan parça),
 *  - arşivdeki kaynak satırlarında da aynı kural.
 * Otomatik düzeltme YAPILMAZ.
 */
function validateIdentity(data) {
  const problems = [];
  for (const t of data.topics) {
    if (!t || typeof t.id !== "string" || t.id === "") problems.push("Aktif konuda geçersiz/boş id var.");
  }
  const check = (t, where) => {
    const parts = String(t.id).split("|");
    if (parts.length !== 4 || parts.some((p) => p === "")) {
      problems.push(`${where}: kimlik 4 boş olmayan parçadan oluşmuyor (${t.id}).`);
      return;
    }
    if (parts[0] !== t.exam || parts[1] !== t.subject || parts[2] !== t.topic || parts[3] !== t.subtopic) {
      problems.push(
        `${where}: kimlik parçaları alanlarla uyuşmuyor (${t.id}) — exam=${t.exam}, subject=${t.subject}, topic=${t.topic}, subtopic=${t.subtopic}.`,
      );
    }
  };
  const byId = new Map(data.topics.map((t) => [t.id, t]));
  for (const g of GROUPS) {
    for (const id of g.sources) {
      const t = byId.get(id);
      if (t) check(t, "Aktif");
    }
  }
  for (const a of data.archivedTopics ?? []) {
    if (a && typeof a.id === "string" && ALL_SOURCE_IDS.has(a.id)) check(a, "Arşiv");
  }
  return problems;
}

/**
 * 7 grubun kaynak satırlarında alan tipi/aralık doğrulaması:
 *  - `note`/`source`: `string` (yoksa/undefined ise boş kabul edilir)
 *  - `total`/`correct`/`wrong`: `number | null`; negatif olmayan tam sayı
 * Geçersiz değer DUR ettirir; otomatik dönüştürme yapılmaz.
 */
function validateFieldTypes(data) {
  const problems = [];
  const byId = new Map(data.topics.map((t) => [t.id, t]));
  const rows = [];
  for (const g of GROUPS) for (const id of g.sources) {
    const t = byId.get(id);
    if (t) rows.push(t);
  }
  for (const a of data.archivedTopics ?? []) {
    if (a && typeof a.id === "string" && ALL_SOURCE_IDS.has(a.id)) rows.push(a);
  }
  for (const r of rows) {
    for (const f of ["note", "source"]) {
      const v = r[f];
      if (v !== undefined && v !== null && typeof v !== "string") {
        problems.push(`${r.id}: ${f} metin değil (${typeof v}).`);
      }
    }
    for (const f of ["total", "correct", "wrong"]) {
      const v = r[f];
      if (v === undefined || v === null) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0) {
        problems.push(`${r.id}: ${f} geçersiz değer (${JSON.stringify(v)}).`);
      }
    }
  }
  return problems;
}

/**
 * A: 7 kaynağın tamamı aktif, kanonikte mergedFrom yok.
 * B: yalnız kanonik aktif, diğer 23 arşivde, mergedFrom tam.
 * C: bunların dışındaki her durum.
 */
function classify(data) {
  const topics = indexById(data.topics);
  const archived = indexById(data.archivedTopics ?? []);
  const problems = [];
  if (topics.dups.length) problems.push(`Aktif konularda yinelenen id: ${[...new Set(topics.dups)].join(", ")}`);
  if (archived.dups.length) problems.push(`Arşivde yinelenen id: ${[...new Set(archived.dups)].join(", ")}`);

  const result = GROUPS.map((g) => {
    const expectedArchived = g.sources.filter((id) => id !== g.canonicalId);
    const present = g.sources.filter((id) => topics.map.has(id));
    const archivedPresent = g.sources.filter((id) => archived.map.has(id));
    const canon = topics.map.get(g.canonicalId) ?? null;
    const hasMergedFrom = canon ? Object.prototype.hasOwnProperty.call(canon, "mergedFrom") : false;

    const state = { group: g, canon, present, archivedPresent, expectedArchived, state: "C", notes: [] };

    if (present.length === 0 && archivedPresent.length === 0) {
      state.state = "YOK";
      state.notes.push("Bu grup yedekte hiç yok (ne aktif ne arşiv).");
      return state;
    }
    if (!canon) {
      state.notes.push("Kanonik kayıt aktif listede yok.");
      return state;
    }
    if (present.length === g.sources.length) {
      if (hasMergedFrom) {
        state.notes.push("Kısmi: kanonikte mergedFrom var ama eski kaynaklar hâlâ aktif.");
        return state;
      }
      if (archivedPresent.length) {
        state.notes.push("Beklenmeyen: birleşmemiş grupta arşivde kaynak kayıt var.");
        return state;
      }
      state.state = "A";
      return state;
    }
    if (present.length === 1) {
      if (!hasMergedFrom) {
        state.notes.push("Kısmi: yalnız kanonik aktif ama mergedFrom yok.");
        return state;
      }
      if (!Array.isArray(canon.mergedFrom) || canon.mergedFrom.length === 0) {
        state.notes.push("mergedFrom boş veya dizi değil.");
        return state;
      }
      if (!eq(canon.mergedFrom, g.subtopics)) {
        state.notes.push(`mergedFrom beklenenle uyuşmuyor: ${JSON.stringify(canon.mergedFrom)}`);
        return state;
      }
      if (!eq([...archivedPresent].sort(), [...expectedArchived].sort())) {
        state.notes.push(`Arşiv kümesi tutarsız (beklenen ${expectedArchived.length}, bulunan ${archivedPresent.length}).`);
        return state;
      }
      state.state = "B";
      return state;
    }
    state.notes.push(`Kısmi durum: ${present.length}/${g.sources.length} kaynak aktif.`);
    return state;
  });

  for (const r of result) if (r.state === "C") problems.push(`${r.group.label}: ${r.notes.join(" ")}`);
  return { result, problems };
}

/* ---------------------------------------------------------------- journal */

function journalRecord(g, extras) {
  return {
    migrationVersion: MIGRATION_VERSION,
    canonicalId: g.canonicalId,
    sourceIds: g.sources,
    mergedFrom: g.subtopics,
    archivedIds: g.sources.filter((id) => id !== g.canonicalId),
    dailyRemapped: extras.dailyRemapped,
    result: extras.result,
    deferredAuto: extras.deferredAuto,
    appliedAt: extras.appliedAt,
    reconstructed: extras.reconstructed,
  };
}

/**
 * Journal doğrulaması. `reconstructGroups` yalnız EKSİK ve yeniden üretimine izin
 * verilmiş grupları içerir. Var olan geçerli kayıtlar korunur; çelişkili
 * kayıt/veri varsa DUR (yeniden üretim bahanesiyle kabul edilmez).
 */
function checkJournal(data, classified, { allowReconstruct }) {
  const problems = [];
  const reconstructGroups = new Set();
  const journal = data.migration;

  if (journal === undefined) {
    const bs = classified.filter((r) => r.state === "B");
    if (bs.length) {
      if (!allowReconstruct) {
        problems.push(
          `Journal yok ama ${bs.length} grup B (zaten birleşmiş). ` +
            "Varsayılan karar DUR: journal yeniden üretimi kullanıcı onayı ister (--reconstruct-journal).",
        );
      } else {
        for (const r of bs) reconstructGroups.add(r.group.canonicalId);
      }
    }
    return { problems, reconstructGroups };
  }
  if (!journal || typeof journal !== "object" || Array.isArray(journal)) {
    return { problems: ["`data.migration` nesne değil."], reconstructGroups };
  }
  if (journal.migrationVersion !== MIGRATION_VERSION) {
    problems.push(`Journal sürümü ${journal.migrationVersion}; beklenen ${MIGRATION_VERSION}. Yeniden üretim yapılmaz.`);
    return { problems, reconstructGroups };
  }
  if (journal.groups !== undefined && (!journal.groups || typeof journal.groups !== "object" || Array.isArray(journal.groups))) {
    return { problems: ["`data.migration.groups` nesne değil."], reconstructGroups };
  }
  const groups = journal.groups ?? {};
  for (const r of classified) {
    const rec = groups[r.group.canonicalId];
    if (r.state === "A" && rec) problems.push(`${r.group.label}: journal kaydı var ama veri A durumunda.`);
    if (r.state !== "B") continue;
    if (!rec) {
      if (!allowReconstruct) problems.push(`${r.group.label}: B durumunda ama journal kaydı yok.`);
      else reconstructGroups.add(r.group.canonicalId);
      continue;
    }
    if (rec.migrationVersion !== MIGRATION_VERSION) problems.push(`${r.group.label}: kayıt sürümü uyuşmuyor.`);
    if (rec.canonicalId !== r.group.canonicalId) problems.push(`${r.group.label}: journal canonicalId uyuşmuyor.`);
    if (!eq(rec.sourceIds, r.group.sources)) problems.push(`${r.group.label}: journal sourceIds uyuşmuyor.`);
    if (!eq(rec.mergedFrom, r.group.subtopics)) problems.push(`${r.group.label}: journal mergedFrom uyuşmuyor.`);
    if (!eq(rec.archivedIds, r.group.sources.filter((id) => id !== r.group.canonicalId))) {
      problems.push(`${r.group.label}: journal archivedIds uyuşmuyor.`);
    }
  }
  return { problems, reconstructGroups };
}

/* ------------------------------------------------------- durum & tekrar */

/** Uygulamanın kendi önceliği (engine.ts:394-402). */
function mergeStatus(rows) {
  if (rows.some((r) => r.status === "Tekrar Gerekli")) return "Tekrar Gerekli";
  if (rows.some((r) => r.status === "Çalışıyorum")) return "Çalışıyorum";
  if (rows.every((r) => r.status === "Bitti")) return "Bitti";
  if (rows.every((r) => r.status === "Başlamadım")) return "Başlamadım";
  return "Çalışıyorum";
}

/**
 * R5 / R6 / R7 kararları. Tekrar tarihi üretilirken YALNIZ gerçek SRS
 * fonksiyonları kullanılır.
 */
function planReview(g, rows, daily, srs) {
  const problems = [];
  const manual = rows.filter((r) => r.reviewSource === "manual" && r.reviewDate).map((r) => r.reviewDate);
  const distinctManual = [...new Set(manual)];

  if (distinctManual.length > 1) {
    problems.push(`${g.label}: birden fazla farklı manuel tekrar tarihi (${distinctManual.join(", ")}).`);
    return { problems };
  }

  if (distinctManual.length === 1) {
    const chosen = distinctManual[0];
    const deferredAuto = rows
      .filter((r) => r.reviewSource !== "manual" && r.reviewDate && r.reviewDate !== chosen)
      .map((r) => ({ subtopic: r.subtopic, reviewDate: r.reviewDate, reviewSource: "auto" }));
    return { problems, reviewDate: chosen, reviewSource: "manual", deferredAuto, recomputed: false };
  }

  const distinctAuto = [...new Set(rows.map((r) => r.reviewDate).filter(Boolean))];
  if (distinctAuto.length === 0) return { problems, reviewDate: "", reviewSource: "auto", deferredAuto: [], recomputed: false };
  if (distinctAuto.length === 1) return { problems, reviewDate: distinctAuto[0], reviewSource: "auto", deferredAuto: [], recomputed: false };

  const sets = rows.map((r) => ({ row: r, days: srs.reviewDays(daily, r.id) }));
  const key = (s) => JSON.stringify(s.days);
  if (sets.some((s) => key(s) !== key(sets[0]))) {
    problems.push(
      `${g.label}: tekrar gün kümeleri farklı (R7) — ` +
        sets.map((s) => `${s.row.subtopic}:${s.days.length}g`).join(", "),
    );
    return { problems };
  }
  const step = sets[0].days.length - 1;
  if (step < 0) {
    problems.push(`${g.label}: otomatik tarihler farklı ama tekrar oturumu yok — gerekçelendirilemez.`);
    return { problems };
  }
  const mergedSuccess = (() => {
    const total = sum(rows, (r) => r.total);
    const correct = sum(rows, (r) => r.correct);
    return total > 0 ? correct / total : null;
  })();
  const mergedInterval = srs.srsIntervalDays(mergedSuccess, step);
  const perSub = sets.map((s) => srs.srsIntervalDays(successOf(s.row), step));
  if (!perSub.every((v) => v === mergedInterval)) {
    problems.push(`${g.label}: R6 düşüyor — alt konu aralıkları [${perSub.join(", ")}], birleşik ${mergedInterval}.`);
    return { problems };
  }
  const next = srs.nextReviewDate({
    sessionDate: sets[0].days[sets[0].days.length - 1],
    success: mergedSuccess,
    completedReviews: step,
  });
  return { problems, reviewDate: next, reviewSource: "auto", deferredAuto: [], recomputed: true, before: distinctAuto };
}

/* --------------------------------------------------------------- dönüşüm */

function transform(data, srs, { reconstructGroups = new Set(), now }) {
  const next = structuredClone(data);
  const topics = next.topics;
  const daily = next.daily ?? [];
  const archived = next.archivedTopics ?? (next.archivedTopics = []);
  if (!next.migration || typeof next.migration !== "object") {
    next.migration = { migrationVersion: MIGRATION_VERSION, groups: {} };
  }
  if (!next.migration.groups || typeof next.migration.groups !== "object") next.migration.groups = {};
  const journalGroups = next.migration.groups;

  const report = [];

  for (const g of GROUPS) {
    const rows = topics.filter((t) => g.sources.includes(t.id));
    if (rows.length === 0) {
      report.push({ group: g, action: "atlandı (yok)" });
      continue;
    }
    if (rows.length !== g.sources.length) {
      if (rows.length === 1 && rows[0].id === g.canonicalId) {
        if (reconstructGroups.has(g.canonicalId) && !journalGroups[g.canonicalId]) {
          const canon = rows[0];
          const archRows = archived.filter((a) => g.sources.includes(a.id) && a.id !== g.canonicalId);
          const deferredAuto =
            canon.reviewSource === "manual" && canon.reviewDate
              ? archRows
                  .filter((a) => a.reviewSource !== "manual" && a.reviewDate && a.reviewDate !== canon.reviewDate)
                  .map((a) => ({ subtopic: a.subtopic, reviewDate: a.reviewDate, reviewSource: "auto" }))
              : [];
          journalGroups[g.canonicalId] = journalRecord(g, {
            dailyRemapped: null,
            result: {
              status: canon.status,
              total: canon.total,
              correct: canon.correct,
              wrong: canon.wrong,
              lastStudy: canon.lastStudy,
              reviewDate: canon.reviewDate,
              reviewSource: canon.reviewSource ?? "auto",
            },
            deferredAuto,
            appliedAt: null,
            reconstructed: true,
          });
          report.push({ group: g, action: "journal yeniden üretildi", remapped: 0 });
          continue;
        }
        report.push({ group: g, action: "atlandı (B)", remapped: 0 });
        continue;
      }
      fail(`${g.label}: beklenmeyen satır sayısı ${rows.length}.`);
    }

    const review = planReview(g, rows, daily, srs);
    if (review.problems.length) fail(review.problems);

    const canonRow = rows.find((r) => r.id === g.canonicalId);
    const merged = {
      ...canonRow,
      status: mergeStatus(rows),
      total: aggregateCount(rows, "total"),
      correct: aggregateCount(rows, "correct"),
      wrong: aggregateCount(rows, "wrong"),
      lastStudy: rows.map((r) => r.lastStudy).filter(Boolean).sort().at(-1) ?? "",
      reviewDate: review.reviewDate,
      reviewSource: review.reviewSource,
      note: pickText(rows, g.canonicalId, g.sources, "note"),
      source: pickText(rows, g.canonicalId, g.sources, "source"),
      mergedFrom: [...g.subtopics],
    };

    const keep = topics.filter((t) => !g.sources.includes(t.id) || t.id === g.canonicalId);
    topics.length = 0;
    topics.push(...keep);
    const idx = topics.findIndex((t) => t.id === g.canonicalId);
    if (idx < 0) fail(`${g.label}: kanonik satır bulunamadı.`);
    topics[idx] = merged;

    let added = 0;
    for (const r of rows) {
      if (r.id === g.canonicalId) continue;
      if (!archived.some((a) => a.id === r.id)) {
        archived.push(structuredClone(r));
        added += 1;
      }
    }

    let remapped = 0;
    for (const d of daily) {
      if (g.sources.includes(d.topicId) && d.topicId !== g.canonicalId) {
        d.topicId = g.canonicalId;
        remapped += 1;
      }
    }

    const record = journalRecord(g, {
      dailyRemapped: remapped,
      result: {
        status: merged.status,
        total: merged.total,
        correct: merged.correct,
        wrong: merged.wrong,
        lastStudy: merged.lastStudy,
        reviewDate: merged.reviewDate,
        reviewSource: merged.reviewSource,
      },
      deferredAuto: review.deferredAuto,
      appliedAt: now,
      reconstructed: false,
    });
    if (!journalGroups[g.canonicalId]) journalGroups[g.canonicalId] = record;

    report.push({ group: g, action: "birleştirildi", added, remapped, review });
  }

  next.migration = { migrationVersion: MIGRATION_VERSION, groups: journalGroups };
  return { next, report };
}

/* ------------------------------------------------------------ doğrulamalar */

function verify(before, after, classified) {
  const problems = [];
  const bt = before.topics;
  const at = after.topics;

  const mergedGroups = classified.filter((r) => r.state === "A");
  const expectedRemoved = mergedGroups.reduce((a, r) => a + r.group.sources.length - 1, 0);
  if (at.length !== bt.length - expectedRemoved) {
    problems.push(`Satır sayısı: ${bt.length} → ${at.length}; beklenen ${bt.length - expectedRemoved}.`);
  }

  const btTotal = sum(bt, (t) => t.total);
  const atTotal = sum(at, (t) => t.total);
  if (btTotal !== atTotal) problems.push(`Toplam soru korunmadı: ${btTotal} → ${atTotal}.`);

  const btC = sum(bt, (t) => t.correct);
  const atC = sum(at, (t) => t.correct);
  if (btC !== atC) problems.push(`Toplam doğru korunmadı: ${btC} → ${atC}.`);

  const btW = sum(bt, (t) => t.wrong);
  const atW = sum(at, (t) => t.wrong);
  if (btW !== atW) problems.push(`Toplam yanlış korunmadı: ${btW} → ${atW}.`);

  if ((before.daily ?? []).length !== (after.daily ?? []).length) {
    problems.push("Günlük kayıt sayısı değişti.");
  }
  for (let i = 0; i < (before.daily ?? []).length; i += 1) {
    const a = before.daily[i];
    const b = after.daily[i];
    const { topicId: _a, ...restA } = a;
    const { topicId: _b, ...restB } = b;
    if (!eq(restA, restB)) {
      problems.push(`Günlük kayıt ${i} alanları değişti (topicId dışında).`);
      break;
    }
  }

  if (!eq(before.frozenPlan ?? null, after.frozenPlan ?? null)) problems.push("frozenPlan değişti.");

  const nonGroup = (rows) =>
    rows
      .filter((t) => !ALL_SOURCE_IDS.has(t.id))
      .map((t) => JSON.stringify(t))
      .sort();
  if (!eq(nonGroup(bt), nonGroup(at))) problems.push("Grup dışı konu satırları değişti.");

  // Arşiv kopyası bütünlüğü: her taşınan kayıt özgünüyle DERİN EŞİT olmalı.
  for (const r of mergedGroups) {
    for (const id of r.group.sources) {
      if (id === r.group.canonicalId) continue;
      const orig = bt.find((t) => t.id === id);
      const arch = after.archivedTopics.find((t) => t.id === id);
      if (!arch) problems.push(`Arşivde eksik kayıt: ${id}`);
      else if (!eq(orig, arch)) problems.push(`Arşiv kopyası özgünle eşit değil: ${id}`);
    }
  }

  const archIds = after.archivedTopics.map((t) => t.id);
  if (new Set(archIds).size !== archIds.length) problems.push("Arşivde yinelenen id var.");

  return problems;
}

/* --------------------------------------------------------- atomik yazma */

/**
 * Aynı dizinde geçici dosya → hedefe ATOMİK hard link. Hedef varsa `EEXIST` ile
 * durur. Hard link desteklenmiyorsa (EPERM/ENOTSUP/EXDEV/EACCES) BAŞKA BİR
 * YAZMA YÖNTEMİ KULLANILMAZ; hata yukarı iletilir. Böylece hedef ya eksiksiz
 * oluşur ya da hiç oluşmaz. `linkImpl` yalnız testlerde enjekte edilir.
 */
function writeOutput(outPath, json, linkImpl = linkSync) {
  const tmp = resolve(dirname(outPath), `.${basename(outPath)}.tmp-${process.pid}-${Date.now()}`);
  let made = false;
  try {
    writeFileSync(tmp, json, { flag: "wx" });
    made = true;
    linkImpl(tmp, outPath);
  } finally {
    if (made) {
      try {
        unlinkSync(tmp);
      } catch {
        /* geçici dosya zaten yoksa yoksay */
      }
    }
  }
}

/* --------------------------------------------------------------- selftest */

function syntheticData() {
  const topics = GROUPS.flatMap((g) =>
    g.sources.map((id) => {
      const [exam, subject, topic, subtopic] = id.split("|");
      return {
        id,
        exam,
        subject,
        topic,
        subtopic,
        status: "Başlamadım",
        total: null,
        correct: null,
        wrong: null,
        lastStudy: "",
        reviewDate: "",
        source: "",
        note: "",
      };
    }),
  );
  return { topics, archivedTopics: [], daily: [] };
}

async function runSelftest() {
  const srs = await loadSrs();
  const results = [];
  const t = (name, fn) => {
    try {
      fn();
      results.push({ ok: true, name });
    } catch (err) {
      results.push({ ok: false, name, err: err instanceof Error ? err.message : String(err) });
    }
  };
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const assertEq = (a, b, msg) => {
    if (!eq(a, b)) throw new Error(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
  };

  t("#12 id/alan uyuşmazlığı yakalanıyor", () => {
    const d = syntheticData();
    d.topics[0].topic = "Yanlış Konu";
    assert(validateIdentity(d).length > 0, "uyuşmazlık yakalanmadı");
    assertEq(validateIdentity(syntheticData()), [], "temiz veri problem üretmemeli");
  });

  t("#11 null ve gerçek sıfır ayrımı", () => {
    const rows = (vals) => vals.map((v, i) => ({ id: `x|y|z|${i}`, total: v }));
    assertEq(aggregateCount(rows([null, null]), "total"), null, "hepsi null → null");
    assertEq(aggregateCount(rows([0, null]), "total"), 0, "0 + null → 0");
    assertEq(aggregateCount(rows([0, 0]), "total"), 0, "0 + 0 → 0");
    assertEq(aggregateCount(rows([5, 7]), "total"), 12, "5 + 7 → 12");
    assertEq(aggregateCount(rows([undefined, null]), "total"), null, "undefined/null → null");
  });

  t("#10 kanonik boşsa ilk dolu değer alınıyor", () => {
    const g = GROUPS[0];
    const rows = g.sources.map((id, i) => ({ id, note: i === 2 ? "not-2" : "", source: i === 1 ? "kaynak-1" : "" }));
    assertEq(pickText(rows, g.canonicalId, g.sources, "note"), "not-2", "ilk dolu note");
    assertEq(pickText(rows, g.canonicalId, g.sources, "source"), "kaynak-1", "ilk dolu source");
    rows[0].note = "kanonik";
    assertEq(pickText(rows, g.canonicalId, g.sources, "note"), "kanonik", "kanonik dolu değer korunmalı");
    assertEq(pickText(rows, g.canonicalId, g.sources, "source"), "kaynak-1", "source etkilenmemeli");
  });

  t("A→B dönüşümü + idempotency", () => {
    const d = syntheticData();
    const c1 = classify(d);
    assertEq(c1.problems, [], "A sınıflandırması problem üretmemeli");
    assert(c1.result.every((r) => r.state === "A"), "hepsi A olmalı");
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    assertEq(m1.topics.length, GROUPS.length, `${GROUPS.length} kanonik satır`);
    assertEq(
      m1.archivedTopics.length,
      GROUPS.reduce((a, g) => a + g.sources.length, 0) - GROUPS.length,
      "arşiv kaydı = kaynak − kanonik",
    );
    assertEq(verify(d, m1, c1.result), [], "bütünlük problem üretmemeli");
    const c2 = classify(m1);
    assertEq(c2.problems, [], "B sınıflandırması problem üretmemeli");
    assert(c2.result.every((r) => r.state === "B"), "hepsi B olmalı");
    const m2 = transform(m1, srs, { now: "2026-01-02T00:00:00.000Z" }).next;
    assertEq(m2, m1, "ikinci geçiş değişiklik üretmemeli");
  });

  t("YOK sınıfı (grup hiç yok)", () => {
    const c = classify({ topics: [], archivedTopics: [], daily: [] });
    assertEq(c.problems, [], "YOK problem üretmemeli");
    assert(c.result.every((r) => r.state === "YOK"), "hepsi YOK olmalı");
  });

  t("#8 eksik journal kaydı: DUR / onaylı yeniden üretim", () => {
    const d = syntheticData();
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    const missing = GROUPS[2].canonicalId;
    delete m1.migration.groups[missing];
    const c = classify(m1);
    const strict = checkJournal(m1, c.result, { allowReconstruct: false });
    assert(strict.problems.length > 0, "eksik kayıt normal çalıştırmada DUR etmeli");
    assertEq(strict.reconstructGroups.size, 0, "onaysız yeniden üretim olmamalı");
    const permissive = checkJournal(m1, c.result, { allowReconstruct: true });
    assertEq(permissive.problems, [], "onaylı modda problem olmamalı");
    assertEq([...permissive.reconstructGroups], [missing], "yalnız eksik grup işaretlenmeli");
    const othersBefore = structuredClone(m1.migration.groups);
    const m2 = transform(m1, srs, { reconstructGroups: permissive.reconstructGroups, now: "2026-01-02T00:00:00.000Z" }).next;
    const rec = m2.migration.groups[missing];
    assert(rec, "kayıt yeniden üretilmeli");
    assertEq(rec.reconstructed, true, "reconstructed:true olmalı");
    assertEq(rec.appliedAt, null, "appliedAt null olmalı");
    for (const key of Object.keys(othersBefore)) {
      assertEq(m2.migration.groups[key], othersBefore[key], `mevcut kayıt değişmemeli: ${key}`);
    }
    assertEq(rec.sourceIds, GROUPS[2].sources, "sourceIds doğru olmalı");
  });

  t("#8 çelişkili journal kaydı DUR ediyor", () => {
    const d = syntheticData();
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    m1.migration.groups[GROUPS[0].canonicalId].sourceIds = ["yanlış"];
    const c = classify(m1);
    const res = checkJournal(m1, c.result, { allowReconstruct: true });
    assert(res.problems.length > 0, "çelişkili kayıt onayla bile geçmemeli");
  });

  t("#9 arşiv kopyası değişikliği yakalanıyor", () => {
    const d = syntheticData();
    const c1 = classify(d);
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    assertEq(verify(d, m1, c1.result), [], "temiz dönüşüm geçmeli");
    const broken = structuredClone(m1);
    broken.archivedTopics[0].status = "Bitti";
    assert(verify(d, broken, c1.result).some((p) => p.includes("Arşiv kopyası")), "bozulma yakalanmadı");
    const missing = structuredClone(m1);
    missing.archivedTopics.pop();
    assert(verify(d, missing, c1.result).some((p) => p.includes("Arşivde eksik")), "eksik kayıt yakalanmadı");
  });

  t("#10 dönüşümde note/source taşınıyor", () => {
    const d = syntheticData();
    const g = GROUPS[1];
    d.topics.find((x) => x.id === g.sources[2]).note = "alt not";
    d.topics.find((x) => x.id === g.sources[1]).source = "kitap";
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    const canon = m1.topics.find((x) => x.id === g.canonicalId);
    assertEq(canon.note, "alt not", "note taşınmalı");
    assertEq(canon.source, "kitap", "source taşınmalı");
    assertEq(m1.archivedTopics.find((x) => x.id === g.sources[2]).note, "alt not", "arşivde özgün not");
  });

  t("#11 dönüşümde 0 → null olmuyor", () => {
    const d = syntheticData();
    const g = GROUPS[3];
    d.topics.find((x) => x.id === g.sources[0]).total = 0;
    d.topics.find((x) => x.id === g.sources[1]).total = 0;
    const m1 = transform(d, srs, { now: "2026-01-01T00:00:00.000Z" }).next;
    assertEq(m1.topics.find((x) => x.id === g.canonicalId).total, 0, "0 korunmalı");
  });

  t("#13 atomik yazma ve EEXIST koruması", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "nd-mig-"));
    try {
      const out = resolve(dir, "x-migrated.json");
      writeOutput(out, '{"a":1}');
      assert(existsSync(out), "dosya oluşmalı");
      assertEq(readFileSync(out, "utf8"), '{"a":1}', "içerik doğru olmalı");
      let code = "";
      try {
        writeOutput(out, '{"a":2}');
      } catch (err) {
        code = err?.code ?? "?";
      }
      assertEq(code, "EEXIST", "ikinci yazma EEXIST vermeli");
      assertEq(readFileSync(out, "utf8"), '{"a":1}', "mevcut dosya değişmemeli");
      assertEq(readdirSync(dir).filter((f) => f.includes(".tmp-")), [], "geçici dosya kalmamalı");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  t("R5 tek manuel tarih korunuyor + deferredAuto", () => {
    const d = syntheticData();
    const g = GROUPS[1];
    const a = d.topics.find((x) => x.id === g.sources[0]);
    a.reviewDate = "2026-12-20";
    a.reviewSource = "manual";
    const b = d.topics.find((x) => x.id === g.sources[1]);
    b.reviewDate = "2026-12-05";
    b.reviewSource = "auto";
    const plan = planReview(g, d.topics.filter((x) => g.sources.includes(x.id)), d.daily, srs);
    assertEq(plan.problems, [], "R5 problem üretmemeli");
    assertEq(plan.reviewDate, "2026-12-20", "manuel tarih korunmalı");
    assertEq(plan.reviewSource, "manual", "kaynak manual kalmalı");
    assertEq(
      plan.deferredAuto,
      [{ subtopic: g.subtopics[1], reviewDate: "2026-12-05", reviewSource: "auto" }],
      "ertelenen tarih kaydedilmeli",
    );
  });

  t("R7 farklı tekrar gün kümeleri DUR ediyor", () => {
    const d = syntheticData();
    const g = GROUPS[1];
    const rows = d.topics.filter((x) => g.sources.includes(x.id));
    for (const r of rows) {
      r.reviewDate = "2026-12-10";
      r.reviewSource = "auto";
    }
    rows[0].reviewDate = "2026-12-11";
    d.daily.push({ id: "d1", date: "2026-12-01", topicId: rows[0].id, kind: "Tekrar" });
    const plan = planReview(g, rows, d.daily, srs);
    assert(plan.problems.length > 0, "R7 DUR etmeli");
  });

  t("R6 farklı başarı bandı DUR ediyor", () => {
    const d = syntheticData();
    const g = GROUPS[3];
    const rows = d.topics.filter((x) => g.sources.includes(x.id));
    for (const r of rows) {
      r.reviewDate = "2026-12-10";
      r.reviewSource = "auto";
      r.total = 100;
      r.correct = 95;
      d.daily.push({ id: `d-${r.id}`, date: "2026-12-01", topicId: r.id, kind: "Tekrar" });
    }
    rows[1].correct = 60;
    rows[1].reviewDate = "2026-12-11";
    const plan = planReview(g, rows, d.daily, srs);
    assert(plan.problems.length > 0, "R6 DUR etmeli");
  });

  t("eq: anahtar sırası farkı eşitliği bozmuyor", () => {
    assert(eq({ a: 1, b: [1, 2], c: { d: 3, e: 4 } }, { c: { e: 4, d: 3 }, b: [1, 2], a: 1 }), "anahtar sırası eşitliği bozmamalı");
  });

  t("eq: dizi sırası farkı eşit sayılmıyor", () => {
    assert(!eq([1, 2], [2, 1]), "dizi sırası önemli");
    assert(!eq({ a: [1, 2] }, { a: [2, 1] }), "iç içe dizi sırası önemli");
    assert(!eq({ a: 1 }, { a: 1, b: 2 }), "fazla anahtar eşit olmamalı");
    assert(!eq({ a: 1 }, { a: "1" }), "tip farkı eşit olmamalı");
    assert(eq(null, null) && !eq(null, {}), "null davranışı");
  });

  t("eq: JSON dışı değer sessizce yutulmuyor", () => {
    let threw = false;
    try { eq({ a: undefined }, { a: undefined }); } catch { threw = true; }
    assert(threw, "undefined sessizce yutulmamalı");
    let threw2 = false;
    try { eq({ a: Number.NaN }, { a: Number.NaN }); } catch { threw2 = true; }
    assert(threw2, "NaN sessizce yutulmamalı");
    let threw3 = false;
    try { eq({ a: () => 1 }, { a: () => 1 }); } catch { threw3 = true; }
    assert(threw3, "function sessizce yutulmamalı");
  });

  t("note/source geçersiz tip DUR ediyor", () => {
    const g = GROUPS[0];
    const rows = g.sources.map((id) => ({ id, note: "", source: "" }));
    rows[1].note = 5;
    let threw = false;
    try { pickText(rows, g.canonicalId, g.sources, "note"); } catch { threw = true; }
    assert(threw, "sayısal note DUR etmeli");
    const d = syntheticData();
    d.topics.find((x) => x.id === g.sources[2]).source = true;
    assert(validateFieldTypes(d).length > 0, "validateFieldTypes yakalamalı");
    assertEq(validateFieldTypes(syntheticData()), [], "temiz veri problem üretmemeli");
  });

  t("sayaç: null / sıfır / geçerli / geçersiz", () => {
    assertEq(aggregateCount([{ id: "a", total: null }, { id: "b" }], "total"), null, "null/undefined → null");
    assertEq(aggregateCount([{ id: "a", total: 0 }], "total"), 0, "0 korunmalı");
    assertEq(aggregateCount([{ id: "a", total: 0 }, { id: "b", total: null }], "total"), 0, "0 + null → 0");
    assertEq(aggregateCount([{ id: "a", total: 3 }, { id: "b", total: 4 }], "total"), 7, "toplam");
    for (const bad of ["10", -1, 1.5, true, {}, Number.NaN, Number.POSITIVE_INFINITY]) {
      let threw = false;
      try { aggregateCount([{ id: "x", total: bad }], "total"); } catch { threw = true; }
      assert(threw, `geçersiz değer yakalanmalı: ${String(bad)}`);
    }
    const d = syntheticData();
    d.topics.find((x) => x.id === GROUPS[2].sources[1]).total = "10";
    assert(validateFieldTypes(d).length > 0, "string sayaç validateFieldTypes'ta yakalanmalı");
  });

  t("#13 linkSync başarısız: fallback yok, hedef oluşmuyor", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "nd-mig-"));
    try {
      const out = resolve(dir, "x-migrated.json");
      let threw = false;
      try {
        writeOutput(out, '{"a":1}', () => {
          const e = new Error("no hardlink support");
          e.code = "ENOTSUP";
          throw e;
        });
      } catch {
        threw = true;
      }
      assert(threw, "hata yukarı iletilmeli");
      assert(!existsSync(out), "hedef oluşmamalı");
      assertEq(readdirSync(dir), [], "geçici dosya kalmamalı");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const passed = results.filter((r) => r.ok).length;
  console.log("\n=== SELFTEST ===");
  for (const r of results) console.log(`  ${r.ok ? "✓" : "✗"} ${r.name}${r.ok ? "" : ` — ${r.err}`}`);
  console.log(`\nSONUÇ: ${passed}/${results.length} geçti`);
  if (passed !== results.length) process.exitCode = 1;
}

/* ------------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (args.selftest) {
    await runSelftest();
    return;
  }
  if (!args.input) fail(`Girdi dosyası belirtilmedi.\n\n${USAGE}`);

  let srs;
  try {
    srs = await loadSrs();
  } catch (err) {
    fail([
      "Gerçek SRS modülü yüklenemedi: src/lib/smart/srs.ts",
      `Sebep: ${err instanceof Error ? err.message : String(err)}`,
      "",
      "Bu betik SRS fonksiyonlarını yeniden yazmaz; modül yüklenemezse migration yapılmaz.",
    ]);
  }

  const { raw, data } = readBackup(args.input);
  const hash = sha256(raw);

  const identity = validateIdentity(data);
  const fieldTypes = validateFieldTypes(data);
  const { result: classified, problems: classProblems } = classify(data);
  const journal = checkJournal(data, classified, { allowReconstruct: args.reconstruct });
  const problems = [...identity, ...fieldTypes, ...classProblems, ...journal.problems];

  const stateLine = classified
    .map((r) => `  ${r.state.padEnd(3)} ${r.group.label}${r.notes.length ? ` — ${r.notes.join(" ")}` : ""}`)
    .join("\n");

  if (problems.length) {
    fail(["Doğrulama başarısız. Hiçbir şey yazılmadı.", stateLine, "", ...problems.map((p) => `• ${p}`)]);
  }

  const { next, report } = transform(data, srs, {
    reconstructGroups: journal.reconstructGroups,
    now: new Date().toISOString(),
  });

  // idempotency: ikinci geçiş aynı sonucu vermeli
  const second = transform(next, srs, { now: new Date().toISOString() }).next;
  if (!eq(next, second)) fail("Idempotency başarısız: ikinci geçiş veriyi değiştirdi.");

  const integrity = verify(data, next, classified);
  if (integrity.length) fail(["Veri bütünlüğü kontrolleri başarısız.", ...integrity.map((p) => `• ${p}`)]);

  console.log("\n=== DURUM ===");
  console.log(stateLine);
  console.log("\n=== GRUPLAR ===");
  for (const r of report) {
    if (r.action.startsWith("atlandı")) console.log(`  ${r.group.label}: ${r.action}`);
    else if (r.action === "journal yeniden üretildi") console.log(`  ${r.group.label}: journal kaydı yeniden üretildi (reconstructed)`);
    else {
      const rev = r.review ?? {};
      console.log(
        `  ${r.group.label}: birleştirildi · arşive +${r.added} · daily ${r.remapped} eşleme` +
          ` · tekrar ${rev.reviewDate || "-"} (${rev.reviewSource || "auto"})` +
          (rev.deferredAuto?.length ? ` · ertelenen ${rev.deferredAuto.length}` : ""),
      );
    }
  }
  console.log("\n=== SAYIM ===");
  console.log(`  konu: ${data.topics.length} → ${next.topics.length}`);
  console.log(`  arşiv: ${(data.archivedTopics ?? []).length} → ${next.archivedTopics.length}`);
  console.log(`  günlük: ${(data.daily ?? []).length} (değişmedi)`);
  console.log(`  soru: ${sum(data.topics, (t) => t.total)} → ${sum(next.topics, (t) => t.total)}`);
  console.log(`  SHA-256 (girdi): ${hash}`);

  if (!args.write) {
    console.log("\nDRY-RUN: hiçbir dosya yazılmadı. Yazmak için --write ekleyin.");
    return;
  }

  const outPath = resolve(args.input.replace(/\.json$/i, "") + "-migrated.json");
  if (existsSync(outPath)) fail(`Çıktı dosyası zaten var, üzerine yazılmadı: ${basename(outPath)}`);
  const envelope = { ...JSON.parse(raw.toString("utf8")), data: next };
  try {
    writeOutput(outPath, JSON.stringify(envelope, null, 2));
  } catch (err) {
    if (err && err.code === "EEXIST") fail(`Çıktı dosyası zaten var, üzerine yazılmadı: ${basename(outPath)}`);
    fail([
      `Yazma başarısız (${err && err.code ? err.code : "?"}): hedef dosya OLUŞTURULMADI.`,
      err instanceof Error ? err.message : String(err),
      "Atomik hard link desteklenmeyen dosya sistemlerinde çıktı yazılmaz; farklı bir dizin seçin.",
    ]);
  }
  console.log(`\nYAZILDI: ${outPath}`);
}

main().catch((err) => {
  if (err instanceof Halt) return;
  console.error(`\n✗ BEKLENMEYEN HATA\n${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
