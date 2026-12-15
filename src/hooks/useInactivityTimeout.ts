import { useCallback, useEffect, useRef, useState } from 'react';

export function useInactivityTimeout({
  enabled,
  timeoutMinutes,
  onTimeout,
}: {
  enabled: boolean;
  timeoutMinutes: number;
  onTimeout: () => void;
}) {
  const [showWarning, setShowWarning] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(60);
  const lastActivityRef = useRef<number>(Date.now());

  const resetActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    setShowWarning(false);
    setSecondsRemaining(60);
  }, []);

  useEffect(() => {
    if (!enabled || timeoutMinutes <= 0) {
      setShowWarning(false);
      return;
    }

    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    const handleActivity = () => {
      lastActivityRef.current = Date.now();
      setShowWarning((prev) => (prev ? false : prev));
    };

    events.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));

    const timer = setInterval(() => {
      const totalMs = timeoutMinutes * 60 * 1000;
      const warnMs = Math.max(10000, totalMs - 60 * 1000);
      const elapsed = Date.now() - lastActivityRef.current;

      if (elapsed >= totalMs) {
        setShowWarning(false);
        onTimeout();
      } else if (elapsed >= warnMs) {
        setShowWarning(true);
        setSecondsRemaining(Math.max(1, Math.ceil((totalMs - elapsed) / 1000)));
      } else {
        setShowWarning(false);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, handleActivity));
      clearInterval(timer);
    };
  }, [enabled, timeoutMinutes, onTimeout]);

  return { showWarning, secondsRemaining, resetActivity };
}
