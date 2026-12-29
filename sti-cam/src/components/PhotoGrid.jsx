import { memo, useCallback, useMemo } from 'react';
import DriveImage from './DriveImage';
import { colors, font, spacing } from '../styles/theme';

const dayFormat = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});

function groupByDate(photos) {
  const groups = new Map();
  for (const photo of photos) {
    const date = photo.createdTime ? dayFormat.format(new Date(photo.createdTime)) : 'Sin fecha';
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(photo);
  }
  return [...groups];
}

/** Cuadrícula por fecha. Memorizada: el avance de las subidas no la vuelve a dibujar. */
const PhotoGrid = memo(function PhotoGrid({ photos, selectMode, selectedIds, onPress }) {
  const groups = useMemo(() => groupByDate(photos), [photos]);
  return groups.map(([date, groupPhotos]) => (
    <div key={date}>
      <div style={styles.dateHeader}>{date}</div>
      <div style={styles.grid}>
        {groupPhotos.map((photo) => (
          <Cell
            key={photo.id}
            photo={photo}
            selectMode={selectMode}
            selected={selectedIds.has(photo.id)}
            onPress={onPress}
          />
        ))}
      </div>
    </div>
  ));
});

export default PhotoGrid;

const Cell = memo(function Cell({ photo, selectMode, selected, onPress }) {
  const press = useCallback(() => onPress(photo.id), [onPress, photo.id]);
  return (
    <div data-photo={photo.id} onClick={press} style={selected ? styles.itemSelected : styles.item}>
      <DriveImage photo={photo} style={styles.img} />
      {selectMode && (
        <div style={selected ? styles.checkActive : styles.check}>
          {selected && <div style={styles.checkMark}>✓</div>}
        </div>
      )}
    </div>
  );
});

const item = {
  position: 'relative', aspectRatio: '1', overflow: 'hidden', cursor: 'pointer',
  background: colors.bgCard,
};
const check = {
  position: 'absolute', inset: 0,
  border: '2px solid transparent', borderRadius: 0,
  display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end',
  padding: 4, pointerEvents: 'none',
};

const styles = {
  dateHeader: {
    fontSize: font.sm, fontWeight: 600, color: colors.textMuted,
    padding: `${spacing.sm}px ${spacing.xl}px`,
    textTransform: 'capitalize',
  },
  grid: {
    display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2,
    padding: '0 2px',
  },
  item,
  itemSelected: { ...item, opacity: 0.75 },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  check,
  checkActive: { ...check, border: `2px solid ${colors.active}`, background: 'rgba(99,102,241,0.15)' },
  checkMark: {
    width: 20, height: 20, borderRadius: '50%',
    background: colors.active, color: colors.black,
    fontSize: 11, fontWeight: 700,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
};
