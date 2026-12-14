import { useState } from 'react';
import { Lock } from 'lucide-react';
import { SCRIPT_URL_RE } from '../lib/api';
import { useModalAccessibility } from '../lib/useModalAccessibility';

interface LoginViewProps {
  initialUrl: string;
  errorMessage: string;
  isConnecting: boolean;
  onConnect: (url: string, token: string, remember: boolean) => void;
}

export function LoginView({ initialUrl, errorMessage, isConnecting, onConnect }: LoginViewProps) {
  const [url, setUrl] = useState(initialUrl);
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const [localError, setLocalError] = useState('');
  const dialogRef = useModalAccessibility<HTMLFormElement>(true, () => {});

  const shownError = localError || errorMessage;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const u = url.trim();
    const t = token.trim();
    if (!SCRIPT_URL_RE.test(u)) {
      setLocalError('Geçerli bir Apps Script Web App URL girin (.../macros/s/.../exec).');
      return;
    }
    if (t.length < 16) {
      setLocalError('API şifresi en az 16 karakter olmalı.');
      return;
    }
    setLocalError('');
    onConnect(u, t, remember);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-5">
      <form
        ref={dialogRef}
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
        aria-describedby="login-description"
        tabIndex={-1}
        aria-busy={isConnecting}
        className="card w-full max-w-md p-6 space-y-4"
      >
        <div className="text-center">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-500 flex items-center justify-center mx-auto mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h2 id="login-title" className="t-primary text-lg font-bold">Portföy Bağlantısı</h2>
          <p id="login-description" className="t-muted text-xs mt-1">Bilgiler yalnızca bu cihazın tarayıcısına kaydedilir.</p>
        </div>

        <fieldset disabled={isConnecting} className="space-y-3 text-left border-0 p-0 min-w-0">
          <legend className="sr-only">Bağlantı bilgileri</legend>
          <div>
            <label htmlFor="urlInput" className="t-muted text-xs font-semibold">
              Apps Script Web App URL
            </label>
            <input
              id="urlInput"
              type="url"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="off"
              spellCheck={false}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              className="ctrl-btn w-full mt-1 rounded-xl px-3 py-2.5 text-base sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="pinInput" className="t-muted text-xs font-semibold">
              API Erişim Şifresi
            </label>
            <input
              id="pinInput"
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="API Şifreniz"
              className="ctrl-btn w-full mt-1 rounded-xl px-3 py-2.5 text-base sm:text-sm"
            />
          </div>
          <label className="t-muted flex items-center gap-2 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="w-4 h-4 rounded accent-blue-600"
            />
            Bu cihazda hatırla <span className="t-muted">(ortak kullanılan cihazlarda kapatın)</span>
          </label>
        </fieldset>

        {shownError && <p className="text-xs text-rose-400 text-center" role="alert" aria-live="assertive">{shownError}</p>}

        <button
          type="submit"
          disabled={isConnecting}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 py-3 rounded-xl font-bold text-sm text-white transition"
        >
          {isConnecting ? 'Bağlanıyor...' : 'Kaydet ve Bağlan'}
        </button>
      </form>
    </div>
  );
}
