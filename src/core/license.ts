import type { CommercialUse, LicenseInfo } from "./types";

/**
 * ライセンスの名前・識別子・URL から、商用利用の可否を判定する。
 *
 * 判定できるのは Creative Commons と、よく知られた許諾だけ。それ以外・空・"unknown" は **不明** にする
 * （分からないものを「可」としない）。
 */
export function commercialUse(nameOrId: string, url?: string | null): CommercialUse {
  const s = `${nameOrId} ${url ?? ""}`.toLowerCase();
  if (!nameOrId.trim() && !url) return "unknown";
  if (/\bnon-?commercial\b|by-nc|\bnc-(sa|nd)\b|-nc-|-nc\b/.test(s)) return "not-allowed";
  if (/cc0|cc-zero|public ?domain|creativecommons\.org\/publicdomain/.test(s)) return "allowed";
  if (/cc[- ]by|creative commons attribution|creativecommons\.org\/licenses\/by(-sa|-nd)?\//.test(s)) return "allowed";
  if (/\b(mit|apache[- ]?(license[- ])?2(\.0)?|apache|bsd|odbl|odc-by|pddl|cdla-permissive)\b/.test(s)) return "allowed";
  return "unknown";
}

export function licenseInfo(name: string | null | undefined, url?: string | null): LicenseInfo {
  const n = (name ?? "").trim();
  const u = url && /^https:\/\//.test(url) ? url : null;
  return { name: n, url: u, commercial: commercialUse(n, u) };
}
