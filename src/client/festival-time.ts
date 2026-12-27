const DAY = 86400000;
const CST = 8 * 3600000;

// ChineseLunisolarCalendar, 2025–2099. Each entry is the ordinal day of
// lunar New Year followed by the length of the preceding twelfth month.
// This also avoids WebView/ICU versions that disagree at the midnight boundary.
const lunarYears = [
  2929,4829,3729,2629,4429,3430,2329,4229,3130,5030,3930,2830,4630,3530,2429,
  4329,3229,2230,4130,3030,4830,3730,2630,4530,3329,2329,4229,3230,5030,3930,
  2830,4629,3530,2429,4329,3329,2129,4029,2929,4830,3629,2630,4530,3429,2330,
  4230,3130,5030,3830,2729,4629,3630,2429,4329,3330,2230,4030,2930,4830,3729,
  2630,4530,3429,2430,4129,3029,4929,3829,2729,4629,3630,2529,4330,3230,2130,
];

function lunarMidnight(year: number) {
  return Date.UTC(year, 0, Math.floor(lunarYears[year - 2025] / 100)) - CST;
}

export function festivalTime(now: number, spring = false) {
  const year = new Date(now + CST).getUTCFullYear();
  const newYear = lunarMidnight(year);
  const target = spring ? (now < newYear ? newYear : lunarMidnight(year + 1)) : Date.UTC(year + 1, 0, 1) - CST;
  const seconds = Number.isFinite(target) ? Math.ceil((target - now) / 1000) : 0;
  const clock = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0'));
  const entry = lunarYears[year - 2025];
  const start = newYear - (entry % 100 - 21) * DAY;
  const end = newYear + 14 * DAY;
  return {
    clock,
    thaw: now >= start && now < end ? Math.min(1, (now - start) / (newYear - start)) : null,
    volume: now >= newYear - DAY && now < end ? Math.min(1, 1 + (now - newYear) / DAY) : null,
  };
}
