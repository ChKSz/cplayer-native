import { useEffect, useRef, type ChangeEvent } from 'react';
import {
  compressImageFile,
  useAppearance,
  type BackgroundMode,
  type PlayerStyle,
} from '../stores/appearance';
import { usePlayerStore } from '../stores/usePlayerStore';

export const PLAYER_STYLE_LABELS: Record<PlayerStyle, string> = {
  vinyl: '经典黑胶',
  immersive: '沉浸封面',
  minimal: '极简模式',
  cassette: '磁带模式',
};

export const BG_MODE_LABELS: Record<BackgroundMode, string> = {
  dynamic: '流体渐变',
  static: '封面取色',
  blur: '模糊封面',
  custom: '自定义',
  oled: 'OLED 黑',
};

const playerStyles: [PlayerStyle, string][] = [
  ['vinyl', PLAYER_STYLE_LABELS.vinyl],
  ['immersive', PLAYER_STYLE_LABELS.immersive],
  ['minimal', PLAYER_STYLE_LABELS.minimal],
  ['cassette', PLAYER_STYLE_LABELS.cassette],
];

const bgModes: [BackgroundMode, string][] = [
  ['dynamic', BG_MODE_LABELS.dynamic],
  ['static', BG_MODE_LABELS.static],
  ['blur', BG_MODE_LABELS.blur],
  ['custom', BG_MODE_LABELS.custom],
  ['oled', BG_MODE_LABELS.oled],
];

export function AppearanceSettings({ mode: panelMode = 'visuals' }: { mode?: 'visuals' | 'all' }) {
  const bgMode = useAppearance((s) => s.mode);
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
    <div className="form-stack" style={{ gap: 14 }}>
      <div className="sys-section">
        <div className="sys-section-label">播放页风格</div>
        <div className="sys-group sys-group-pad">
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
        </div>
      </div>

      <div className="sys-section">
        <div className="sys-section-label">背景模式</div>
        <div className="sys-group sys-group-pad">
          <div className="appearance-choices bg-grid" role="group" aria-label="播放背景">
            {bgModes.map(([value, label]) => (
              <button
                type="button"
                className="tap-soft"
                key={value}
                aria-pressed={bgMode === value}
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

          {bgMode === 'custom' && (
            <div className="wallpaper-actions-row" style={{ marginTop: 10 }}>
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
                  清除
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {bgMode === 'dynamic' && (
        <div className="sys-group">
          <button
            className="sys-row tap-soft"
            type="button"
            role="switch"
            aria-checked={powerSave}
            onClick={() => setPreference('fluidPowerSave', !powerSave)}
          >
            <span className="sys-row-title">流体省电模式</span>
            <span className="sys-row-right">
              <span className="sys-value">30 fps</span>
              <span className={`toggle-switch ${powerSave ? 'on' : ''}`}>
                <span className="toggle-thumb" />
              </span>
            </span>
          </button>
        </div>
      )}

      {panelMode === 'all' && (
        <div className="sys-group">
          <button
            className="sys-row tap-soft"
            type="button"
            role="switch"
            aria-checked={doubleTap}
            onClick={() => useAppearance.setState({ doubleTap: !doubleTap })}
          >
            <span className="sys-row-title">双击舞台快捷收藏</span>
            <span className={`toggle-switch ${doubleTap ? 'on' : ''}`}>
              <span className="toggle-thumb" />
            </span>
          </button>
          <button
            className="sys-row tap-soft"
            type="button"
            role="switch"
            aria-checked={longPress}
            onClick={() => useAppearance.setState({ longPress: !longPress })}
          >
            <span className="sys-row-title">长按舞台管理歌单</span>
            <span className={`toggle-switch ${longPress ? 'on' : ''}`}>
              <span className="toggle-thumb" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
