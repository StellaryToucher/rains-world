// 24 小时连续太阳轨迹与光影时段计算（全场景与三套大世界地图共用）

export function wrapClockHour(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 12;
  return ((n % 24) + 24) % 24;
}

export function currentClockHour(date = new Date()) {
  return Math.round((date.getHours() + date.getMinutes() / 60) * 100) / 100;
}

export function formatClockHour(hour) {
  const n = Number(hour);
  if (!Number.isFinite(n)) return '12:00';
  if (Math.abs(n - 24) < 0.005) return '24:00';
  const clamped = ((n % 24) + 24) % 24;
  const totalMin = Math.round(clamped * 60) % 1440;
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function describeClockHour(hour) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  if (h < 5.0) return { icon: '🌌', label: '深夜' };
  if (h < 6.6) return { icon: '🌅', label: '破晓' };
  if (h < 9.0) return { icon: '🌤️', label: '清晨' };
  if (h < 15.8) return { icon: '☀️', label: '晴昼' };
  if (h < 18.0) return { icon: '🌇', label: '逢魔' };
  if (h < 19.6) return { icon: '🌆', label: '暮色' };
  return { icon: '🌙', label: '星夜' };
}

// 24 小时连续映射至引擎既有 0(昼) → 1(暮/曙) → 2(夜) 光色轴
export function hourToTod(hour) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  if (h < 4.8) return 2.0;
  if (h < 6.5) return 2.0 - (h - 4.8) / 1.7;
  if (h < 8.4) return 1.0 - (h - 6.5) / 1.9;
  if (h < 15.8) return 0.0;
  if (h < 17.7) return (h - 15.8) / 1.9;
  if (h < 19.5) return 1.0 + (h - 17.7) / 1.8;
  return 2.0;
}

// 计算连续 24 小时太阳/月光三维坐标（东升 → 正午高悬 → 西沉长影 → 月弧），保持与各场景阴影盒尺度一致
export function computeSolarPosition(hour, keys, center = [0, 0, 0]) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  const cx = center[0] || 0;
  const cy = center[1] || 0;
  const cz = center[2] || 0;
  const ref = keys?.[0]?.sunP || [18, 26, 22];
  const radius = Math.max(14, Math.hypot(ref[0] - cx, ref[1] - cy, ref[2] - cz));

  if (h >= 5.0 && h <= 19.0) {
    const u = (h - 5.0) / 14.0; // 0 = 东升, 0.5 = 正午, 1 = 西落
    const sinArc = Math.sin(u * Math.PI);
    const el = 0.16 + sinArc * 0.94;
    const az = (0.5 - u) * Math.PI * 0.94; // +X(东) -> +Z(南) -> -X(西)
    return [
      cx + radius * Math.cos(el) * Math.sin(az),
      cy + radius * Math.sin(el),
      cz + radius * Math.cos(el) * Math.cos(az),
    ];
  }

  // 夜间清冷月光缓慢移弧（19:00 → 次日 05:00），两端平滑过渡无跳变
  const nightSpan = 10.0;
  const nu = h >= 19.0 ? (h - 19.0) / nightSpan : (h + 5.0) / nightSpan;
  const sinMoon = Math.sin(nu * Math.PI);
  const el = 0.44 + sinMoon * 0.56;
  const az = (0.5 - nu) * Math.PI * 0.72 + Math.PI;
  return [
    cx + radius * Math.cos(el) * Math.sin(az),
    cy + radius * Math.sin(el),
    cz + radius * Math.cos(el) * Math.cos(az),
  ];
}

export function computeSolarSkyYaw(hour) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  return 0.18 + (h / 24) * 1.45;
}
