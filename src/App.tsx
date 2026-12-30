import { useCallback, useEffect, useMemo, useRef } from 'react';
import { FluidBackgroundEngine } from './engine/fluidBackground';
import { DraggableBottomDock, type DockExternalSheetHooks } from './components/DraggableBottomDock';
import { DraggableSheet, type DraggableSheetHandle } from './components/DraggableSheet';
import { PlayerPage } from './components/PlayerPage';
import { PlaylistPage } from './components/PlaylistPage';
import { SearchPage } from './components/SearchPage';
import { SheetContentRenderer, useSheetHeaderMeta } from './components/AppSheets';
import { musicService, usePlayerStore } from './stores/usePlayerStore';
import { useAppearance } from './stores/appearance';
import './styles/appearance.css';

function DynamicBackground() {
  const activeTab = usePlayerStore((s) => s.activeTab);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const fluidPowerSave = usePlayerStore((s) => s.fluidPowerSave);
  const fluidPalette = usePlayerStore((s) => s.fluidPalette);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fluidRef = useRef<FluidBackgroundEngine | null>(null);

  // Mount softened CPlayer Aura-Music WebGL Fluid Background
  useEffect(() => {
    if (!canvasRef.current) return;
    const engine = new FluidBackgroundEngine(canvasRef.current);
    fluidRef.current = engine;
    return () => {
      engine.dispose();
      fluidRef.current = null;
    };
  }, []);

  useEffect(() => {
    fluidRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    fluidRef.current?.setPowerSave(fluidPowerSave);
  }, [fluidPowerSave]);

  useEffect(() => {
    fluidRef.current?.setObscured(activeTab !== 0);
  }, [activeTab]);

  useEffect(() => {
    fluidRef.current?.setPalette(fluidPalette);
  }, [fluidPalette]);

  return <canvas ref={canvasRef} className="fluid-canvas" aria-hidden="true" />;
}

function StillBackground({ blur }: { blur: boolean }) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const cover =
    currentTrack?.cover ||
    (currentTrack ? musicService.cachedCover(currentTrack.id) : null) ||
    '';
  const [a, b, c, d] = usePlayerStore((s) => s.fluidPalette);
  const background = `radial-gradient(ellipse at top left, rgb(${a}), transparent 78%),
    radial-gradient(ellipse at bottom right, rgb(${d}), transparent 78%),
    linear-gradient(145deg, rgb(${b}), rgb(${c}))`;
  return (
    <div className="fluid-canvas" style={{ background }} aria-hidden="true">
      {blur && cover && (
        <img
          className="appearance-cover"
          key={cover}
          src={cover}
          alt=""
          onError={(e) => {
            e.currentTarget.hidden = true;
          }}
        />
      )}
    </div>
  );
}

function CustomWallpaperBackground() {
  const customWallpaper = useAppearance((s) => s.customWallpaper);
  const loadWallpaper = useAppearance((s) => s.loadWallpaper);

  useEffect(() => {
    void loadWallpaper();
  }, [loadWallpaper]);

  if (!customWallpaper) return <StillBackground blur={false} />;
  return (
    <div className="fluid-canvas" aria-hidden="true">
      <img className="appearance-wallpaper" src={customWallpaper} alt="" />
    </div>
  );
}

export function App() {
  const init = usePlayerStore((s) => s.init);
  const activeSheet = usePlayerStore((s) => s.activeSheet);
  const settingsSubPage = usePlayerStore((s) => s.settingsSubPage);
  const setSettingsSubPage = usePlayerStore((s) => s.setSettingsSubPage);
  const openSheet = usePlayerStore((s) => s.openSheet);
  const closeSheet = usePlayerStore((s) => s.closeSheet);
  const toastMessage = usePlayerStore((s) => s.toastMessage);
  const toastAction = usePlayerStore((s) => s.toastAction);
  const triggerToastAction = usePlayerStore((s) => s.triggerToastAction);
  const mode = useAppearance((s) => s.mode);
  const pagerViewportRef = useRef<HTMLDivElement | null>(null);
  const pagerTrackRef = useRef<HTMLDivElement | null>(null);
  const listScrimRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<DraggableSheetHandle | null>(null);

  useEffect(() => {
    void init();
  }, [init]);

  // Android system Back gesture bridge (dispatched by MainActivity.kt)
  useEffect(() => {
    const onAndroidBack = (e: Event) => {
      const st = usePlayerStore.getState();
      if (st.activeSheet === 'settings' && st.settingsSubPage) {
        st.setSettingsSubPage(null);
        e.preventDefault();
        return;
      }
      if (st.activeSheet) {
        st.closeSheet();
        e.preventDefault();
        return;
      }
      if (st.activeTab !== 0) {
        st.setActiveTab(0);
        e.preventDefault();
        return;
      }
      if (st.showLyrics) {
        st.setShowLyrics(false);
        e.preventDefault();
      }
    };
    window.addEventListener('cplayer:android-back', onAndroidBack);
    return () => window.removeEventListener('cplayer:android-back', onAndroidBack);
  }, []);

  // Guard against Chromium/WebView focus-induced horizontal scrollLeft drift on clipped containers
  useEffect(() => {
    const resetHorizontalScroll = () => {
      if (pagerViewportRef.current && pagerViewportRef.current.scrollLeft !== 0) {
        pagerViewportRef.current.scrollLeft = 0;
      }
      if (document.documentElement.scrollLeft !== 0) {
        document.documentElement.scrollLeft = 0;
      }
      if (document.body.scrollLeft !== 0) {
        document.body.scrollLeft = 0;
      }
    };
    window.addEventListener('focusin', resetHorizontalScroll, true);
    window.addEventListener('resize', resetHorizontalScroll);
    return () => {
      window.removeEventListener('focusin', resetHorizontalScroll, true);
      window.removeEventListener('resize', resetHorizontalScroll);
    };
  }, []);

  // 120fps direct DOM coupling between draggable bottom capsule & 3-page track
  const onVisualProgress = useCallback((continuousTabPos: number) => {
    if (pagerViewportRef.current && pagerViewportRef.current.scrollLeft !== 0) {
      pagerViewportRef.current.scrollLeft = 0;
    }
    if (pagerTrackRef.current) {
      pagerTrackRef.current.style.transform = `translate3d(${(-continuousTabPos * (100 / 3)).toFixed(4)}%, 0, 0)`;
    }
    if (listScrimRef.current) {
      listScrimRef.current.style.opacity = String(Math.min(1, Math.max(0, continuousTabPos)));
    }
  }, []);

  const sheetHooks = useMemo<DockExternalSheetHooks>(
    () => ({
      beginExternalDrag: (sheetType, clientY) => {
        openSheet(sheetType);
        sheetRef.current?.beginExternalDrag(clientY);
      },
      moveExternalDrag: (clientY) => {
        sheetRef.current?.moveExternalDrag(clientY);
      },
      endExternalDrag: () => {
        sheetRef.current?.endExternalDrag();
      },
    }),
    [openSheet],
  );

  const sheetMeta = useSheetHeaderMeta();

  return (
    <main className="app-shell" data-background={mode}>
      {mode === 'dynamic' ? (
        <DynamicBackground />
      ) : mode === 'custom' ? (
        <CustomWallpaperBackground />
      ) : mode !== 'oled' ? (
        <StillBackground blur={mode === 'blur'} />
      ) : null}
      <div className="bg-scrim" />
      <div ref={listScrimRef} className="bg-scrim-list" />

      <div
        className={`toast ${toastMessage ? 'show' : ''} ${toastAction ? 'has-action' : ''}`}
        role="status"
      >
        <span className="toast-text">{toastMessage || ''}</span>
        {toastAction && (
          <button
            type="button"
            className="toast-action-btn tap"
            onClick={() => triggerToastAction()}
          >
            {toastAction.label}
          </button>
        )}
      </div>

      <div className="app-content">
        <div ref={pagerViewportRef} className="pager-viewport">
          <div ref={pagerTrackRef} className="pager-track">
            <PlayerPage />
            <PlaylistPage />
            <SearchPage />
          </div>
        </div>

        <DraggableBottomDock onVisualProgress={onVisualProgress} sheetHooks={sheetHooks} />

        <DraggableSheet
          ref={sheetRef}
          open={activeSheet !== null}
          title={sheetMeta.title}
          subtitle={sheetMeta.subtitle}
          initialDetent={activeSheet === 'quality' || activeSheet === 'settings' ? 'full' : 'half'}
          onBack={
            activeSheet === 'settings' && settingsSubPage
              ? () => setSettingsSubPage(null)
              : undefined
          }
          onClose={closeSheet}
        >
          <SheetContentRenderer onRequestExpand={() => sheetRef.current?.expandToFull()} />
        </DraggableSheet>
      </div>
    </main>
  );
}
