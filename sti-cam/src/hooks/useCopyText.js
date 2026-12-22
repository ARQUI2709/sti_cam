import { useState, useRef, useEffect, useCallback } from 'react';

const FEEDBACK_MS = 2000;

// For browsers without navigator.clipboard (old WebViews, plain-HTTP LAN dev).
function legacyCopy(text) {
  const el = document.createElement('textarea');
  el.value = text;
  el.readOnly = true;
  el.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.appendChild(el);
  try {
    el.select();
    el.setSelectionRange(0, text.length); // iOS ignores select()
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    el.remove();
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* permission denied — try the legacy path */ }
  }
  return legacyCopy(text);
}

/**
 * Copia texto y expone el resultado durante ~2 s.
 * @returns {{ status: 'idle'|'copied'|'error', copy: (text: string) => Promise<void>, reset: () => void }}
 */
export function useCopyText() {
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);
  const callId = useRef(0); // invalidates in-flight copies on reset/unmount

  const reset = useCallback(() => {
    callId.current++;
    clearTimeout(timer.current);
    setStatus('idle');
  }, []);

  const copy = useCallback(async (text) => {
    const id = ++callId.current;
    clearTimeout(timer.current);
    const ok = await copyText(text);
    if (id !== callId.current) return;
    setStatus(ok ? 'copied' : 'error');
    timer.current = setTimeout(() => setStatus('idle'), FEEDBACK_MS);
  }, []);

  useEffect(() => () => {
    callId.current++;
    clearTimeout(timer.current);
  }, []);

  return { status, copy, reset };
}
