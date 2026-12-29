import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { colors, font, spacing, radius, globalStyles } from '../styles/theme';
import { getProject as getProjectById } from '../config/projects';
import { createPhoto } from '../domain/Photo';
import { driveLink } from '../domain/DriveLink';
import { useCopyText } from '../hooks/useCopyText';
import { normalizeOrientation } from '../infrastructure/ImageOrientation';
import { useScrollLock } from '../hooks/useScrollLock';
import { getProjectFolderId, listFiles, listRecentFiles, deleteFile } from '../infrastructure/GoogleDrive';
import { getOrCreateSheet, removePhotoRow, syncSheetFromDrive } from '../infrastructure/GoogleSheets';
import { cachedImageUrl, signedImageUrl, forgetImage } from '../infrastructure/DriveImages';
import { loadGallery, saveGallery, removeFromGallery } from '../infrastructure/GalleryCache';
import { GOOGLE_CLIENT_ID } from '../config/google';
import { getAccessToken, getSavedUser } from '../infrastructure/GoogleAuth';
import ProjectSelector from '../components/ProjectSelector';
import UploadStatusBar from '../components/UploadStatusBar';
import UploadQueueSheet from '../components/UploadQueueSheet';
import LinkActions, { copyLabel, feedbackStyle } from '../components/LinkActions';
import PhotoGrid from '../components/PhotoGrid';
import ThumbStrip from '../components/ThumbStrip';
import DriveImage from '../components/DriveImage';
import Footer from '../components/Footer';
import cameraImg from '../assets/camera.svg';
import logoImg from '../assets/icon.svg';
import shareImg from '../assets/share.svg';
import linkImg from '../assets/link.svg';
import infoImg from '../assets/info.svg';
import deleteImg from '../assets/delete.svg';
import logoutImg from '../assets/logout.svg';
import galleryIcon from '../assets/images.svg';

// brightness(0) invert(1) recolors the (otherwise grey) SVG to #ffffff here only,
// without editing the source asset.
const WHITE_FILTER = 'brightness(0) invert(1)';

// Wait after the last finished upload so a batch causes a single refresh.
const AUTO_REFRESH_DELAY_MS = 1500;

const PAGE = 45;          // photos added to the grid at a time
const RECENT_COUNT = 60;  // quick first request while the full list loads

const CamIconSmall = () => (
  <img src={logoImg} alt="STI-Cam" style={{ width: 36, height: 36, objectFit: 'contain'}} />
);

// One link per line
function joinLinks(photos) {
  return photos.map((p) => driveLink(p.id, p.webViewLink)).join('\n');
}

// Puts the newest photos from Drive on top of a saved list. Within the period they
// cover, Drive decides: photos deleted there disappear.
function mergeRecent({ files, complete }, saved) {
  if (complete || !files.length) return files;
  const ids = new Set(files.map((f) => f.id));
  const oldest = files[files.length - 1].createdTime;
  return [...files, ...saved.filter((p) => p.createdTime <= oldest && !ids.has(p.id))];
}

export default function HomeScreen({
  user, selectedProject, onSelectProject,
  queue, sessionCount, onOpenCamera, onSignOut,
  addToQueue, enqueueUpload,
  offlineCount = 0, onRetrySync, isOffline = false, sessionExpired = false,
}) {
  const project = selectedProject ? getProjectById(selectedProject) : null;
  const fileInputRef = useRef(null);

  // Import photo(s) from device gallery, preserving original file metadata
  const handleGalleryFile = useCallback(async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    e.target.value = '';

    // Sequential on purpose: decoding several full-res photos at once can run
    // out of canvas memory on iOS.
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const blob = await normalizeOrientation(file.slice(0, file.size, file.type || 'image/jpeg'));
      const photo = createPhoto({
        blob,
        projectId: selectedProject,
        projectName: project?.name,
        sessionNumber: sessionCount + i + 1,
        sourceDate: file.lastModified,   // preserve original file date
      });

      addToQueue({
        id: photo.id,
        projectId: photo.projectId,
        name: photo.fileName,
        size: photo.sizeLabel,
        thumb: photo.thumbUrl,
        status: 'pending',
        progress: 0,
      });
      enqueueUpload(photo);
    }
  }, [selectedProject, project, sessionCount, addToQueue, enqueueUpload]);
  const activeCount = queue.filter((q) => q.status === 'uploading' || q.status === 'pending').length;
  const doneCount = queue.filter((q) => q.status === 'done').length;

  const [photos, setPhotos] = useState([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const loadMoreRef = useRef(null);
  const [galleryError, setGalleryError] = useState(false);
  // The open photo is tracked by ID so a list refresh can't swap it for another one
  const [viewerId, setViewerId] = useState(null);
  const viewerIndex = useMemo(() => {
    const i = viewerId === null ? -1 : photos.findIndex((p) => p.id === viewerId);
    return i === -1 ? null : i;
  }, [photos, viewerId]);
  const [loadedViewId, setLoadedViewId] = useState(null);
  const viewerLoading = loadedViewId !== viewerId;
  useScrollLock(viewerIndex !== null);
  const [showQueue, setShowQueue] = useState(false);
  const { status: copyStatus, copy: copyLinks, reset: resetCopy } = useCopyText();
  const [sharing, setSharing] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeletePhoto, setConfirmDeletePhoto] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const touchDeltaX = useRef(0);
  const touchDeltaY = useRef(0);

  // The copied/error feedback belongs to one photo
  useEffect(() => { resetCopy(); }, [viewerId, resetCopy]);

  // Closing unmounts the image, so reopening the same photo loads it again
  useEffect(() => {
    if (viewerIndex === null) setLoadedViewId(null);
  }, [viewerIndex]);

  // Warm the cache for the neighbouring photos (±2) so swiping is instant.
  useEffect(() => {
    if (viewerIndex === null) return;
    [viewerIndex + 1, viewerIndex - 1, viewerIndex + 2, viewerIndex - 2]
      .filter((i) => photos[i]?.thumbnailLink)
      .forEach((i) => {
        new Image().src = cachedImageUrl(photos[i], 'view') || signedImageUrl(photos[i], 'view');
      });
  }, [viewerIndex, photos]);

  const handleTouchStart = useCallback((e) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    touchDeltaX.current = 0;
    touchDeltaY.current = 0;
  }, []);

  const handleTouchMove = useCallback((e) => {
    touchDeltaX.current = e.touches[0].clientX - touchStartX.current;
    touchDeltaY.current = e.touches[0].clientY - touchStartY.current;
  }, []);

  const handleTouchEnd = useCallback(() => {
    const dx = touchDeltaX.current;
    const dy = touchDeltaY.current;
    const H_THRESHOLD = 60;
    const V_THRESHOLD = 80;
    // Determine primary axis
    if (Math.abs(dy) > Math.abs(dx)) {
      // Vertical gesture
      if (dy > V_THRESHOLD) {
        // Pull down → close viewer
        setViewerId(null);
        setConfirmDeletePhoto(false);
      } else if (dy < -V_THRESHOLD) {
        // Pull up → open info panel
        setShowInfo(true);
      }
    } else {
      // Horizontal swipe → navigate
      if (dx > H_THRESHOLD && viewerIndex > 0) {
        setViewerId(photos[viewerIndex - 1].id);
      } else if (dx < -H_THRESHOLD && viewerIndex < photos.length - 1) {
        setViewerId(photos[viewerIndex + 1].id);
      }
    }
    touchDeltaX.current = 0;
    touchDeltaY.current = 0;
  }, [viewerIndex, photos]);

  // Pull-down on info panel to close it
  const infoTouchStartY = useRef(0);
  const handleInfoTouchStart = useCallback((e) => {
    infoTouchStartY.current = e.touches[0].clientY;
  }, []);
  const handleInfoTouchEnd = useCallback((e) => {
    const dy = e.changedTouches[0].clientY - infoTouchStartY.current;
    if (dy > 80) setShowInfo(false);
  }, []);

  // Multi-select
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
  }, []);

  // Count uploads of the selected project that finish while this screen is
  // mounted. Items already done on mount are covered by the initial listing.
  const [pendingRefresh, setPendingRefresh] = useState(0);
  const seenDone = useRef(null);
  if (seenDone.current === null) {
    seenDone.current = new Set(queue.filter((q) => q.status === 'done').map((q) => q.id));
  }
  useEffect(() => {
    let finished = false;
    for (const q of queue) {
      if (q.status !== 'done' || seenDone.current.has(q.id)) continue;
      seenDone.current.add(q.id);
      if (q.driveFileId && q.projectId === selectedProject) finished = true;
    }
    if (finished) setPendingRefresh((n) => n + 1);
  }, [queue, selectedProject]);

  // Load the gallery in stages, each one replacing the previous: the copy saved on
  // this device (instant), the newest photos, and the full list (thousands of
  // photos take several seconds).
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const shownProject = useRef(null);
  useEffect(() => {
    setPendingRefresh(0); // this listing already includes finished uploads
    const isRefresh = shownProject.current === selectedProject && photosRef.current.length > 0;
    shownProject.current = selectedProject;
    if (!isRefresh) {
      setPhotos([]);
      setViewerId(null);
      setVisibleCount(PAGE);
    }
    setGalleryError(false);
    if (!selectedProject || !project || !GOOGLE_CLIENT_ID) return;

    let cancelled = false;
    let stage = 0;
    const show = (nextStage, files) => {
      if (cancelled || nextStage < stage) return;
      stage = nextStage;
      setPhotos(files);
    };
    const { name } = project;
    setLoadingPhotos(true);

    const saved = isRefresh
      ? Promise.resolve(photosRef.current)
      : loadGallery(name).then((list) => {
          if (list) show(1, list);
          return list || [];
        });

    getProjectFolderId(name)
      .then(async (folderId) => {
        listRecentFiles(folderId, RECENT_COUNT)
          .then(async (recent) => show(2, mergeRecent(recent, await saved)))
          .catch(() => {}); // the full list below reports errors
        const files = await listFiles(folderId);
        show(3, files);
        if (getSavedUser()) saveGallery(name, files); // unless signed out meanwhile
        if (!cancelled) setLoadingPhotos(false);
        // Backfill sheet in background — does not block gallery render
        getOrCreateSheet(name, folderId)
          .then((spreadsheetId) => syncSheetFromDrive(spreadsheetId, files))
          .catch((e) => console.warn('[sheet] sync from Drive failed (non-critical):', e));
      })
      .catch((e) => {
        console.warn('[gallery] listing failed, keeping saved photos:', e);
        if (!cancelled) { setLoadingPhotos(false); setGalleryError(true); }
      });
    return () => { cancelled = true; };
  }, [selectedProject, refreshTick]);

  // Background refresh after uploads finish. Lists files ONLY: it must not run
  // syncSheetFromDrive, because UploadManager appends the sheet row for the same
  // photo after 'done' and both writing it would duplicate the row.
  // Any dependency change cancels it; pendingRefresh stays set, so it runs again
  // once the viewer / selection is closed.
  const refreshBlocked = viewerIndex !== null || selectMode || loadingPhotos || deleting;
  useEffect(() => {
    if (pendingRefresh === 0 || refreshBlocked || !project) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const files = await listFiles(await getProjectFolderId(project.name));
        if (!cancelled) setPhotos(files);
        saveGallery(project.name, files);
      } catch (e) {
        console.warn('[gallery] background refresh failed, keeping current photos:', e);
      }
      if (!cancelled) setPendingRefresh(0);
    }, AUTO_REFRESH_DELAY_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [pendingRefresh, refreshBlocked, selectedProject]);

  // Load more photos when user scrolls to the bottom sentinel
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((c) => c + PAGE);
        }
      },
      { rootMargin: '1500px' } // ~2 screens ahead, so images are ready on arrival
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [photos.length, visibleCount]);

  const handleShare = async (photo) => {
    setSharing(true);
    try {
      const token = await getAccessToken();
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${photo.id}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const blob = await res.blob();
      const file = new File([blob], photo.name || 'foto.jpg', { type: 'image/jpeg' });

      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else if (navigator.share) {
        await navigator.share({ url: driveLink(photo.id, photo.webViewLink) });
      } else {
        await copyLinks(driveLink(photo.id, photo.webViewLink));
      }
    } catch { /* user cancelled or error */ }
    setSharing(false);
  };

  // Remove deleted photos from the screen and from this device
  const dropPhotos = (ids) => {
    const gone = new Set(ids);
    setPhotos((prev) => prev.filter((p) => !gone.has(p.id)));
    if (project) removeFromGallery(project.name, ids);
    ids.forEach((id) => forgetImage(id));
  };

  const handleDeletePhoto = async (photo) => {
    setDeleting(true);
    try {
      await deleteFile(photo.id);
      // Show the next photo, or the previous one if this was the last
      setViewerId((photos[viewerIndex + 1] || photos[viewerIndex - 1])?.id ?? null);
      dropPhotos([photo.id]);
      setConfirmDeletePhoto(false);
      if (project) {
        try {
          const folderId = await getProjectFolderId(project.name);
          const spreadsheetId = await getOrCreateSheet(project.name, folderId);
          await removePhotoRow(spreadsheetId, photo.id);
        } catch (sheetErr) {
          console.warn('Sheet row removal failed (non-critical):', sheetErr);
        }
      }
    } catch (e) {
      console.error('[gallery] delete failed:', e);
    }
    setDeleting(false);
  };

  // --- Multi-select handlers ---

  const handleShareSelected = async () => {
    if (selectedIds.size === 0) return;
    setSharing(true);
    try {
      const token = await getAccessToken();
      const selected = photos.filter((p) => selectedIds.has(p.id));
      const files = await Promise.all(
        selected.map(async (photo) => {
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files/${photo.id}?alt=media`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const blob = await res.blob();
          return new File([blob], photo.name || 'foto.jpg', { type: 'image/jpeg' });
        })
      );
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files });
      } else {
        // Fallback: share links as text
        const links = joinLinks(selected);
        if (navigator.share) {
          await navigator.share({ text: links });
        } else {
          await copyLinks(links);
        }
      }
    } catch { /* user cancelled or error */ }
    setSharing(false);
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    setDeleting(true);
    try {
      const ids = [...selectedIds];
      await Promise.all(ids.map((id) => deleteFile(id)));
      dropPhotos(ids);
      if (project) {
        try {
          const folderId = await getProjectFolderId(project.name);
          const spreadsheetId = await getOrCreateSheet(project.name, folderId);
          await Promise.all(ids.map((id) => removePhotoRow(spreadsheetId, id)));
        } catch (sheetErr) {
          console.warn('Sheet row removal failed (non-critical):', sheetErr);
        }
      }
      exitSelectMode();
      setConfirmDeleteSelected(false);
    } catch (e) {
      console.error('[gallery] bulk delete failed:', e);
    }
    setDeleting(false);
  };

  const visiblePhotos = useMemo(() => photos.slice(0, visibleCount), [photos, visibleCount]);

  return (
    <div style={styles.container}>
      <style>{globalStyles}</style>

      {/* Header */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <CamIconSmall />
          <span style={styles.headerTitle}>STI-Cam</span>
        </div>
        <div style={styles.headerRight}>
          {activeCount > 0 && (
            <span style={styles.countBadge}>⬆ {activeCount}</span>
          )}
          <div style={styles.driveBadge}>
            <span style={{ ...styles.driveDot, background: (!user || !GOOGLE_CLIENT_ID || isOffline) ? colors.error : sessionExpired ? colors.warning : colors.success }} />
            Drive
          </div>
          <button onClick={() => setShowLogoutConfirm(true)} style={styles.logoutBtn} title="Cerrar sesión">
            <img src={logoutImg} alt="Logout" style={{ width: 20, height: 20, objectFit: 'contain', opacity: 0.8 }} />
          </button>
        </div>
      </div>

      {/* Project Selector */}
      <div style={styles.section}>
        <label style={styles.label}>PROYECTO ACTIVO</label>
        <ProjectSelector
          selected={selectedProject}
          onSelect={onSelectProject}
        />
      </div>

      {/* Camera Button */}
      <div style={styles.cameraSection}>
        {/* Gallery import — the main action */}
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={!selectedProject}
          style={{ ...styles.cameraBtn, ...(selectedProject ? {} : styles.cameraBtnOff) }}
          aria-label="Importar fotos"
        >
          <img src={galleryIcon} alt="" style={styles.galleryIconImg} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={handleGalleryFile}
        />
        <p style={styles.cameraLabel}>
          {selectedProject ? 'Importar fotos' : 'Selecciona un proyecto primero'}
        </p>
        {project && (
          <p style={styles.cameraDest}>STI-Fotos / {project.name}</p>
        )}
        {selectedProject && (
          <button onClick={onOpenCamera} style={styles.cameraSecondary}>
            <img src={cameraImg} alt="" style={styles.cameraSecondaryIcon} />
            Tomar foto con GPS
          </button>
        )}
      </div>

      {/* Upload Status */}
      {queue.length > 0 && (
        <UploadStatusBar
          queue={queue}
          activeCount={activeCount}
          doneCount={doneCount}
          offlineCount={offlineCount}
          onRetry={onRetrySync}
          onOpen={() => setShowQueue(true)}
        />
      )}
      {showQueue && <UploadQueueSheet queue={queue} onClose={() => setShowQueue(false)} />}

      {/* Inline Gallery */}
      {selectedProject && (
        <div style={styles.gallerySection}>
          <div style={styles.gallerySectionHeader}>
            {selectMode ? (
              <>
                <span style={styles.label}>
                  {selectedIds.size > 0 ? `${selectedIds.size} seleccionada${selectedIds.size !== 1 ? 's' : ''}` : 'Seleccionar fotos'}
                </span>
                <button onClick={exitSelectMode} style={styles.selectToggleBtn}>Cancelar</button>
              </>
            ) : (
              <>
                <label style={styles.label}>FOTOS DEL PROYECTO</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {photos.length > 0 && (
                    <span style={styles.photoCount}>{photos.length} fotos</span>
                  )}
                  {photos.length > 0 && (
                    <button onClick={() => setSelectMode(true)} style={styles.selectToggleBtn}>
                      Seleccionar
                    </button>
                  )}
                  <button
                    onClick={() => setRefreshTick((t) => t + 1)}
                    disabled={loadingPhotos}
                    style={styles.refreshBtn}
                    title="Actualizar galería"
                  >
                    {loadingPhotos ? '...' : '↻'}
                  </button>
                </div>
              </>
            )}
          </div>

          {loadingPhotos && photos.length === 0 && (
            <div style={styles.galleryLoading}>
              <div style={styles.spinner} />
            </div>
          )}

          {!loadingPhotos && photos.length === 0 && (
            <p style={styles.galleryEmpty}>
              {galleryError ? 'No se pudo cargar la galería. Toca ↻ para reintentar.' : 'Sin fotos aún. Importa la primera.'}
            </p>
          )}

          <PhotoGrid
            photos={visiblePhotos}
            selectMode={selectMode}
            selectedIds={selectedIds}
            onPress={selectMode ? toggleSelect : setViewerId}
          />
          {visibleCount < photos.length && (
            <div ref={loadMoreRef} style={{ height: 1 }} />
          )}
        </div>
      )}

      {/* Multi-select action bar */}
      {selectMode && selectedIds.size > 0 && (
        <div style={styles.selectionBar}>
          <button
            onClick={handleShareSelected}
            disabled={sharing}
            style={styles.selectionAction}
          >
            {sharing ? '...' : `Compartir ${selectedIds.size}`}
          </button>
          <button
            onClick={() => copyLinks(joinLinks(photos.filter((p) => selectedIds.has(p.id))))}
            aria-live="polite"
            style={{ ...styles.selectionAction, ...feedbackStyle(copyStatus) }}
          >
            {copyLabel(copyStatus, 'Copiar enlaces')}
          </button>
          <button
            onClick={() => setConfirmDeleteSelected(true)}
            style={{ ...styles.selectionAction, ...styles.selectionActionDelete }}
          >
            {`Eliminar ${selectedIds.size}`}
          </button>
        </div>
      )}

      {/* Bulk delete confirmation */}
      {confirmDeleteSelected && (
        <div style={styles.logoutOverlay}>
          <div style={styles.logoutDialog}>
            <p style={styles.logoutText}>Eliminar {selectedIds.size} foto{selectedIds.size !== 1 ? 's' : ''}?</p>
            <p style={styles.logoutSubtext}>Se eliminarán de Google Drive</p>
            <div style={styles.logoutActions}>
              <button onClick={() => setConfirmDeleteSelected(false)} style={styles.logoutCancel}>Cancelar</button>
              <button
                onClick={handleDeleteSelected}
                disabled={deleting}
                style={styles.logoutConfirm}
              >
                {deleting ? '...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Viewer Overlay */}
      {viewerIndex !== null && photos[viewerIndex] && (
        <div style={styles.viewer}>
          {/* Header estilo iPhone */}
          <div style={styles.viewerHeader}>
            <button onClick={() => { setViewerId(null); setConfirmDeletePhoto(false); }} style={styles.viewerBack}>
              ‹
            </button>
            <div style={styles.viewerHeaderCenter}>
              <span style={styles.viewerTitle}>
                {new Date(photos[viewerIndex].createdTime).toLocaleDateString('es-CO', {
                  weekday: 'long', day: 'numeric', month: 'long',
                })}
              </span>
              <span style={styles.viewerSubtitle}>
                {new Date(photos[viewerIndex].createdTime).toLocaleTimeString('es-CO', {
                  hour: '2-digit', minute: '2-digit',
                })}
              </span>
            </div>
            <div style={{ width: 36 }} />
          </div>

          {/* Foto principal con swipe */}
          <div
            style={styles.viewerBody}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            {/* Thumbnail placeholder — shows instantly from browser cache */}
            {viewerLoading && (
              <DriveImage key={`t${viewerId}`} photo={photos[viewerIndex]} style={styles.viewerPlaceholder} />
            )}
            <DriveImage
              key={viewerId}
              photo={photos[viewerIndex]}
              kind="view"
              style={{ ...styles.viewerImg, opacity: viewerLoading ? 0 : 1, transition: 'opacity 0.2s ease' }}
              alt={photos[viewerIndex].name}
              onLoad={() => setLoadedViewId(viewerId)}
            />
            {viewerLoading && (
              <div style={styles.viewerSpinner}>
                <div style={styles.spinner} />
              </div>
            )}
          </div>

          <ThumbStrip photos={photos} index={viewerIndex} onSelect={setViewerId} />

          {/* Footer con acciones */}
          <div style={styles.viewerFooter}>
            <button onClick={() => handleShare(photos[viewerIndex])} style={styles.actionBtn} title="Compartir">
              <img src={shareImg} alt="Compartir" style={{ ...styles.actionIcon, opacity: sharing ? 0.4 : 0.8 }} />
            </button>
            <button
              onClick={() => copyLinks(driveLink(photos[viewerIndex].id, photos[viewerIndex].webViewLink))}
              style={{ ...styles.actionBtn, ...styles.copyFeedback, ...feedbackStyle(copyStatus) }}
              title="Copiar enlace"
              aria-label={copyLabel(copyStatus, 'Copiar enlace')}
              aria-live="polite"
            >
              {copyStatus === 'idle'
                ? <img src={linkImg} alt="" style={styles.actionIcon} />
                : copyLabel(copyStatus)}
            </button>
            <button onClick={() => setShowInfo(true)} style={styles.actionBtn} title="Informacion">
              <img src={infoImg} alt="Info" style={styles.actionIcon} />
            </button>
            <button onClick={() => setConfirmDeletePhoto(true)} style={styles.actionBtn} title="Eliminar">
              <img src={deleteImg} alt="Eliminar" style={styles.actionIcon} />
            </button>
          </div>

          {/* Info panel */}
          {showInfo && photos[viewerIndex] && (() => {
            const p = photos[viewerIndex];
            const m = p.imageMediaMetadata || {};
            const pr = p.properties || {};
            const loc = m.location ||
              (pr.lat && pr.lng
                ? { latitude: parseFloat(pr.lat), longitude: parseFloat(pr.lng) }
                : null);
            const sizeKB = p.size ? (p.size / 1024).toFixed(0) : null;
            const sizeMB = p.size && p.size > 1024 * 1024 ? (p.size / 1024 / 1024).toFixed(1) + ' MB' : sizeKB ? sizeKB + ' KB' : null;
            // Prefer EXIF values, fall back to captured properties
            const device   = m.cameraMake ? `${m.cameraMake} ${m.cameraModel || ''}`.trim() : pr.device;
            const lens     = m.lens || pr.lens;
            const width    = m.width  || (pr.width  ? parseInt(pr.width)  : null);
            const height   = m.height || (pr.height ? parseInt(pr.height) : null);
            const iso      = m.isoSpeed;
            const focal    = m.focalLength;
            const aperture = m.aperture;
            const shutter  = m.exposureTime;
            const rows = [
              device                   && { label: 'Cámara',     value: device },
              lens                     && { label: 'Lente',      value: lens },
              (width && height)        && { label: 'Resolución', value: `${width} × ${height}` },
              sizeMB                   && { label: 'Tamaño',     value: sizeMB },
              iso                      && { label: 'ISO',        value: iso },
              focal                    && { label: 'Focal',      value: `${focal} mm` },
              aperture                 && { label: 'Apertura',   value: `ƒ${aperture}` },
              shutter                  && { label: 'Obturador',  value: `1/${Math.round(1 / shutter)} s` },
            ].filter(Boolean);

            return (
              <div style={styles.infoOverlay} onClick={() => setShowInfo(false)}>
                <div style={styles.infoSheet} onClick={(e) => e.stopPropagation()} onTouchStart={handleInfoTouchStart} onTouchEnd={handleInfoTouchEnd}>
                  <div style={styles.infoHandle} />

                  {/* Date & filename */}
                  <p style={styles.infoDate}>
                    {new Date(p.createdTime).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                    {' · '}
                    {new Date(p.createdTime).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  <p style={styles.infoFilename}>{p.name}</p>
                  <LinkActions key={p.id} link={driveLink(p.id, p.webViewLink)} />

                  {/* EXIF table */}
                  {rows.length > 0 && (
                    <div style={styles.infoCard}>
                      {rows.map(({ label, value }, i) => (
                        <div key={label} style={{ ...styles.infoRow, ...(i < rows.length - 1 ? styles.infoRowBorder : {}) }}>
                          <span style={styles.infoLabel}>{label}</span>
                          <span style={styles.infoValue}>{value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Map */}
                  {loc && (
                    <div style={styles.infoCard}>
                      <iframe
                        title="location"
                        width="100%"
                        height="180"
                        style={{ display: 'block', borderRadius: radius.lg, border: 'none' }}
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${loc.longitude - 0.003},${loc.latitude - 0.003},${loc.longitude + 0.003},${loc.latitude + 0.003}&layer=mapnik&marker=${loc.latitude},${loc.longitude}`}
                      />
                      <div style={styles.infoMapCoords}>
                        <span>📍</span>
                        <span>{loc.latitude.toFixed(6)}, {loc.longitude.toFixed(6)}</span>
                        <a
                          href={`https://maps.google.com/?q=${loc.latitude},${loc.longitude}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={styles.infoMapLink}
                        >
                          Abrir en Maps
                        </a>
                      </div>
                    </div>
                  )}

                  <button onClick={() => setShowInfo(false)} style={styles.infoCloseBtn}>Cerrar</button>
                </div>
              </div>
            );
          })()}

          {/* Delete confirmation */}
          {confirmDeletePhoto && (
            <div style={styles.deleteOverlay}>
              <div style={styles.logoutDialog}>
                <p style={styles.logoutText}>Eliminar foto?</p>
                <p style={styles.logoutSubtext}>Se eliminara de Google Drive</p>
                <div style={styles.logoutActions}>
                  <button onClick={() => setConfirmDeletePhoto(false)} style={styles.logoutCancel}>Cancelar</button>
                  <button
                    onClick={() => handleDeletePhoto(photos[viewerIndex])}
                    disabled={deleting}
                    style={styles.logoutConfirm}
                  >
                    {deleting ? '...' : 'Eliminar'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {/* Logout confirmation */}
      {showLogoutConfirm && (
        <div style={styles.logoutOverlay}>
          <div style={styles.logoutDialog}>
            <p style={styles.logoutText}>Cerrar sesion?</p>
            <p style={styles.logoutSubtext}>{user?.email}</p>
            <div style={styles.logoutActions}>
              <button onClick={() => setShowLogoutConfirm(false)} style={styles.logoutCancel}>Cancelar</button>
              <button onClick={() => { setShowLogoutConfirm(false); onSignOut(); }} style={styles.logoutConfirm}>Salir</button>
            </div>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}

const styles = {
  container: {
    fontFamily: font.family, background: colors.bg,
    minHeight: '100dvh', color: colors.text,
    maxWidth: 480, margin: '0 auto',
    display: 'flex', flexDirection: 'column',
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: `${spacing.lg - 2}px ${spacing.xl}px`,
    paddingTop: `max(${spacing.lg - 2}px, env(safe-area-inset-top, 0px))`,
    borderBottom: `1px solid ${colors.border}`,
    position: 'sticky', top: 0, background: colors.bg, zIndex: 10,
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: spacing.sm },
  headerTitle: { fontSize: font.xl, fontWeight: 700, color: colors.textWhite },
  headerRight: { display: 'flex', alignItems: 'center', gap: spacing.sm },
  countBadge: {
    fontSize: font.lg, color: colors.black, background: colors.active,
    padding: '3px 10px', borderRadius: radius.xl, fontWeight: 700,
  },
  driveBadge: {
    display: 'flex', alignItems: 'center', gap: 6, fontSize: font.sm,
    color: colors.textMuted, background: colors.successBg,
    padding: '4px 10px', borderRadius: radius.round,
    border: `1px solid ${colors.successBorder}`,
  },
  driveDot: {
    width: 6, height: 6, borderRadius: '50%',
    background: colors.success, display: 'inline-block',
  },
  logoutBtn: {
    width: 32, height: 32, borderRadius: '50%', border: `1px solid ${colors.borderLight}`,
    background: 'transparent', cursor: 'pointer', padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  logoutOverlay: {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    zIndex: 200, fontFamily: font.family,
  },
  logoutDialog: {
    background: colors.bgCard, borderRadius: radius.lg, padding: '24px',
    width: 280, textAlign: 'center',
    border: `1px solid ${colors.borderLight}`,
  },
  logoutText: {
    fontSize: font.lg, fontWeight: 600, color: colors.textWhite, margin: '0 0 4px',
  },
  logoutSubtext: {
    fontSize: font.sm, color: colors.textDim, margin: '0 0 20px',
  },
  logoutActions: {
    display: 'flex', gap: 10,
  },
  logoutCancel: {
    flex: 1, padding: '10px', borderRadius: radius.md,
    border: `1px solid ${colors.borderLight}`, background: 'transparent',
    color: colors.text, fontSize: font.base, cursor: 'pointer', fontFamily: font.family,
  },
  logoutConfirm: {
    flex: 1, padding: '10px', borderRadius: radius.md,
    border: 'none', background: colors.error, color: 'white',
    fontSize: font.base, fontWeight: 600, cursor: 'pointer', fontFamily: font.family,
  },
  section: { padding: `${spacing.lg}px ${spacing.xl}px` },
  label: {
    fontSize: font.xs, fontWeight: 600, color: colors.textDim,
    letterSpacing: '0.08em', marginBottom: 0, display: 'block',
  },
  cameraSection: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    padding: `${spacing.xxl}px ${spacing.xl}px ${spacing.lg}px`, gap: spacing.sm + 2,
  },
  cameraSecondary: {
    display: 'flex', alignItems: 'center', gap: spacing.sm,
    minHeight: 40, padding: '0 16px', borderRadius: radius.round,
    background: 'transparent', border: `1px solid ${colors.borderLight}`,
    color: colors.textMuted, fontSize: font.md, fontFamily: font.family, cursor: 'pointer',
  },
  cameraSecondaryIcon: { width: 18, height: 18, filter: WHITE_FILTER, opacity: 0.7 },
  galleryIconImg: {
    width: 48, height: 48, objectFit: 'contain',
    borderRadius: '24%', overflow: 'hidden', filter: WHITE_FILTER,
  },
  cameraBtn: {
    width: 96, height: 96, borderRadius: '50%',
    border: `3px solid ${colors.accent}`, background: colors.accentLight,
    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    boxShadow: `0 0 30px ${colors.accentGlow}`,
  },
  cameraBtnOff: {
    border: `3px solid ${colors.borderLight}`,
    background: 'rgba(55,65,81,0.2)', boxShadow: 'none', opacity: 0.5,
  },
  cameraLabel: { fontSize: font.base, color: colors.textMuted, textAlign: 'center', margin: 0 },
  cameraDest: {
    fontSize: font.sm, color: colors.textDim, background: colors.bgInput,
    padding: '5px 12px', borderRadius: radius.sm, margin: 0,
  },
  // Gallery section
  gallerySection: {
    padding: `${spacing.lg}px 0`,
    borderTop: `1px solid ${colors.border}`,
  },
  gallerySectionHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: `${spacing.sm}px ${spacing.xl}px`,
    position: 'sticky', top: 64, zIndex: 9,
    background: colors.bg,
    borderBottom: `1px solid ${colors.border}`,
  },
  photoCount: { fontSize: font.sm, color: colors.textDim },
  refreshBtn: {
    background: 'transparent', border: `1px solid ${colors.borderLight}`,
    color: colors.textMuted, borderRadius: '50%',
    width: 28, height: 28, fontSize: 16, cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    lineHeight: 1,
  },
  galleryLoading: {
    display: 'flex', justifyContent: 'center', padding: spacing.xxl,
  },
  spinner: {
    width: 28, height: 28, border: '3px solid rgba(255,255,255,0.15)',
    borderTopColor: colors.active, borderRadius: '50%',
    animation: 'spin 0.8s linear infinite',
  },
  galleryEmpty: {
    padding: `${spacing.lg}px ${spacing.xl}px`,
    color: colors.textDim, fontSize: font.base, textAlign: 'center',
  },
  // Viewer overlay
  viewer: {
    position: 'fixed', inset: 0, background: '#000',
    zIndex: 100, display: 'flex', flexDirection: 'column',
    fontFamily: font.family, overscrollBehavior: 'contain', touchAction: 'none',
  },
  viewerHeader: {
    display: 'flex', alignItems: 'center',
    padding: '10px 8px 8px',
    paddingTop: 'max(10px, env(safe-area-inset-top, 0px))',
    flexShrink: 0, background: colors.bg,
  },
  viewerBack: {
    width: 36, height: 36, borderRadius: '50%',
    background: colors.bg, border: 'none', color: colors.textWhite,
    fontSize: 24, cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0,
  },
  viewerHeaderCenter: {
    flex: 1, display: 'flex', flexDirection: 'column',
    alignItems: 'center', gap: 1,
  },
  viewerTitle: {
    fontSize: font.sm, fontWeight: 600, color: 'white',
    textTransform: 'capitalize',
  },
  viewerSubtitle: {
    fontSize: font.xs, color: colors.textMuted,
  },
  viewerBody: {
    position: 'relative',
    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden', touchAction: 'none',
  },
  viewerSpinner: {
    position: 'absolute', inset: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    pointerEvents: 'none',
  },
  viewerImg: {
    maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
    userSelect: 'none', pointerEvents: 'none',
    transformOrigin: 'center center',
    willChange: 'transform',
  },
  viewerPlaceholder: {
    position: 'absolute', width: '100%', height: '100%', objectFit: 'contain',
    filter: 'blur(8px)', opacity: 0.6, pointerEvents: 'none',
  },
  actionBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: 56, height: 56, borderRadius: 10, background: 'rgba(255,255,255,0.06)',
    border: 'none', cursor: 'pointer', overflow: 'hidden', padding: 0,
  },
  copyFeedback: {
    fontSize: font.xs, fontWeight: 600, lineHeight: 1.2,
    textAlign: 'center', fontFamily: font.family,
  },
  actionIcon: { width: 40, height: 40, objectFit: 'cover', opacity: 0.8, display: 'block' },
  viewerFooter: {
    // Centred with a fixed gap so the last button clears the floating ⓘ button
    display: 'flex', justifyContent: 'center', gap: 14, alignItems: 'center',
    padding: '12px 0',
    paddingBottom: 'max(12px, env(safe-area-inset-bottom, 0px))',
    flexShrink: 0, background: '#131618',
  },
  deleteOverlay: {
    position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.7)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    zIndex: 10,
  },
  // Info panel
  infoOverlay: {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
    display: 'flex', alignItems: 'flex-end', zIndex: 200,
  },
  infoSheet: {
    width: '100%', background: colors.bgCard,
    borderRadius: '16px 16px 0 0',
    padding: '12px 16px 32px',
    maxHeight: '75vh', overflowY: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-y',
    display: 'flex', flexDirection: 'column', gap: 12,
    fontFamily: font.family,
  },
  infoHandle: {
    width: 36, height: 4, borderRadius: 2,
    background: colors.borderLight, alignSelf: 'center', marginBottom: 4,
  },
  infoDate: {
    fontSize: font.base, fontWeight: 600, color: colors.textWhite,
    margin: 0, textTransform: 'capitalize',
  },
  infoFilename: {
    fontSize: font.sm, color: colors.textDim, margin: 0,
    wordBreak: 'break-all',
  },
  infoCard: {
    background: colors.bgInput, borderRadius: radius.lg,
    overflow: 'hidden',
  },
  infoRow: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '10px 14px',
  },
  infoRowBorder: {
    borderBottom: `1px solid ${colors.border}`,
  },
  infoLabel: {
    fontSize: font.sm, color: colors.textMuted,
  },
  infoValue: {
    fontSize: font.sm, color: colors.textWhite, fontWeight: 500,
    textAlign: 'right', maxWidth: '60%',
  },
  infoMapCoords: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '10px 14px', fontSize: font.sm, color: colors.textMuted,
  },
  infoMapLink: {
    marginLeft: 'auto', fontSize: font.sm, color: colors.active,
    textDecoration: 'none', fontWeight: 500,
  },
  infoCloseBtn: {
    marginTop: 4, padding: '12px', borderRadius: radius.md,
    background: colors.bgInput, border: 'none',
    color: colors.text, fontSize: font.base,
    cursor: 'pointer', fontFamily: font.family,
  },
  // Select mode
  selectToggleBtn: {
    fontSize: font.sm, fontWeight: 600, color: colors.textWhite,
    background: 'none', border: 'none', cursor: 'pointer',
    padding: '4px 0', fontFamily: font.family,
  },
  selectionBar: {
    position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 50,
    display: 'flex', gap: 10,
    padding: '12px 16px',
    paddingBottom: 'max(52px, env(safe-area-inset-bottom, 0px))', // clears the ⓘ button
    background: '#1e1d24',
    borderTop: `1px solid ${colors.border}`,
    maxWidth: 480, margin: '0 auto',
  },
  selectionAction: {
    flex: '1 1 auto', padding: '12px 6px', borderRadius: radius.md,
    background: colors.bgInput, border: `1px solid ${colors.borderLight}`,
    color: colors.textWhite, fontSize: font.md, whiteSpace: 'nowrap', fontWeight: 600,
    cursor: 'pointer', fontFamily: font.family,
  },
  selectionActionDelete: {
    background: 'rgba(239,68,68,0.12)',
    border: `1px solid rgba(239,68,68,0.3)`,
    color: colors.error,
  },
};
