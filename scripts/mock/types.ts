import type { Rng } from "./rng";

export type Cell = string | number | boolean | null | string[] | unknown[] | Record<string, unknown>;
export type Row = Record<string, Cell>;
export type Dataset = Record<string, Row[]>;

export interface Ctx {
  rng: Rng;
  data: Dataset;
  /** Câu SQL chạy SAU khi chèn xong (vòng khoá ngoại), do script tự sinh từ dữ liệu giả. */
  post: string[];
}

/** Phần dữ liệu nhân viên dùng chung giữa các mảng (id, ngày vào / nghỉ, phòng ban). */
export interface Emp {
  id: number;
  hired: number;
  terminated: number | null;
  deptCode: string;
  deptId: number;
  level: number;
}
export const employedOn = (e: Emp, d: number): boolean => e.hired <= d && (e.terminated === null || d <= e.terminated);
