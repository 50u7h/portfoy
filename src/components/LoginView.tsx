import { useState } from 'react';
import { Lock } from 'lucide-react';
import { SCRIPT_URL_RE } from '../lib/api';

interface LoginViewProps {
  initialUrl: string;
  errorMessage: string;
  onConnect: (url: string, token: string, remember: boolean) => void;
}

export function LoginView({ initialUrl, errorMessage, onConnect }: LoginViewProps) {
  const [url, setUrl] = useState(initialUrl);
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const [localError, setLocalError] = useState('');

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
    <div className="fixed inset-0 z-50 bg-[#0b1120] flex items-center justify-center p-5">
      <form
        onSubmit={handleSubmit}
        className="bg-[#131c31] border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
      >
        <div className="text-center">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-white">Portföy Bağlantısı</h2>
          <p className="text-xs text-slate-400 mt-1">Bilgiler yalnızca bu cihazın tarayıcısına kaydedilir.</p>
        </div>

        <div className="space-y-3 text-left">
          <div>
            <label htmlFor="urlInput" className="text-xs font-semibold text-slate-400">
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
              className="w-full mt-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-white text-base sm:text-sm focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label htmlFor="pinInput" className="text-xs font-semibold text-slate-400">
              API Erişim Şifresi
            </label>
            <input
              id="pinInput"
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="API Şifreniz"
              className="w-full mt-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-white text-base sm:text-sm focus:outline-none focus:border-blue-500"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="w-4 h-4 rounded border-slate-600 bg-slate-900 accent-blue-600"
            />
            Bu cihazda hatırla <span className="text-slate-500">(ortak kullanılan cihazlarda kapatın)</span>
          </label>
        </div>

        {shownError && <p className="text-xs text-rose-400 text-center">{shownError}</p>}

        <button
          type="submit"
          className="w-full bg-blue-600 hover:bg-blue-500 py-3 rounded-xl font-bold text-sm text-white transition"
        >
          Kaydet ve Bağlan
        </button>
      </form>
    </div>
  );
}
