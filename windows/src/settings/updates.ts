/**
 * Release checks for the Windows port.
 *
 * The package is unsigned and has no signed update feed, so DogSC does not
 * download or replace itself. It compares GitHub Releases with the running
 * version and opens the release page for a manual install.
 */
import { APP_VERSION, RELEASES_API_URL } from "../appInfo";
import { t } from "../i18n";

export interface ReleaseInfo {
  version: string;
  name: string;
  url: string;
  publishedAt: string;
  notes: string;
  installer?: { name: string; url: string; size: number };
}
export type UpdateResult =
  | { status: "available"; release: ReleaseInfo; checkedAt: number }
  | { status: "current"; latest?: ReleaseInfo; checkedAt: number };
export interface UpdatePreferences { automatic: boolean; lastCheck: number; skippedVersion?: string }

const storageKey = "dogsc-update-preferences";
export const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Numeric dotted versions; a pre-release suffix sorts before the same release. */
export function compareVersions(a: string, b: string) {
  const parse = (value: string) => {
    const [core, pre = ""] = value.trim().replace(/^v/i, "").split("-", 2);
    return { parts: core.split(".").map(part => Number.parseInt(part, 10) || 0), pre };
  };
  const left = parse(a), right = parse(b);
  for (let index = 0; index < Math.max(left.parts.length, right.parts.length); index++) {
    const difference = (left.parts[index] || 0) - (right.parts[index] || 0);
    if (difference) return Math.sign(difference);
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}

type GitHubRelease = {
  tag_name?: string; name?: string; html_url?: string; published_at?: string; body?: string;
  draft?: boolean; prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string; size?: number }[];
};

/** Pick the newest published release that ships a Windows installer. */
export function newestWindowsRelease(releases: GitHubRelease[]): ReleaseInfo | undefined {
  const candidates = releases.flatMap(release => {
    if (release.draft || release.prerelease || !release.tag_name || !release.html_url) return [];
    const installer = release.assets?.find(asset => /\.(exe|msi)$/i.test(asset.name || "") && /(win|setup|x64)/i.test(asset.name || ""));
    const version = (/(\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)/.exec(release.tag_name)?.[1]) || "";
    if (!installer || !version) return [];
    return [{
      version, name: release.name || release.tag_name, url: release.html_url, publishedAt: release.published_at || "",
      notes: (release.body || "").trim(),
      installer: { name: installer.name || "", url: installer.browser_download_url || release.html_url, size: installer.size || 0 },
    }];
  });
  return candidates.sort((a, b) => compareVersions(b.version, a.version))[0];
}

export async function checkForUpdates(currentVersion = APP_VERSION, fetcher: typeof fetch = fetch): Promise<UpdateResult> {
  const response = await fetcher(RELEASES_API_URL, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
  if (response.status === 404) return { status: "current", checkedAt: Date.now() };
  if (!response.ok) throw Error(response.status === 403 ? t("GitHub 暂时限制了检查频率，请稍后再试。") : t("检查更新失败：HTTP {status}", { status: response.status }));
  const latest = newestWindowsRelease(await response.json() as GitHubRelease[]);
  const checkedAt = Date.now();
  return latest && compareVersions(latest.version, currentVersion) > 0 ? { status: "available", release: latest, checkedAt } : { status: "current", latest, checkedAt };
}

export function loadUpdatePreferences(): UpdatePreferences {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(storageKey) || "null") as Partial<UpdatePreferences> | null;
    return { automatic: value?.automatic !== false, lastCheck: Number(value?.lastCheck) || 0, skippedVersion: typeof value?.skippedVersion === "string" ? value.skippedVersion : undefined };
  } catch {
    return { automatic: true, lastCheck: 0 };
  }
}

export function saveUpdatePreferences(value: UpdatePreferences) {
  try { globalThis.localStorage?.setItem(storageKey, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export function automaticCheckDue(preferences: UpdatePreferences, now = Date.now()) {
  return preferences.automatic && now - preferences.lastCheck >= UPDATE_INTERVAL_MS;
}
