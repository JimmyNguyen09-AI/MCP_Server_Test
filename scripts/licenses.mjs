// Giấy phép của toàn bộ cây phụ thuộc (cho public-release). `node scripts/licenses.mjs [--prod]`
// Đọc package.json của từng gói trong node_modules (không gọi mạng, không thêm thư viện).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const prod = process.argv.includes("--prod");
const tree = JSON.parse(execFileSync("npm", ["ls", "--all", "--json", ...(prod ? ["--omit=dev"] : [])], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
const seen = new Map();
let notInstalled = 0;
const walk = (deps, trail) => {
  for (const [name, node] of Object.entries(deps ?? {})) {
    if (!node.version) {
      notInstalled++; // phụ thuộc tuỳ chọn của nền tảng khác (không cài trên máy này)
      continue;
    }
    const key = `${name}@${node.version}`;
    if (!seen.has(key)) seen.set(key, { name, version: node.version, path: trail });
    walk(node.dependencies, trail);
  }
};
walk(tree.dependencies, "");

const rows = [];
for (const [, info] of seen) {
  let license = "(không đọc được)";
  for (const dir of [join(process.cwd(), "node_modules", info.name)]) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? (pkg.licenses ? pkg.licenses.map((l) => l.type).join(" OR ") : "(không khai)");
      break;
    } catch {
      /* gói lồng ở thư mục khác */
    }
  }
  rows.push({ name: info.name, version: info.version, license });
}
rows.sort((a, b) => a.name.localeCompare(b.name));
const byLicense = new Map();
for (const r of rows) byLicense.set(r.license, (byLicense.get(r.license) ?? 0) + 1);
console.log(`${rows.length} gói đã cài (${prod ? "chỉ phụ thuộc chạy thật" : "cả phụ thuộc dev"}); bỏ qua ${notInstalled} gói tuỳ chọn của nền tảng khác. Theo giấy phép:`);
for (const [l, n] of [...byLicense.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${l}`);
const odd = rows.filter((r) => !/^(MIT|ISC|Apache-2\.0|BSD-[23]-Clause|0BSD|BlueOak-1\.0\.0|CC0-1\.0|Unlicense|Python-2\.0|CC-BY-4\.0|MIT-0|\(MIT OR Apache-2\.0\)|\(MIT AND Zlib\)|MPL-2\.0 OR Apache-2\.0)$/.test(r.license));
console.log(odd.length ? "\nCần xem tay (không thuộc nhóm MIT/ISC/Apache/BSD):" : "\nMọi gói thuộc nhóm MIT / ISC / Apache-2.0 / BSD / 0BSD…");
for (const r of odd) console.log(`  ${r.name}@${r.version}: ${r.license}`);
if (process.argv.includes("--list")) for (const r of rows) console.log(`${r.name}@${r.version}\t${r.license}`);
