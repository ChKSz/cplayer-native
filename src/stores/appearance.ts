import { create } from 'zustand';
import { deleteMediaAsset, getMediaAsset, setMediaAsset } from '../services/cacheDb';

export type BackgroundMode = 'dynamic' | 'static' | 'blur' | 'custom' | 'oled';
export type PlayerStyle = 'vinyl' | 'immersive' | 'minimal' | 'cassette';

export interface AppearancePrefs {
  mode: BackgroundMode;
  playerStyle: PlayerStyle;
  doubleTap: boolean;
  longPress: boolean;
}

interface AppearanceState extends AppearancePrefs {
  customWallpaper: string | null;
  wallpaperLoaded: boolean;
  loadWallpaper: () => Promise<void>;
  setCustomWallpaper: (dataUrl: string) => Promise<void>;
  clearCustomWallpaper: () => Promise<void>;
}

const KEY = 'cp_appearance_v1';
const WALLPAPER_ASSET_KEY = 'wallpaper:main';
const VALID_MODES: BackgroundMode[] = ['dynamic', 'static', 'blur', 'custom', 'oled'];
const VALID_STYLES: PlayerStyle[] = ['vinyl', 'immersive', 'minimal', 'cassette'];

export function restoreAppearance(raw: string | null, legacyMotion: string | null): AppearancePrefs {
  const fallback: AppearancePrefs = {
    mode: legacyMotion === '0' || legacyMotion === 'false' ? 'static' : 'dynamic',
    playerStyle: 'vinyl',
    doubleTap: false,
    longPress: true,
  };
  try {
    const data = JSON.parse(raw ?? '{}');
    return {
      mode: VALID_MODES.includes(data.mode) ? data.mode : fallback.mode,
      playerStyle: VALID_STYLES.includes(data.playerStyle) ? data.playerStyle : fallback.playerStyle,
      doubleTap: typeof data.doubleTap === 'boolean' ? data.doubleTap : fallback.doubleTap,
      longPress: typeof data.longPress === 'boolean' ? data.longPress : fallback.longPress,
    };
  } catch {
    return fallback;
  }
}

function readInitialPrefs(): AppearancePrefs {
  try {
    return restoreAppearance(localStorage.getItem(KEY), localStorage.getItem('cp_fluid_motion'));
  } catch {
    return restoreAppearance(null, null);
  }
}

export const useAppearance = create<AppearanceState>((set, get) => ({
  ...readInitialPrefs(),
  customWallpaper: null,
  wallpaperLoaded: false,

  loadWallpaper: async () => {
    if (get().wallpaperLoaded) return;
    const saved = await getMediaAsset(WALLPAPER_ASSET_KEY);
    set({ customWallpaper: saved, wallpaperLoaded: true });
  },

  setCustomWallpaper: async (dataUrl: string) => {
    await setMediaAsset(WALLPAPER_ASSET_KEY, dataUrl);
    set({ customWallpaper: dataUrl, wallpaperLoaded: true, mode: 'custom' });
  },

  clearCustomWallpaper: async () => {
    await deleteMediaAsset(WALLPAPER_ASSET_KEY);
    set((s) => ({
      customWallpaper: null,
      wallpaperLoaded: true,
      mode: s.mode === 'custom' ? 'dynamic' : s.mode,
    }));
  },
}));

useAppearance.subscribe((state) => {
  try {
    const prefs: AppearancePrefs = {
      mode: state.mode,
      playerStyle: state.playerStyle,
      doubleTap: state.doubleTap,
      longPress: state.longPress,
    };
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* In-memory preferences still work. */
  }
});

/** Compress a user-picked image file into a compact JPEG/WebP data URL for local storage. */
export function compressImageFile(
  file: File,
  maxDimension = 1280,
  quality = 0.82,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('请选择图片文件'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('读取图片失败'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('不支持的图片格式'));
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) {
            reject(new Error('无效的图片尺寸'));
            return;
          }
          const scale = Math.min(1, maxDimension / Math.max(w, h));
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, tw, th);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(rawUrl);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
