import React, { useState } from 'react';
import { signInWithPopup, sendEmailVerification, signOut, User } from 'firebase/auth';
import {
  AlertTriangle,
  Compass,
  Lock,
  MailCheck,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { auth, AUTHORIZED_OWNER_EMAIL, googleProvider, isAuthorizedOwnerEmail } from '../services/firebase';
import { authorizedApiPost } from '../services/apiClient';

interface LoginViewProps {
  isOnline: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  unverifiedUser?: User | null;
  sessionNotice?: string;
  onVerifiedRefresh?: () => Promise<void> | void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  isOnline,
  darkMode,
  onToggleDarkMode,
  unverifiedUser,
  sessionNotice,
  onVerifiedRefresh,
}) => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setLoading(true);
    try {
      const guard = await authorizedApiPost<{ locked?: boolean; retryAfterSeconds?: number }>(
        '/api/auth/login-guard',
        { action: 'status' }
      ).catch((): { locked: boolean; retryAfterSeconds?: number } => ({ locked: false }));
      if (guard.locked) {
        setErrorMsg(
          `Trop de tentatives. Veuillez réessayer dans ${guard.retryAfterSeconds || 60} secondes.`
        );
        return;
      }

      const cred = await signInWithPopup(auth, googleProvider);
      if (!isAuthorizedOwnerEmail(cred.user.email)) {
        await authorizedApiPost('/api/auth/login-guard', { action: 'failure' }).catch(() => undefined);
        await signOut(auth);
        setErrorMsg(
          `Accès réservé au propriétaire autorisé (${AUTHORIZED_OWNER_EMAIL}). Compte utilisé : ${cred.user.email || 'inconnu'}.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Échec de connexion Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!unverifiedUser) return;
    setLoading(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await sendEmailVerification(unverifiedUser);
      setInfoMsg('E-mail de vérification envoyé. Vérifiez votre boîte de réception puis actualisez.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible d’envoyer l’e-mail de vérification.');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshCheck = async () => {
    if (!unverifiedUser) return;
    setLoading(true);
    setErrorMsg('');
    try {
      await unverifiedUser.reload();
      if (onVerifiedRefresh) {
        await onVerifiedRefresh();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de vérification du statut.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 border-b border-slate-200 dark:border-slate-800 px-6 flex items-center justify-between bg-white dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <p className="font-display font-bold text-sm leading-tight">AI Project Architect Studio</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Espace privé d’architecture logicielle & cadrage IA
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              isOnline
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {isOnline ? 'En ligne' : 'Hors ligne'}
          </span>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Basculer thème"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 shadow-xl space-y-6">
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="h-12 w-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="font-display text-xl font-bold">
              {unverifiedUser ? 'Vérification de votre e-mail requise' : 'Connexion Propriétaire'}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {unverifiedUser
                ? `Votre compte (${unverifiedUser.email}) doit avoir une adresse e-mail vérifiée pour accéder à Firestore et au proxy IA.`
                : 'Authentifiez-vous avec votre compte Google propriétaire pour synchroniser vos projets et activer l’architecte IA.'}
            </p>
          </div>

          {sessionNotice && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-700 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-200">
              {infoMsg}
            </div>
          )}

          {unverifiedUser ? (
            <div className="space-y-3">
              <button
                type="button"
                disabled={loading}
                onClick={handleRefreshCheck}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-3 text-sm font-semibold text-white"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                J’ai vérifié mon e-mail — Continuer
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleResendVerification}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <MailCheck className="h-4 w-4" />
                Renvoyer l’e-mail de vérification
              </button>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="w-full text-xs text-slate-500 hover:underline py-1"
              >
                Se déconnecter et changer de compte
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                disabled={loading || !isOnline}
                onClick={handleGoogleSignIn}
                className="w-full inline-flex items-center justify-center gap-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-3 text-sm font-semibold text-white shadow-sm transition"
              >
                <ShieldCheck className="h-4 w-4" />
                {loading ? 'Connexion en cours...' : 'Se connecter avec Google'}
              </button>
              <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
                Accès restreint à {AUTHORIZED_OWNER_EMAIL}. Vos données locales restent protégées dans IndexedDB.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
