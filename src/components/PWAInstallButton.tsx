import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          compact
            ? 'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#D9A441]/55 bg-[#231B12] px-3 py-2 text-xs font-semibold text-[#F5E6C4] transition-colors hover:bg-[#D9A441] hover:text-[#14100B]'
            : 'flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#D9A441]/55 bg-[#231B12] px-3 py-2 text-xs font-semibold text-[#F5E6C4] transition-colors hover:bg-[#D9A441] hover:text-[#14100B]'
        }
      >
        <Download className="h-3.5 w-3.5" />
        <span>Установить приложение</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#3E3020] bg-[#1C1611] px-3 py-2 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441]'
              : 'flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#1C1611] px-3 py-2 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441]'
          }
        >
          <Download className="h-3.5 w-3.5" />
          <span>На экран Домой</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-xl border border-[#473723] bg-[#17130F] p-5 text-[#F0E6D2] shadow-2xl">
              <h3 className="font-display text-base font-bold text-[#F7EEDB]">
                Установка на iPhone / iPad
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#C5B59B]">
                1. Нажмите кнопку <strong>«Поделиться»</strong> на нижней панели Safari.
                <br />
                2. Выберите <strong>«На экран Домой»</strong> — ярлык «Тигель D&amp;D» появится как отдельное приложение.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-[#D9A441] py-2 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
