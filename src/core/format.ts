/** バイト数を、人が読める大きさにする（分からなければ「不明」）。 */
export function formatBytes(bytes: number | null | undefined, unknown = "?"): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return unknown;
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 1000 && i < units.length - 1);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/** 名前から見て、本体が取り込める形か（DICOM の 1 ファイルか ZIP）。分割 ZIP（.zip.001）は取り込めない。 */
export function looksImportable(filename: string): boolean {
  return /\.(zip|dcm|dicom)$/i.test(filename.trim());
}

export function totalBytes(files: { bytes: number | null }[]): number | null {
  if (files.length === 0 || files.some((f) => f.bytes == null)) return null;
  return files.reduce((a, f) => a + (f.bytes as number), 0);
}

const UID_RE = /^[0-9]+(\.[0-9]+)*$/;
export function isUid(s: unknown): s is string {
  return typeof s === "string" && s.length <= 64 && UID_RE.test(s);
}
