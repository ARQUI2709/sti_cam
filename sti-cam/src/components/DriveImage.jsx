import { memo, useEffect, useRef, useState } from 'react';
import { getAccessToken } from '../infrastructure/GoogleAuth';
import { cachedImageUrl, signedImageUrl, forgetImage } from '../infrastructure/DriveImages';

/**
 * Imagen de Drive. Prueba en orden: copia guardada en el dispositivo → enlace
 * firmado de Google → archivo original (solo si Drive no dio miniatura, o en el visor).
 *
 * Una vez cargada no cambia aunque la lista se actualice con enlaces nuevos; si
 * falló, lo vuelve a intentar cuando llega un enlace nuevo.
 *
 * @param {'thumb'|'view'} kind
 */
const DriveImage = memo(function DriveImage({ photo, kind = 'thumb', style, alt = '', onLoad }) {
  const [step, setStep] = useState(() => firstStep(photo, kind));
  const [originalUrl, setOriginalUrl] = useState(null);
  const loaded = useRef(false);
  const link = photo.thumbnailLink;

  const prevLink = useRef(link);
  useEffect(() => {
    if (prevLink.current === link) return;
    prevLink.current = link;
    if (!loaded.current) setStep(firstStep(photo, kind));
  }, [link, photo, kind]);

  // Keep the exact src once loaded, so a list refresh never re-requests it
  const srcRef = useRef(null);
  if (!loaded.current) {
    srcRef.current = step === 'cached' ? cachedImageUrl(photo, kind)
      : step === 'signed' ? signedImageUrl(photo, kind)
      : step === 'original' ? originalUrl
      : null;
  }

  useEffect(() => {
    if (step !== 'original') return;
    let cancelled = false;
    let objectUrl = null;
    (async () => {
      try {
        const token = await getAccessToken();
        const res = await fetch(`https://www.googleapis.com/drive/v3/files/${photo.id}?alt=media`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setOriginalUrl(objectUrl);
      } catch {
        if (!cancelled) setStep('failed');
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [step, photo.id]);

  const handleError = () => {
    if (step === 'cached') forgetImage(photo.id, [kind]);
    setStep(nextStep(step, photo, kind));
  };

  // No src yet: render nothing, the container shows its own background
  if (!srcRef.current) return null;
  return (
    <img
      src={srcRef.current}
      alt={alt}
      style={style}
      decoding="async"
      onLoad={() => { loaded.current = true; onLoad?.(); }}
      onError={handleError}
    />
  );
});

export default DriveImage;

function firstStep(photo, kind) {
  return cachedImageUrl(photo, kind) ? 'cached' : nextStep('cached', photo, kind);
}

function nextStep(step, photo, kind) {
  if (step === 'cached' && photo.thumbnailLink) return 'signed';
  if (photo.linkExpired) return 'failed'; // a fresh link is on its way
  if (step === 'cached' || (step === 'signed' && kind === 'view')) return 'original';
  return 'failed';
}
