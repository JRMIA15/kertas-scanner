import React, { useEffect } from 'react';
import { CloseIcon } from './components/Icons';
import { CameraScreen } from './screens/CameraScreen';
import { CropScreen } from './screens/CropScreen';
import { EditorScreen } from './screens/EditorScreen';
import { HomeScreen } from './screens/HomeScreen';
import { useAppStore } from './store/useAppStore';
import { opencvClient } from './worker/client';

export const App: React.FC = () => {
  const screen = useAppStore((s) => s.screen);
  const batchProgress = useAppStore((s) => s.batchProgress);
  const globalError = useAppStore((s) => s.globalError);
  const setGlobalError = useAppStore((s) => s.setGlobalError);
  const setOpencvStatus = useAppStore((s) => s.setOpencvStatus);

  useEffect(() => {
    setOpencvStatus('loading');
    opencvClient
      .init()
      .then(() => setOpencvStatus('ready'))
      .catch((err) => {
        setOpencvStatus(
          'error',
          err instanceof Error ? err.message : 'Gagal memuat OpenCV.js',
        );
      });
  }, [setOpencvStatus]);

  return (
    <>
      {screen.name === 'home' ? <HomeScreen /> : null}
      {screen.name === 'camera' ? (
        <CameraScreen appendToDocId={screen.appendToDocId} />
      ) : null}
      {screen.name === 'crop' ? (
        <CropScreen
          mode={screen.mode}
          documentId={screen.documentId}
          pageId={screen.pageId}
          rawBlob={screen.rawBlob}
          rawWidth={screen.rawWidth}
          rawHeight={screen.rawHeight}
          initialQuad={screen.initialQuad}
          initialRotation={screen.initialRotation ?? 0}
        />
      ) : null}
      {screen.name === 'editor' ? (
        <EditorScreen
          documentId={screen.documentId}
          initialPageId={screen.initialPageId}
        />
      ) : null}

      {globalError && screen.name !== 'home' ? (
        <div
          role="alert"
          className="fixed left-4 right-4 top-16 z-50 mx-auto flex max-w-md items-start justify-between gap-3 rounded-xl border border-[var(--danger)] bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)] shadow-[var(--shadow-elev)]"
        >
          <p className="font-medium">{globalError}</p>
          <button
            type="button"
            aria-label="Tutup pesan kesalahan"
            onClick={() => setGlobalError(null)}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg hover:bg-black/10"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {batchProgress ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sedang memproses foto"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-xs rounded-2xl border border-[var(--divider)] bg-[var(--surface)] p-5 text-[var(--ink)] shadow-[var(--shadow-elev)]">
            <p className="text-sm font-bold">{batchProgress.label}</p>
            <p className="font-mono-meta mt-1 text-xs text-[var(--muted)]">
              {batchProgress.current} / {batchProgress.total}
            </p>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--divider)]">
              <div
                className="h-full bg-[var(--accent)]"
                style={{
                  width: `${Math.round(
                    (batchProgress.current / Math.max(1, batchProgress.total)) * 100,
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
};

export default App;
