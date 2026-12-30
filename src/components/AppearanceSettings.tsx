import { useEffect, useRef, type ChangeEvent } from 'react';
import {
  compressImageFile,
  useAppearance,
  type BackgroundMode,
  type PlayerStyle,
} from '../stores/appearance';
import { usePlayerStore } from '../stores/usePlayerStore';

const playerStyles: [PlayerStyle, string][] = [
  ['vinyl', '经典黑胶'],
  ['immersive', '沉浸封面'],
  ['minimal', '极简模式'],
  ['cassette', '磁带模式'],
];

const bgModes: [BackgroundMode, string][] = [
  ['dynamic', '流体渐变'],
  ['static', '封面取色'],
  ['blur', '模糊封面'],
  ['custom', '自定义'],
  ['oled', 'OLED 黑'],
];

function Switch({
  title,
  hint,
  checked,
  change,
}: {
  title: string;
  hint: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <button
      className="pref-row tap-soft"
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => change(!checked)}
    >
      <span className="pref-text">
        <span className="pref-title">{title}</span>
        <span className="pref-sub">{hint}</span>
      </span>
      <span className={`toggle-switch ${checked ? 'on' : ''}`}>
        <span className="toggle-thumb" />
      </span>
    </button>
  );
}

export function AppearanceSettings() {
  const mode = useAppearance((s) => s.mode);
  const playerStyle = useAppearance((s) => s.playerStyle);
  const doubleTap = useAppearance((s) => s.doubleTap);
  const longPress = useAppearance((s) => s.longPress);
  const customWallpaper = useAppearance((s) => s.customWallpaper);
  const loadWallpaper = useAppearance((s) => s.loadWallpaper);
  const setCustomWallpaper = useAppearance((s) => s.setCustomWallpaper);
  const clearCustomWallpaper = useAppearance((s) => s.clearCustomWallpaper);

  const powerSave = usePlayerStore((s) => s.fluidPowerSave);
  const setPreference = usePlayerStore((s) => s.setPreference);
  const showToast = usePlayerStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void loadWallpaper();
  }, [loadWallpaper]);

  const onWallpaperPicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, 1280, 0.82);
      await setCustomWallpaper(dataUrl);
      showToast('自定义壁纸已应用');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '壁纸设置失败');
    }
  };

  return (
    <>
      <div className="pref-title appearance-section-title">播放页风格</div>
      <div className="appearance-choices style-grid" role="group" aria-label="播放页风格">
        {playerStyles.map(([value, label]) => (
          <button
            type="button"
            className="tap-soft"
            key={value}
            aria-pressed={playerStyle === value}
            onClick={() => useAppearance.setState({ playerStyle: value })}
          >
            <span className={`style-preview ${value}`} aria-hidden="true">
              {value === 'minimal' && (
                <>
                  <i className="sp-mini-cover" />
                  <i className="sp-mini-line" />
                  <i className="sp-mini-line active" />
                  <i className="sp-mini-line" />
                </>
              )}
              {value === 'cassette' && (
                <>
                  <i className="sp-cas-label" />
                  <i className="sp-cas-win">
                    <b />
                    <b />
                  </i>
                </>
              )}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="pref-title appearance-section-title">播放背景</div>
      <div className="appearance-choices bg-grid" role="group" aria-label="播放背景">
        {bgModes.map(([value, label]) => (
          <button
            type="button"
            className="tap-soft"
            key={value}
            aria-pressed={mode === value}
            onClick={() => useAppearance.setState({ mode: value })}
          >
            <span
              className={`appearance-swatch ${value}`}
              style={
                value === 'custom' && customWallpaper
                  ? {
                      backgroundImage: `url(${customWallpaper})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }
                  : undefined
              }
            />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {mode === 'custom' && (
        <div className="wallpaper-actions-row">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void onWallpaperPicked(e)}
          />
          <button
            type="button"
            className="secondary-btn tap wallpaper-pick-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            选择自定义壁纸
          </button>
          {customWallpaper && (
            <button
              type="button"
              className="danger-btn tap wallpaper-clear-btn"
              onClick={() => {
                void clearCustomWallpaper().then(() => showToast('已清除自定义壁纸'));
              }}
            >
              清除壁纸
            </button>
          )}
        </div>
      )}

      {mode === 'dynamic' && (
        <Switch
          title="流体省电模式"
          hint="降低渲染分辨率，限制到 30 帧"
          checked={powerSave}
          change={(v) => setPreference('fluidPowerSave', v)}
        />
      )}
      <Switch
        title="双击唱片快捷收藏"
        hint="喜欢或取消喜欢 · 单击仍可看歌词"
        checked={doubleTap}
        change={(v) => useAppearance.setState({ doubleTap: v })}
      />
      <Switch
        title="长按唱片管理歌单"
        hint="选择歌单或新建并存入"
        checked={longPress}
        change={(v) => useAppearance.setState({ longPress: v })}
      />
    </>
  );
}
