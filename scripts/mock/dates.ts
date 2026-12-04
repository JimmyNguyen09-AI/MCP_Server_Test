// Ngày làm việc dưới dạng "số ngày kể từ 1970-01-01" cho nhanh; xuất ra chuỗi ISO. "Hôm nay" cố định để dữ liệu tất định.
export const TODAY_ISO = "2026-11-30";
export const FOUNDED_ISO = "2016-03-01";

const MS = 86_400_000;
export const day = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / MS);
export const iso = (d: number): string => new Date(d * MS).toISOString().slice(0, 10);
export const TODAY = day(TODAY_ISO);
export const FOUNDED = day(FOUNDED_ISO);

export const addMonths = (d: number, n: number): number => {
  const x = new Date(d * MS);
  return day(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, x.getUTCDate())).toISOString().slice(0, 10));
};
export const monthStart = (d: number): number => {
  const x = new Date(d * MS);
  return day(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1)).toISOString().slice(0, 10));
};
export const isWeekday = (d: number): boolean => {
  const w = new Date(d * MS).getUTCDay();
  return w !== 0 && w !== 6;
};

/** Mốc thời gian ISO (UTC) tại ngày d, giờ h, phút m. */
export const ts = (d: number, h = 9, m = 0, s = 0): string => `${iso(d)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}Z`;
/** Mốc thời gian tại d cộng thêm `minutes` phút kể từ 00:00. */
export const tsAt = (d: number, minutes: number): string => new Date(d * MS + minutes * 60_000).toISOString().slice(0, 19) + "Z";
export const clampDay = (d: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, d));
