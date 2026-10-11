import { useEffect, useMemo, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Check, LoaderCircle, Monitor, RefreshCw } from "lucide-react";
import { t } from "./i18n";
import "./wallpaper-library.css";

export interface SystemWallpaper { id: string; name: string; group: string; path: string; current: boolean; thumbnail?: string | null }

const GROUP_LABELS: Record<string, string> = {
  current: "当前桌面",
  windows: "Windows",
  theme: "主题壁纸",
  spotlight: "Windows 聚焦",
  lockscreen: "锁屏图片",
  other: "其他壁纸",
};
const PAGE = 12;
let cached: Promise<SystemWallpaper[]> | null = null;

export function loadSystemWallpapers(refresh = false) {
  if (!cached || refresh) {
    cached = invoke<SystemWallpaper[]>("list_system_wallpapers");
    cached.catch(() => { cached = null; });
  }
  return cached;
}

/** Normalize Windows paths so canonical (`\\?\C:\...`) and listed paths compare equal. */
export function sameWallpaperPath(a: string, b: string) {
  const normalize = (value: string) => value.replace(/^image:/, "").replace(/^\\\\\?\\/, "").replace(/\//g, "\\").toLowerCase();
  return normalize(a) === normalize(b);
}

export function wallpaperLabel(item: SystemWallpaper) {
  if (item.group === "current" && !item.name) return t("当前桌面壁纸");
  const [, stem = item.name] = item.name.split(" · ");
  return stem.replace(/^img/i, "#");
}

/** Thumbnail, then the original image, then the name: never a broken-image icon. */
function WallpaperThumbnail({ item }: { item: SystemWallpaper }) {
  const sources = [item.thumbnail, item.path].filter((value): value is string => !!value);
  const [attempt, setAttempt] = useState(0);
  if (attempt >= sources.length) return <span className="wallpaper-fallback">{wallpaperLabel(item)}</span>;
  return <img key={attempt} src={convertFileSrc(sources[attempt])} alt="" loading="lazy" decoding="async" draggable={false}
    onError={() => setAttempt(value => value + 1)} />;
}

/** Grid of Windows system wallpapers; choosing one sets an image background. */
export default function WallpaperLibrary({ native, background, disabled, onSelect, onError }: {
  native: boolean;
  background: string;
  disabled?: boolean;
  onSelect: (background: string) => void;
  onError: (error: unknown) => void;
}) {
  const [items, setItems] = useState<SystemWallpaper[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(PAGE);
  const [applying, setApplying] = useState("");
  const load = (refresh = false) => {
    if (!native) return;
    setLoading(true);
    loadSystemWallpapers(refresh)
      .then(setItems)
      .catch(error => { setItems([]); onError(error); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [native]);
  const shown = useMemo(() => (items || []).slice(0, visible), [items, visible]);
  const groups = useMemo(() => {
    const result: { group: string; items: SystemWallpaper[] }[] = [];
    for (const item of shown) {
      const group = item.current ? "current" : item.group;
      const entry = result.find(value => value.group === group);
      if (entry) entry.items.push(item); else result.push({ group, items: [item] });
    }
    return result;
  }, [shown]);
  if (!native) return <p className="fine-print wallpaper-note"><Monitor size={13} />{t("系统壁纸库需要 Windows 桌面应用。")}</p>;
  async function choose(item: SystemWallpaper) {
    setApplying(item.id);
    try {
      onSelect(`image:${await invoke<string>("import_asset", { path: item.path })}`);
    } catch (error) {
      onError(error);
    } finally {
      setApplying("");
    }
  }
  return (
    <div className="wallpaper-library">
      <div className="wallpaper-library-header">
        <h3>{t("壁纸")}</h3>
        <button type="button" className="wallpaper-refresh" aria-label={t("刷新壁纸列表")} title={t("刷新壁纸列表")} disabled={loading} onClick={() => load(true)}>
          {loading ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}
        </button>
      </div>
      {items === null || (loading && !items.length) ? <p className="fine-print">{t("正在读取系统壁纸…")}</p>
        : !items.length ? <p className="fine-print">{t("没有找到系统壁纸，可使用下方的导入图片背景。")}</p>
        : groups.map(({ group, items: entries }) => (
          <section key={group} className="wallpaper-group">
            <h4>{t(GROUP_LABELS[group] || GROUP_LABELS.other)}</h4>
            <div className="wallpaper-grid">
              {entries.map(item => {
                const selected = background.startsWith("image:") && sameWallpaperPath(background, item.path);
                return (
                  <button key={item.id} type="button" className={`wallpaper-item ${selected ? "selected" : ""}`} disabled={disabled || !!applying}
                    aria-pressed={selected} aria-label={item.current ? t("当前桌面壁纸") : t("壁纸 {name}", { name: wallpaperLabel(item) })}
                    title={item.path} onClick={() => void choose(item)}>
                    <WallpaperThumbnail item={item} />
                    {selected && <span className="wallpaper-check"><Check size={13} /></span>}
                    {applying === item.id && <span className="wallpaper-busy"><LoaderCircle size={15} className="spin" /></span>}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      {items && items.length > visible && (
        <button type="button" className="text-button wallpaper-more" onClick={() => setVisible(value => value + PAGE)}>
          {t("显示更多壁纸（还有 {count} 张）", { count: items.length - visible })}
        </button>
      )}
    </div>
  );
}
