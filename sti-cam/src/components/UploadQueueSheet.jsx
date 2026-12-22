import { colors, radius, globalStyles } from '../styles/theme';
import { driveLink } from '../domain/DriveLink';
import LinkActions, { CopyButton } from './LinkActions';

export default function UploadQueueSheet({ queue, onClose }) {
  const links = queue
    .filter((q) => q.status === 'done')
    .map((q) => driveLink(q.driveFileId))
    .filter(Boolean);

  return (
    <div style={styles.overlay} role="dialog" aria-label="Cola de subida">
      <style>{globalStyles}</style>
      <div style={styles.header}>
        <span style={{ fontWeight: 600, fontSize: 14, color: colors.textWhite }}>
          Cola de subida
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {links.length > 1 && (
            <CopyButton text={links.join('\n')} label="Copiar todos los enlaces" />
          )}
          <button onClick={onClose} style={styles.closeBtn} aria-label="Cerrar cola">✕</button>
        </div>
      </div>
      <div style={styles.list}>
        {queue.map((q) => (
          <div key={q.id} style={styles.item}>
            <div style={styles.thumb}>
              <img src={q.thumb} alt="" style={styles.img} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontSize: 12, color: colors.text, wordBreak: 'break-all' }}>{q.name}</span>
              {q.status === 'uploading' || q.status === 'pending' ? (
                <div style={styles.progress}>
                  <div style={{ ...styles.progressFill, width: `${q.progress}%` }} />
                </div>
              ) : q.status === 'error' ? (
                <span style={{ fontSize: 11, color: colors.error, display: 'block' }}>
                  ✗ {q.error || 'Error'}
                </span>
              ) : q.status === 'offline' ? (
                <span style={{ fontSize: 11, color: colors.warning, display: 'block' }}>
                  ⏳ {q.error || 'En espera de conexión'}
                </span>
              ) : (
                <>
                  <span style={{ fontSize: 11, color: colors.success, display: 'block', marginBottom: 6 }}>
                    ✓ {q.size}
                  </span>
                  <LinkActions link={driveLink(q.driveFileId)} />
                </>
              )}
            </div>
          </div>
        ))}
        {queue.length === 0 && (
          <p style={{ padding: 24, textAlign: 'center', color: colors.textDim, fontSize: 13 }}>
            Sin fotos en cola
          </p>
        )}
      </div>
    </div>
  );
}

const styles = {
  overlay: {
    // Fixed: HomeScreen scrolls. zIndex sits above the camera Footer (30) and
    // the HomeScreen selection bar (50), below the photo viewer (100).
    position: 'fixed', bottom: 0, left: 0, right: 0,
    maxWidth: 480, margin: '0 auto',
    display: 'flex', flexDirection: 'column',
    maxHeight: '50vh', background: 'rgba(17,17,19,0.95)',
    borderTopLeftRadius: 16, borderTopRightRadius: 16,
    zIndex: 60, animation: 'slideUp 0.25s ease',
    backdropFilter: 'blur(12px)',
    fontFamily: "'DM Sans', system-ui, sans-serif",
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '8px 8px 8px 16px', flexShrink: 0, borderBottom: `1px solid ${colors.border}`,
  },
  closeBtn: {
    background: 'none', border: 'none', color: colors.textMuted,
    fontSize: 16, cursor: 'pointer', width: 40, height: 40,
  },
  list: {
    overflowY: 'auto', overscrollBehavior: 'contain',
    // Lets the last row scroll clear of the floating ⓘ debug button.
    paddingBottom: 'calc(52px + env(safe-area-inset-bottom, 0px))',
  },
  item: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '8px 16px', borderBottom: `1px solid ${colors.bgCard}`,
  },
  thumb: {
    width: 40, height: 40, borderRadius: radius.sm, overflow: 'hidden',
    flexShrink: 0, border: `1px solid ${colors.borderLight}`,
  },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  progress: {
    width: '100%', height: 3, borderRadius: 3,
    background: colors.borderLight, overflow: 'hidden', marginTop: 4,
  },
  progressFill: {
    height: '100%',
    background: `linear-gradient(90deg, ${colors.accent}, #A11212)`,
    borderRadius: 3, transition: 'width 0.3s ease',
  },
};
