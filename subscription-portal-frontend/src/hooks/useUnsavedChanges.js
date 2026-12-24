import { useCallback, useEffect, useRef } from 'react';
import { confirmDiscard } from '../utils/alerts';

/**
 * Unsaved-changes guard for create/edit forms.
 *
 *   const { guard, markClean } = useUnsavedChanges(formValues, isFormOpen);
 *   <button onClick={() => guard(closeForm)}>Back</button>
 *
 * - values: the form's current values (anything JSON-serialisable). The values on the first
 *   render where `active` is true are the starting point; the form is "dirty" once they differ.
 * - active: whether the form is open. Closing it forgets the starting point, so the next open
 *   starts fresh.
 * - guard(action): runs `action` straight away when nothing changed, otherwise asks
 *   "Discard changes?" first and runs it only when the user discards.
 * - markClean(): makes the current values the new starting point on the next render
 *   (call after edit data finishes loading asynchronously, or after a save that keeps the form open).
 *
 * While dirty, closing or reloading the browser tab also shows the browser's leave-page warning.
 */
export default function useUnsavedChanges(values, active = true) {
  const baselineRef = useRef(null);
  const resetRef = useRef(false);
  const serialized = active ? JSON.stringify(values ?? null) : null;

  if (!active) {
    baselineRef.current = null;
  } else if (baselineRef.current === null || resetRef.current) {
    baselineRef.current = serialized;
    resetRef.current = false;
  }

  const isDirty = active && serialized !== baselineRef.current;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;

  useEffect(() => {
    if (!isDirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  const guard = useCallback(async (action) => {
    if (!dirtyRef.current || await confirmDiscard()) action?.();
  }, []);

  const markClean = useCallback(() => {
    resetRef.current = true;
  }, []);

  return { isDirty, guard, markClean };
}
