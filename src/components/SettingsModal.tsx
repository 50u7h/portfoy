import { useModalAccessibility } from '../lib/useModalAccessibility';

interface SettingsModalProps {
  isOpen: boolean;
  scriptUrl: string;
  hasToken: boolean;
  onClose: () => void;
  onClearCache: () => void;
  onDisconnect: () => void;
}

export function SettingsModal({
  isOpen,
  scriptUrl,
  hasToken,
  onClose,
  onClearCache,
  onDisconnect
}: SettingsModalProps) {
  const dialogRef = useModalAccessibility<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        className="card w-full max-w-md p-5 space-y-4 max-h-[86vh] overflow-y-auto"
      >
        <div className="flex justify-between items-center">
          <h3 id="settings-modal-title" className="t-primary font-bold text-base">Ayarlar</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="t-muted hover:t-primary text-2xl leading-none px-1"
          >
            &times;
          </button>
        </div>

        <div className="sub-box rounded-xl p-3.5 space-y-2 text-xs">
          <div className="flex justify-between gap-3">
            <span className="t-muted font-semibold">Bağlantı</span>
            <span className="t-primary font-semibold text-right break-all">{scriptUrl || 'Tanımlı değil'}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="t-muted font-semibold">Şifre</span>
            <span className="t-secondary font-semibold">{hasToken ? 'Kayıtlı' : 'Tanımlı değil'}</span>
          </div>
          <p className="t-muted text-[11px] leading-relaxed pt-1 border-t b-soft">
            Şifreniz yalnızca bu tarayıcıda saklanır ve HTTPS üzerinden şifreli bağlantı ile POST
            gövdesinde Apps Script sunucunuza iletilir. Ortak kullanılan cihazlarda &quot;Bu cihazda
            hatırla&quot; seçeneğini kapalı tutun. Portföy önbelleği bu tarayıcıda şifrelenmeden
            saklanır, 24 saat sonra otomatik silinir; gizlilik düğmesi yalnızca ekrandaki tutarları
            maskeler. Üstteki senkron bilgisi, fiyat sağlayıcılarının piyasa verisini ne zaman
            güncellediğini göstermez.
          </p>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={onClearCache}
            className="w-full ctrl-btn rounded-xl py-2.5 text-sm font-bold transition"
          >
            Yerel Önbelleği Temizle
          </button>
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  'Bağlantı kesilecek ve kayıtlı şifre bu cihazdan silinecek. Devam edilsin mi?'
                )
              ) {
                onDisconnect();
              }
            }}
            className="w-full bg-rose-600/90 hover:bg-rose-600 text-white rounded-xl py-2.5 text-sm font-bold transition"
          >
            Bağlantıyı Kes
          </button>
        </div>
      </div>
    </div>
  );
}
