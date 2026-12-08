import React, { useEffect, useState } from 'react';
import { Cloud, CloudLightning, CloudRain, CloudSnow, Cpu, HardDrive, Monitor, Sun } from 'lucide-react';
import type { ClockStyle, SystemStats, UiLanguage, WeatherInfo } from '../types/aura';
import { getLocale, resolveLang } from '../utils/i18n';

export const ClockWidget: React.FC<{ accentRgb: string; styleMode?: ClockStyle; lang?: UiLanguage }> = ({
  accentRgb,
  styleMode = 'large',
  lang = 'ru',
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let tid = 0;
    const scheduleMinute = () => {
      const d = new Date();
      setNow(d);
      const msToNextMin = Math.max(250, (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 60);
      tid = window.setTimeout(scheduleMinute, msToNextMin);
    };
    scheduleMinute();
    return () => window.clearTimeout(tid);
  }, []);

  const hours = now.getHours().toString().padStart(2, '0');
  const mins = now.getMinutes().toString().padStart(2, '0');
  const dateStr = now.toLocaleDateString(resolveLang(lang) === 'en' ? 'en-US' : 'ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  if (styleMode === 'minimal') {
    return (
      <div
        className="glass-pill"
        style={{
          padding: '8px 16px',
          borderRadius: 999,
          display: 'inline-flex',
          alignItems: 'baseline',
          gap: 10,
          pointerEvents: 'none',
        }}
      >
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
          {hours}:{mins}
        </span>
        <span style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.6)', textTransform: 'capitalize' }}>{dateStr}</span>
      </div>
    );
  }

  return (
    <div style={{ textAlign: 'center', pointerEvents: 'none' }}>
      <div
        style={{
          fontFamily: 'var(--font-display)',
          fontSize: 60,
          fontWeight: 700,
          lineHeight: 0.96,
          letterSpacing: '-0.04em',
          color: 'rgba(255, 255, 255, 0.94)',
          textShadow: `0 6px 28px rgba(${accentRgb}, 0.35)`,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {hours}:{mins}
      </div>
      <div
        style={{
          marginTop: 5,
          fontSize: 12.5,
          fontWeight: 500,
          letterSpacing: '0.05em',
          textTransform: 'capitalize',
          color: 'rgba(255, 255, 255, 0.62)',
        }}
      >
        {dateStr}
      </div>
    </div>
  );
};

export const WeatherWidget: React.FC<{ weather: WeatherInfo | null; accentHex: string; lang?: UiLanguage }> = ({
  weather,
  accentHex,
  lang = 'ru',
}) => {
  const t = getLocale(lang);
  const Icon =
    weather?.icon === 'rain'
      ? CloudRain
      : weather?.icon === 'snow'
        ? CloudSnow
        : weather?.icon === 'storm'
          ? CloudLightning
          : weather?.icon === 'cloud'
            ? Cloud
            : Sun;

  return (
    <div
      className="glass-pill"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        padding: '9px 14px',
        borderRadius: 16,
      }}
    >
      <Icon size={20} color={accentHex} />
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.1, color: '#fff' }}>
          {weather ? `${weather.tempC > 0 ? '+' : ''}${weather.tempC}°C` : '--°C'}
        </div>
        <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>
          {weather ? `${weather.condition} · ${weather.city}` : t.weatherLoading}
        </div>
      </div>
    </div>
  );
};

export const SystemStatsWidget: React.FC<{
  stats: SystemStats | null;
  monitorIndex: number;
  totalMonitors: number;
  accentHex: string;
  lang?: UiLanguage;
}> = ({ stats, monitorIndex, totalMonitors, accentHex, lang = 'ru' }) => {
  const t = getLocale(lang);
  return (
    <div
      className="glass-pill"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 12,
        padding: '8px 14px',
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 600,
        color: 'rgba(255,255,255,0.84)',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <Cpu size={13} color={accentHex} />
        CPU {stats ? `${stats.cpuPercent}%` : '--'}
      </span>
      <span style={{ opacity: 0.25 }}>|</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <HardDrive size={13} color={accentHex} />
        RAM {stats ? `${stats.ramUsedGb}/${stats.ramTotalGb} ${t.gbUnit}` : '--'}
      </span>
      <span style={{ opacity: 0.25 }}>|</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <Monitor size={13} color={accentHex} />
        {t.monitorWord} {monitorIndex + 1}/{Math.max(1, totalMonitors)}
      </span>
    </div>
  );
};
