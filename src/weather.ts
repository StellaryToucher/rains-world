/**
 * 真实天气静默同步（纯后台低频 HTTP 查询，0 Token，不进模型上下文，网络异常静默兜底）。
 */

export interface WeatherSnapshot {
  weather: 'clear' | 'rain'
  desc: string
  fetchedAtMs: number
}

/** Strip control chars and framing delimiters from city labels before context output. */
function sanitizeCityLabel(raw: string): string {
  return raw
    .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\[\]<>{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24)
    .trim()
}

const WTTR_DRIZZLE_CODES = new Set([176, 263, 266, 281, 284, 293, 296])
const WTTR_LIGHT_RAIN_CODES = new Set([299, 302, 311, 353])
const WTTR_SHOWER_CODES = new Set([305, 308, 314, 356, 359])
const WTTR_SNOW_CODES = new Set([179, 182, 185, 227, 230, 317, 320, 323, 326, 329, 332, 335, 338, 350, 362, 365, 368, 371, 374, 377])
const WTTR_THUNDER_CODES = new Set([200, 386, 389, 392, 395])
const WTTR_FOG_CODES = new Set([143, 248, 260])

/** Map standard WWO weather codes to fixed Chinese weather labels without echoing third-party text. */
export function interpretWttrWeather(
  code: number,
  tempC?: number,
  precipMM?: number,
): { weather: 'clear' | 'rain'; desc: string } {
  let label = '多云'
  let codeRain = false
  if (code === 113) {
    label = '晴'
  } else if (code === 116) {
    label = '多云'
  } else if (code === 119 || code === 122) {
    label = '阴'
  } else if (WTTR_FOG_CODES.has(code)) {
    label = '薄雾'
  } else if (WTTR_DRIZZLE_CODES.has(code)) {
    label = '毛毛雨'
    codeRain = true
  } else if (WTTR_LIGHT_RAIN_CODES.has(code)) {
    label = '弱降雨'
    codeRain = true
  } else if (WTTR_SHOWER_CODES.has(code)) {
    label = '阵雨'
    codeRain = true
  } else if (WTTR_SNOW_CODES.has(code)) {
    label = '微雪'
    codeRain = true
  } else if (WTTR_THUNDER_CODES.has(code)) {
    label = '雷阵雨'
    codeRain = true
  }

  const precipRain = typeof precipMM === 'number' && Number.isFinite(precipMM) && precipMM > 0.08
  const rain = codeRain || precipRain
  if (!codeRain && precipRain) {
    label = '微雨'
  }
  const tempPart = typeof tempC === 'number' && Number.isFinite(tempC) ? `${Math.round(tempC)}°C ` : ''
  return {
    weather: rain ? 'rain' : 'clear',
    desc: `${tempPart}${label}`.trim(),
  }
}

/** WMO 天气码中文简述与是否触发院内微雨粒子。 */
export function interpretWmoWeather(code: number, tempC?: number, city?: string): { weather: 'clear' | 'rain'; desc: string } {
  let label = '晴'
  let rain = false
  if (code === 0) {
    label = '晴'
  } else if (code === 1 || code === 2) {
    label = '多云'
  } else if (code === 3) {
    label = '阴'
  } else if (code === 45 || code === 48) {
    label = '薄雾'
  } else if (code >= 51 && code <= 57) {
    label = '毛毛雨'
    rain = true
  } else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    label = code === 61 || code === 80 ? '弱降雨' : '阵雨'
    rain = true
  } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    label = '微雪'
    rain = true
  } else if (code >= 95) {
    label = '雷阵雨'
    rain = true
  }

  const tempPart = typeof tempC === 'number' && Number.isFinite(tempC) ? `${Math.round(tempC)}°C ` : ''
  const cleanCity = city ? sanitizeCityLabel(city) : ''
  const cityPart = cleanCity ? `${cleanCity} · ` : ''
  return {
    weather: rain ? 'rain' : 'clear',
    desc: `${cityPart}${tempPart}${label}`.trim(),
  }
}

export async function fetchRealWeather(
  cityHint = '',
  fetchImpl: typeof fetch = fetch,
): Promise<WeatherSnapshot | null> {
  const hint = cityHint.trim()
  try {
    // 1. 若填写了明确城市名或 "lat,lon"，走 Open-Meteo 免 Key 接口
    if (hint) {
      let lat: number | null = null
      let lon: number | null = null
      let resolvedName = hint
      const coordMatch = hint.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
      if (coordMatch) {
        lat = Number(coordMatch[1])
        lon = Number(coordMatch[2])
        resolvedName = ''
      } else {
        const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(hint)}&count=1&language=zh&format=json`
        const geoRes = await fetchImpl(geoUrl, { signal: AbortSignal.timeout(4000) })
        if (geoRes.ok) {
          const geoJson = (await geoRes.json()) as { results?: Array<{ name?: string; latitude?: number; longitude?: number }> }
          const hit = geoJson.results?.[0]
          if (hit && typeof hit.latitude === 'number' && typeof hit.longitude === 'number') {
            lat = hit.latitude
            lon = hit.longitude
            resolvedName = hit.name || hint
          }
        }
      }

      if (lat !== null && lon !== null) {
        const fcUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,precipitation,weather_code&timezone=auto`
        const fcRes = await fetchImpl(fcUrl, { signal: AbortSignal.timeout(4000) })
        if (fcRes.ok) {
          const fcJson = (await fcRes.json()) as {
            current?: { temperature_2m?: number; precipitation?: number; weather_code?: number }
          }
          const cur = fcJson.current
          if (cur && typeof cur.weather_code === 'number') {
            const base = interpretWmoWeather(cur.weather_code, cur.temperature_2m, resolvedName)
            const precipRain = typeof cur.precipitation === 'number' && cur.precipitation > 0.08
            return {
              weather: precipRain ? 'rain' : base.weather,
              desc: base.desc,
              fetchedAtMs: Date.now(),
            }
          }
        }
      }
      // 显式填写了城市/坐标但 Open-Meteo 查询失败时，不回退到出口 IP 的 wttr.in，避免把外地天气张冠李戴记进指定城市
      return null
    }

    // 2. 未填城市时自动走 wttr.in JSON（仅映射数字天气码，不透传外部自由文本）
    const wttrRes = await fetchImpl('https://wttr.in/?format=j1', {
      headers: { 'User-Agent': 'cortico-world-house/0.1' },
      signal: AbortSignal.timeout(4000),
    })
    if (!wttrRes.ok) return null
    const wttr = (await wttrRes.json()) as {
      current_condition?: Array<{
        temp_C?: string
        precipMM?: string
        weatherCode?: string
      }>
    }
    const cond = wttr.current_condition?.[0]
    if (!cond) return null
    const temp = typeof cond.temp_C === 'string' && cond.temp_C.trim() ? Number(cond.temp_C) : NaN
    const precip = Number(cond.precipMM ?? '0')
    const code = Number(cond.weatherCode ?? '0')
    const mapped = interpretWttrWeather(code, temp, precip)
    return {
      weather: mapped.weather,
      desc: mapped.desc,
      fetchedAtMs: Date.now(),
    }
  } catch {
    return null
  }
}
