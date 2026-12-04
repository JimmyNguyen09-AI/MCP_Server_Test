// Gỡ bí mật (chuỗi kết nối, mật khẩu, tên người dùng, host) khỏi mọi chuỗi sắp đưa ra ngoài (kết quả công cụ, log).
const MIN_SECRET_LENGTH = 6;

export function redact(text: string, secrets: Iterable<string | undefined>): string {
  let out = text;
  const list = [...secrets]
    .filter((s): s is string => typeof s === "string" && s.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length); // gỡ chuỗi dài trước (URL trước mật khẩu)
  for (const secret of list) out = out.split(secret).join("***");
  return out;
}

/** Mọi mảnh nhạy cảm của một chuỗi kết nối: toàn chuỗi, mật khẩu (thô, giải mã, mã hoá), user, host. */
export function connectionSecrets(connectionString: string | undefined): string[] {
  if (!connectionString) return [];
  const out = new Set<string>([connectionString]);
  try {
    const u = new URL(connectionString);
    const add = (v: string) => {
      if (v) out.add(v);
    };
    add(u.password);
    try {
      add(decodeURIComponent(u.password));
    } catch {
      /* mật khẩu không phải dạng mã hoá URL hợp lệ: bỏ qua */
    }
    add(encodeURIComponent(decodeSafe(u.password)));
    add(u.username);
    try {
      add(decodeURIComponent(u.username));
    } catch {
      /* như trên */
    }
    add(u.host);
    add(u.hostname);
  } catch {
    /* không phải URL: chỉ gỡ toàn chuỗi */
  }
  return [...out];
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Host đã che để ghi vào thông báo lỗi: "ep-***.neon.tech". Không bao giờ có user / mật khẩu. */
export function maskHost(connectionString: string | undefined): string {
  if (!connectionString) return "(không rõ)";
  try {
    const labels = new URL(connectionString).hostname.split(".");
    if (labels.length < 3) return "***";
    return `${labels[0].slice(0, 3)}***.${labels.slice(-2).join(".")}`;
  } catch {
    return "(không rõ)";
  }
}
