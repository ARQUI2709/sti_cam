import { colors, radius } from '../styles/theme';

export default function UploadStatusBar({ queue, activeCount, doneCount, offlineCount, onRetry, onOpen }) {
  const errorCount = queue.filter((q) => q.status === 'error').length;
  const hasLinks = queue.some((q) => q.status === 'done' && q.driveFileId);

  return (
    <div style={styles.wrapper}>
      <div style={styles.bar}>
        <button type="button" onClick={onOpen} style={styles.open} aria-label="Ver cola de subida y enlaces">
          <span style={styles.thumbStack}>
            {queue.slice(0, 3).map((q, i) => (
              <span key={q.id} style={{
                ...styles.thumb,
                zIndex: 3 - i,
                marginLeft: i > 0 ? -10 : 0,
                opacity: 1 - i * 0.2,
                border: `2px solid ${
                  q.status === 'uploading' || q.status === 'pending' ? colors.active
                  : q.status === 'error' ? colors.error
                  : q.status === 'offline' ? '#f0a030'
                  : colors.success
                }`,
              }}>
                <img src={q.thumb} alt="" style={styles.img} />
              </span>
            ))}
          </span>
          <span style={styles.text}>
            {activeCount > 0 ? (
              <span style={styles.remaining}>
                Faltan <span style={styles.remainingCount}>{activeCount}</span>
              </span>
            ) : offlineCount > 0 ? (
              <span style={{ color: '#f0a030', fontSize: 13, fontWeight: 500 }}>
                ⏳ {offlineCount} en cola
              </span>
            ) : (
              <span style={{ color: errorCount > 0 ? colors.error : colors.success, fontSize: 13, fontWeight: 500 }}>
                {errorCount > 0 ? `✗ ${errorCount} con error` : '✓ Todo listo'}
              </span>
            )}
            <span style={{ fontSize: activeCount > 0 ? 13 : 11, color: activeCount > 0 ? colors.text : colors.textDim }}>
              {doneCount} de {queue.length} en Drive
            </span>
          </span>
          <span style={styles.hint}>{hasLinks && offlineCount === 0 ? 'Ver enlaces ›' : '›'}</span>
        </button>
        {offlineCount > 0 && onRetry && (
          <button onClick={onRetry} style={styles.retryBtn}>
            Reintentar
          </button>
        )}
      </div>
      {activeCount > 0 && (
        <div style={styles.track}>
          <div style={{ ...styles.fill, width: `${(doneCount / queue.length) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

const styles = {
  wrapper: { padding: '0 16px 12px', marginTop: 'auto' },
  bar: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    width: '100%', borderRadius: radius.xl,
    border: `1px solid ${colors.border}`, background: colors.bgCard,
  },
  open: {
    flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 14px', background: 'none', border: 'none',
    textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
  },
  hint: { marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: colors.textMuted, whiteSpace: 'nowrap' },
  thumbStack: { display: 'flex', alignItems: 'center' },
  thumb: { width: 32, height: 32, borderRadius: 6, overflow: 'hidden', flexShrink: 0 },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  remaining: { fontSize: 15, fontWeight: 600, color: colors.textWhite },
  remainingCount: { fontSize: 24, fontWeight: 700, color: colors.active, lineHeight: 1.1 },
  track: { height: 5, marginTop: 8, borderRadius: 3, background: colors.borderLight, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3, background: colors.active, transition: 'width 0.3s ease' },
  text: { display: 'flex', flexDirection: 'column', gap: 1 },
  retryBtn: {
    padding: '5px 12px', marginRight: 14, borderRadius: radius.sm,
    background: '#f0a030', border: 'none',
    color: '#19181e', fontSize: 11, fontWeight: 600, cursor: 'pointer',
    fontFamily: 'inherit', whiteSpace: 'nowrap',
  },
};
