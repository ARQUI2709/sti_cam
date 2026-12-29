import { useLayoutEffect } from 'react';

/**
 * Congela la página mientras hay una pantalla encima y al cerrar vuelve al mismo
 * punto. Se fija el body porque iOS ignora `overflow: hidden` en apps instaladas.
 */
export function useScrollLock(locked) {
  useLayoutEffect(() => {
    if (!locked) return;
    const y = window.scrollY;
    const { style } = document.body;
    Object.assign(style, { position: 'fixed', top: `-${y}px`, left: '0', right: '0' });
    return () => {
      Object.assign(style, { position: '', top: '', left: '', right: '' });
      window.scrollTo(0, y);
    };
  }, [locked]);
}
