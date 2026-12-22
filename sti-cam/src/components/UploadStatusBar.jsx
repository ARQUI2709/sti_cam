import { colors, radius } from '../styles/theme';

export default function UploadStatusBar({ queue, uploadingCount, doneCount, offlineCount, onRetry, onOpen }) {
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
                  q.status === 'uploading' ? colors.accent
                  : q.status === 'offline' ? '#f0a030'
                  : colors.success
                }`,
              }}>
                <img src={q.thumb} alt="" style={styles.img} />
              </span>
            ))}
          </span>
          <span style={styles.text}>
            {offlineCount > 0 ? (
              <span style={{ color: '#f0a030', fontSize: 13, fontWeight: 500 }}>
                ⏳ {offlineCount} en cola
              </span>
            ) : (
              <span style={{ color: uploadingCount > 0 ? colors.accent : colors.success, fontSize: 13, fontWeight: 500 }}>
                {uploadingCount > 0 ? `⬆ ${uploadingCount} subiendo...` : '✓ Todo listo'}
              </span>
            )}
            <span style={{ fontSize: 11, color: colors.textDim }}>
              {doneCount}/{queue.length} en Drive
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
  text: { display: 'flex', flexDirection: 'column', gap: 1 },
  retryBtn: {
    padding: '5px 12px', marginRight: 14, borderRadius: radius.sm,
    background: '#f0a030', border: 'none',
    color: '#19181e', fontSize: 11, fontWeight: 600, cursor: 'pointer',
    fontFamily: 'inherit', whiteSpace: 'nowrap',
  },
};
