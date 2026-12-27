import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";
import type { AyahKey, SurahInfo, TasmiSessionRecord, TilawahSessionRecord } from "../data/types";

export type HistoryModalTab = "tilawah" | "hafalan";

export interface TilawahHistoryModalProps {
  initialTab?: HistoryModalTab;
  history: TilawahSessionRecord[];
  tasmiHistory?: TasmiSessionRecord[];
  surahs: SurahInfo[];
  onClose: () => void;
  /** Close and open the mushaf at this ayah. */
  onContinue: (ayah: AyahKey) => void;
  onOpenMistakes?: (rec: TilawahSessionRecord) => void;
  onDelete: (id: string) => void;
  onStartTilawah: () => void;
  onOpenTasmiRecord?: (rec: TasmiSessionRecord) => void;
  onDeleteTasmi?: (id: string) => void;
  onStartTasmi?: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function splitKey(key: AyahKey): [number, number] {
  const [s, a] = key.split(":").map(Number);
  return [s, a];
}

/** Unified History modal: Tilawah and Hafalan (Tasmi') sessions grouped by day, newest first. */
export function TilawahHistoryModal({
  initialTab = "tilawah",
  history,
  tasmiHistory = [],
  surahs,
  onClose,
  onContinue,
  onOpenMistakes,
  onDelete,
  onStartTilawah,
  onOpenTasmiRecord,
  onDeleteTasmi,
  onStartTasmi,
}: TilawahHistoryModalProps) {
  const { lang, isEn, tr } = useI18n();
  const locale = isEn ? "en-US" : "id-ID";
  const [tab, setTab] = useState<HistoryModalTab>(initialTab);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const surahName = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of surahs) map.set(s.number, s.name);
    return (n: number) => map.get(n) ?? `Surah ${n}`;
  }, [surahs]);

  const rangeLabel = (rec: TilawahSessionRecord) => {
    const [s1, a1] = splitKey(rec.firstAyah);
    const [s2, a2] = splitKey(rec.lastAyah);
    if (s1 === s2) return a1 === a2 ? `${surahName(s1)} ${a1}` : `${surahName(s1)} ${a1}–${a2}`;
    return `${surahName(s1)} ${a1} – ${surahName(s2)} ${a2}`;
  };

  const tasmiRangeLabel = (rec: TasmiSessionRecord) => {
    const name = surahName(rec.surah);
    return rec.fromAyah === rec.toAyah ? `${name} ${rec.fromAyah}` : `${name} ${rec.fromAyah}–${rec.toAyah}`;
  };

  const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

  const formatDayLabel = (ms: number, today: number) => {
    const day = dayStart(ms);
    if (day === today) return tr("Hari ini", "Today");
    if (day === today - DAY_MS) return tr("Kemarin", "Yesterday");
    return new Date(ms).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  };

  const tilawahWeek = useMemo(() => {
    const since = dayStart(Date.now()) - 6 * DAY_MS;
    let ayahs = 0;
    let sec = 0;
    let sessions = 0;
    for (const rec of history) {
      if ((Date.parse(rec.startedAt) || 0) < since) continue;
      ayahs += rec.recitedAyahs;
      sec += rec.durationSec;
      sessions += 1;
    }
    return { ayahs, minutes: sessions > 0 ? minutes(sec) : 0, sessions };
  }, [history]);

  const hafalanWeek = useMemo(() => {
    const since = dayStart(Date.now()) - 6 * DAY_MS;
    let ayahs = 0;
    let sec = 0;
    let sessions = 0;
    for (const rec of tasmiHistory) {
      if ((Date.parse(rec.startedAt) || 0) < since) continue;
      ayahs += rec.recitedAyahs ?? Math.max(1, rec.toAyah - rec.fromAyah + 1);
      sec += rec.durationSec;
      sessions += 1;
    }
    return { ayahs, minutes: sessions > 0 ? minutes(sec) : 0, sessions };
  }, [tasmiHistory]);

  const tilawahGroups = useMemo(() => {
    const today = dayStart(Date.now());
    const out: { label: string; items: TilawahSessionRecord[] }[] = [];
    for (const rec of history) {
      const ms = Date.parse(rec.startedAt) || 0;
      const label = formatDayLabel(ms, today);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(rec);
      else out.push({ label, items: [rec] });
    }
    return out;
  }, [history, locale, tr]);

  const hafalanGroups = useMemo(() => {
    const today = dayStart(Date.now());
    const out: { label: string; items: TasmiSessionRecord[] }[] = [];
    for (const rec of tasmiHistory) {
      const ms = Date.parse(rec.startedAt) || 0;
      const label = formatDayLabel(ms, today);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(rec);
      else out.push({ label, items: [rec] });
    }
    return out;
  }, [tasmiHistory, locale, tr]);

  const activeWeek = tab === "tilawah" ? tilawahWeek : hafalanWeek;

  return (
    <div
      className="palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tr("Riwayat", "History")}
      onClick={onClose}
    >
      <div className="about tilawah-history" onClick={(e) => e.stopPropagation()} lang={lang}>
        <div className="about__header">
          <h2 className="about__title">{tr("Riwayat", "History")}</h2>
          <button type="button" className="ayah-popover__close" aria-label={tr("Tutup", "Close")} onClick={onClose}>
            ×
          </button>
        </div>

        <div className="tilawah-history__tabs" role="tablist" aria-label={tr("Jenis riwayat", "History type")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "tilawah"}
            className={`tilawah-history__tab ${tab === "tilawah" ? "tilawah-history__tab--active" : ""}`}
            onClick={() => setTab("tilawah")}
          >
            <span>{tr("Tilawah", "Tilawah")}</span>
            {history.length > 0 && <span className="tilawah-history__tab-count">{history.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "hafalan"}
            className={`tilawah-history__tab ${tab === "hafalan" ? "tilawah-history__tab--active" : ""}`}
            onClick={() => setTab("hafalan")}
          >
            <span>{tr("Hafalan", "Hifz")}</span>
            {tasmiHistory.length > 0 && <span className="tilawah-history__tab-count">{tasmiHistory.length}</span>}
          </button>
        </div>

        <div className="about__body">
          {tab === "tilawah" ? (
            history.length === 0 ? (
              <div className="tilawah-history__empty">
                <p>
                  {tr(
                    "Belum ada sesi tilawah. Ketuk Tilawah, lalu baca dari ayat mana saja. Setiap sesi tercatat di sini.",
                    "No Tilawah sessions yet. Tap Tilawah and recite from any ayah. Every session is logged here.",
                  )}
                </p>
                <button type="button" className="tasmi-hint__primary" onClick={onStartTilawah}>
                  {tr("Mulai Tilawah", "Start Tilawah")}
                </button>
              </div>
            ) : (
              <>
                <div className="tilawah-history__week">
                  <p className="tilawah-history__week-label">{tr("7 hari terakhir", "Last 7 days")}</p>
                  <dl>
                    <div>
                      <dt>{tr("Ayat", "Ayahs")}</dt>
                      <dd>{activeWeek.ayahs.toLocaleString(locale)}</dd>
                    </div>
                    <div>
                      <dt>{tr("Menit", "Minutes")}</dt>
                      <dd>{activeWeek.minutes.toLocaleString(locale)}</dd>
                    </div>
                    <div>
                      <dt>{tr("Sesi", "Sessions")}</dt>
                      <dd>{activeWeek.sessions.toLocaleString(locale)}</dd>
                    </div>
                  </dl>
                </div>

                {tilawahGroups.map((group) => (
                  <section key={group.label} className="tilawah-history__day" aria-label={group.label}>
                    <h3 className="about__group-title">{group.label}</h3>
                    <ul className="tilawah-history__list">
                      {group.items.map((rec) => (
                        <li key={rec.id} className="tilawah-history__item">
                          <div className="tilawah-history__text">
                            <span className="tilawah-history__range">{rangeLabel(rec)}</span>
                            <span className="tilawah-history__meta">
                              {new Date(rec.startedAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
                              {" · "}
                              {tr(`${rec.recitedAyahs} ayat`, `${rec.recitedAyahs} ${rec.recitedAyahs === 1 ? "ayah" : "ayahs"}`)}
                              {" · "}
                              {tr(`${minutes(rec.durationSec)} mnt`, `${minutes(rec.durationSec)} min`)}
                            </span>
                            {rec.mistakes && rec.mistakes.length > 0 && onOpenMistakes && (
                              <button
                                type="button"
                                className="tilawah-history__mistakes-btn"
                                onClick={() => onOpenMistakes(rec)}
                              >
                                {tr(
                                  `Kesalahan ${rec.mistakes.length}`,
                                  `Mistakes ${rec.mistakes.length}`,
                                )}
                              </button>
                            )}
                          </div>
                          <div className="tilawah-history__actions">
                            <button
                              type="button"
                              className="tilawah-history__continue"
                              onClick={() => onContinue(rec.lastAyah)}
                              title={tr("Buka mushaf di ayat terakhir sesi ini", "Open the mushaf at this session's last ayah")}
                            >
                              {tr("Lanjutkan", "Continue")}
                            </button>
                            <button
                              type="button"
                              className="tilawah-history__delete"
                              onClick={() => onDelete(rec.id)}
                              aria-label={tr(`Hapus sesi ${rangeLabel(rec)}`, `Delete session ${rangeLabel(rec)}`)}
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            )
          ) : tasmiHistory.length === 0 ? (
            <div className="tilawah-history__empty">
              <p>
                {tr(
                  "Belum ada sesi hafalan. Mulai Tasmi' untuk menguji hafalan dan setiap hasilnya akan tercatat di sini.",
                  "No memorization sessions yet. Start Hifz to test your memorization and every result will appear here.",
                )}
              </p>
              {onStartTasmi && (
                <button type="button" className="tasmi-hint__primary" onClick={onStartTasmi}>
                  {tr("Mulai Hafalan", "Start Hifz")}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="tilawah-history__week">
                <p className="tilawah-history__week-label">{tr("7 hari terakhir", "Last 7 days")}</p>
                <dl>
                  <div>
                    <dt>{tr("Ayat", "Ayahs")}</dt>
                    <dd>{activeWeek.ayahs.toLocaleString(locale)}</dd>
                  </div>
                  <div>
                    <dt>{tr("Menit", "Minutes")}</dt>
                    <dd>{activeWeek.minutes.toLocaleString(locale)}</dd>
                  </div>
                  <div>
                    <dt>{tr("Sesi", "Sessions")}</dt>
                    <dd>{activeWeek.sessions.toLocaleString(locale)}</dd>
                  </div>
                </dl>
              </div>

              {hafalanGroups.map((group) => (
                <section key={group.label} className="tilawah-history__day" aria-label={group.label}>
                  <h3 className="about__group-title">{group.label}</h3>
                  <ul className="tilawah-history__list">
                    {group.items.map((rec) => {
                      const ayahCount = rec.recitedAyahs ?? Math.max(1, rec.toAyah - rec.fromAyah + 1);
                      const mistakeCount = rec.mistakes.length;
                      const firstKey: AyahKey = `${rec.surah}:${rec.fromAyah}`;
                      return (
                        <li key={rec.id} className="tilawah-history__item">
                          <div className="tilawah-history__text">
                            <span className="tilawah-history__range">{tasmiRangeLabel(rec)}</span>
                            <span className="tilawah-history__meta">
                              {new Date(rec.startedAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
                              {" · "}
                              {tr(`${ayahCount} ayat`, `${ayahCount} ${ayahCount === 1 ? "ayah" : "ayahs"}`)}
                              {" · "}
                              {tr(`${minutes(rec.durationSec)} mnt`, `${minutes(rec.durationSec)} min`)}
                            </span>
                            {mistakeCount > 0 ? (
                              <button
                                type="button"
                                className="tilawah-history__mistakes-btn"
                                onClick={() => onOpenTasmiRecord?.(rec)}
                              >
                                {tr(`Kesalahan ${mistakeCount}`, `Mistakes ${mistakeCount}`)}
                              </button>
                            ) : (
                              <span className="tilawah-history__clean-pill">{tr("Lancar", "Smooth")}</span>
                            )}
                          </div>
                          <div className="tilawah-history__actions">
                            <button
                              type="button"
                              className="tilawah-history__continue"
                              onClick={() => (onOpenTasmiRecord ? onOpenTasmiRecord(rec) : onContinue(firstKey))}
                            >
                              {tr("Ringkasan", "Summary")}
                            </button>
                            {onDeleteTasmi && (
                              <button
                                type="button"
                                className="tilawah-history__delete"
                                onClick={() => onDeleteTasmi(rec.id)}
                                aria-label={tr(`Hapus sesi ${tasmiRangeLabel(rec)}`, `Delete session ${tasmiRangeLabel(rec)}`)}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
