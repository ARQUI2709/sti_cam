import { useCopyText } from '../hooks/useCopyText';
import { colors, font, radius } from '../styles/theme';

/** Botón que copia `text` y muestra el resultado en su propia etiqueta. */
export function CopyButton({ text, label = 'Copiar enlace', style }) {
  const { status, copy } = useCopyText();
  return (
    <button
      type="button"
      onClick={() => copy(text)}
      aria-live="polite"
      style={{ ...styles.action, ...style, ...feedbackStyle(status) }}
    >
      {copyLabel(status, label)}
    </button>
  );
}

export function copyLabel(status, label) {
  if (status === 'copied') return '✓ Copiado';
  if (status === 'error') return 'No se pudo copiar';
  return label;
}

export function feedbackStyle(status) {
  if (status === 'copied') return { color: colors.success };
  if (status === 'error') return { color: colors.error };
  return null;
}

/** Abrir / copiar el enlace de Drive de una foto. */
export default function LinkActions({ link }) {
  if (!link) return null;
  return (
    <div style={styles.row}>
      <a href={link} target="_blank" rel="noopener noreferrer" style={styles.action}>
        Abrir
      </a>
      <CopyButton text={link} />
    </div>
  );
}

const styles = {
  row: { display: 'flex', gap: 8 },
  action: {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    minHeight: 36, padding: '0 12px', borderRadius: radius.sm,
    background: colors.bgInput, border: `1px solid ${colors.borderLight}`,
    color: colors.textWhite, fontSize: font.sm, fontWeight: 600,
    fontFamily: font.family, textDecoration: 'none', whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
};
