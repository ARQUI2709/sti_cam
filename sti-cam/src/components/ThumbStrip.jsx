import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import DriveImage from './DriveImage';

// One thumbnail (56px) plus its gap (3px): the centred one is scrollLeft / STRIDE.
const STRIDE = 59;
// Images are only mounted this close to the centre. The (empty) frames of the rest
// stay, so scroll width and snap points work across the whole gallery.
const WINDOW = 20;

/** Tira de miniaturas: el selector queda fijo al centro y las fotos pasan por debajo. */
const ThumbStrip = memo(function ThumbStrip({ photos, index, onSelect }) {
  const stripRef = useRef(null);
  const programmatic = useRef(false);
  const timer = useRef(null);
  const shownPhotos = useRef(null);
  const [center, setCenter] = useState(index);

  // Centre the current photo. Skipped when it is already there, i.e. when the
  // change came from the user scrolling this strip.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const target = index * STRIDE;
    const distance = Math.abs(strip.scrollLeft - target);
    // Jump (no animation) on open, when the list changed or when it is far away
    const jump = shownPhotos.current !== photos || distance > WINDOW * STRIDE;
    shownPhotos.current = photos;
    if (distance < STRIDE / 2) return;
    programmatic.current = true;
    setCenter(index);
    strip.scrollTo({ left: target, behavior: jump ? 'auto' : 'smooth' });
  }, [index, photos]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleScroll = () => {
    const at = Math.max(0, Math.min(photos.length - 1, Math.round(stripRef.current.scrollLeft / STRIDE)));
    setCenter((c) => (Math.abs(at - c) >= WINDOW / 4 ? at : c));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (programmatic.current) programmatic.current = false;
      else onSelect(photos[at].id);
    }, 80);
  };

  return (
    <div style={styles.wrap}>
      <div style={styles.selector} />
      <div style={styles.strip} ref={stripRef} onScroll={handleScroll}>
        {photos.map((photo, i) => (
          <Thumb
            key={photo.id}
            photo={photo}
            active={i === index}
            mounted={Math.abs(i - center) <= WINDOW}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
});

export default ThumbStrip;

const Thumb = memo(function Thumb({ photo, active, mounted, onSelect }) {
  const select = useCallback(() => onSelect(photo.id), [onSelect, photo.id]);
  return (
    <div onClick={select} style={active ? styles.itemActive : styles.item}>
      {mounted && <DriveImage photo={photo} style={styles.img} />}
    </div>
  );
});

const item = {
  width: 56, height: 56, flexShrink: 0,
  borderRadius: 6, overflow: 'hidden', cursor: 'pointer',
  boxSizing: 'border-box', opacity: 0.5, background: '#1A1C1E',
  transition: 'opacity 0.2s ease',
  scrollSnapAlign: 'center',
};

const styles = {
  wrap: { position: 'relative', flexShrink: 0, background: '#000' },
  selector: {
    position: 'absolute', top: 8, left: '50%', marginLeft: -28,
    width: 56, height: 56, border: '2px solid white', borderRadius: 6,
    boxSizing: 'border-box', pointerEvents: 'none', zIndex: 2,
  },
  strip: {
    display: 'flex', flexDirection: 'row', gap: 3,
    overflowX: 'auto', overflowY: 'hidden',
    touchAction: 'pan-x', overscrollBehavior: 'contain',
    padding: '8px 0 4px',
    // Side padding so the first/last thumbnail can scroll under the centred selector.
    paddingInline: 'calc(50% - 28px)',
    scrollPaddingInline: 'calc(50% - 28px)',
    scrollbarWidth: 'none',
    scrollSnapType: 'x mandatory',
  },
  item,
  itemActive: { ...item, opacity: 1 },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
};
