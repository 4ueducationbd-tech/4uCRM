import React from 'react';
import { FlaskConical } from 'lucide-react';
import { USE_EMULATORS } from '../lib/firebase';

export const DemoBanner: React.FC = () => {
  if (!USE_EMULATORS) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-amber-400 text-slate-950 border-b border-amber-500 px-3 py-1.5 text-center text-[11px] sm:text-xs font-bold tracking-wide flex items-center justify-center gap-2 z-[60] relative"
    >
      <FlaskConical className="w-3.5 h-3.5 shrink-0" />
      <span>
        DEMO / TEST DATA — Connected to local Firebase Emulators (Auth, Firestore, Storage). No live project data.
      </span>
    </div>
  );
};
