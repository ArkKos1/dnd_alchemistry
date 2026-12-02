import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  ShieldCheck,
  FlaskConical,
  Eye,
  EyeOff,
  Download,
  Radio,
  Server,
} from 'lucide-react';
import { localHostEngine } from '../p2p/localHostEngine.ts';
import { gameTransport } from '../services/gameTransport.ts';
import { downloadStandaloneAppHtml } from '../utils/launcherHtml.ts';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginGateProps {
  onSuccess: (auth: { token: string; role: 'master' | 'player'; playerId?: string }) => void;
}

type EntryMode = 'p2p-player' | 'p2p-master' | 'server';

export const LoginGate: React.FC<LoginGateProps> = ({ onSuccess }) => {
  const [serverAvailable, setServerAvailable] = useState<boolean | null>(null);
  const [entryMode, setEntryMode] = useState<EntryMode>('p2p-player');

  // Server-mode state
  const [serverNeedsSetup, setServerNeedsSetup] = useState<boolean>(false);
  const [serverSubMode, setServerSubMode] = useState<'login' | 'setup'>('login');

  // P2P-Master-mode state
  const [p2pMasterNeedsSetup, setP2pMasterNeedsSetup] = useState<boolean>(() => {
    const res = localHostEngine.handleRequest('GET', '/api/auth/status', undefined);
    return Boolean((res.data as { needsMasterSetup?: boolean })?.needsMasterSetup);
  });
  const [p2pMasterSubMode, setP2pMasterSubMode] = useState<'login' | 'setup'>(() => {
    const res = localHostEngine.handleRequest('GET', '/api/auth/status', undefined);
    return (res.data as { needsMasterSetup?: boolean })?.needsMasterSetup ? 'setup' : 'login';
  });

  // Inputs
  const [serverRoomCode, setServerRoomCode] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const fromUrl = new URLSearchParams(window.location.search).get('server');
      if (fromUrl) return fromUrl.toUpperCase();
      try {
        return localStorage.getItem('alchemy_crucible_last_room_v1') || '';
      } catch {
        return '';
      }
    }
    return '';
  });
  const [code, setCode] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [showSetupCode, setShowSetupCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingHtml, setDownloadingHtml] = useState(false);

  const [customServerUrl, setCustomServerUrl] = useState<string>(() =>
    gameTransport.getCustomServerUrl()
  );
  const [showCustomServerInput, setShowCustomServerInput] = useState<boolean>(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasRoomInUrl = Boolean(params.get('server'));

    gameTransport.detectServerAvailable().then((avail) => {
      setServerAvailable(avail);
      if (hasRoomInUrl) {
        setEntryMode('p2p-player');
        return;
      }
      if (avail) {
        setEntryMode('server');
        gameTransport
          .apiFetch('/api/auth/status')
          .then((r) => r.json())
          .then((data: { needsMasterSetup?: boolean }) => {
            const needs = Boolean(data?.needsMasterSetup);
            setServerNeedsSetup(needs);
            if (needs) setServerSubMode('setup');
          })
          .catch(() => {
            setServerNeedsSetup(false);
          });
      } else {
        setEntryMode(!p2pMasterNeedsSetup ? 'p2p-master' : 'p2p-player');
      }
    });
  }, []);

  const refreshP2pMasterStatus = () => {
    const res = localHostEngine.handleRequest('GET', '/api/auth/status', undefined);
    const needs = Boolean((res.data as { needsMasterSetup?: boolean })?.needsMasterSetup);
    setP2pMasterNeedsSetup(needs);
    if (needs) setP2pMasterSubMode('setup');
  };

  const handleP2PPlayerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanRoom = serverRoomCode.trim().toUpperCase();
    if (cleanRoom.length < 4) {
      setError('Введите код сервера, который дал Мастер');
      return;
    }
    setLoading(true);
    try {
      try {
        localStorage.setItem('alchemy_crucible_last_room_v1', cleanRoom);
      } catch {
        // ignore
      }
      const res = await gameTransport.connectAndLoginPlayer(cleanRoom, code);
      onSuccess({ token: res.token, role: res.role, playerId: res.playerId });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось подключиться к серверу Мастера'
      );
      setLoading(false);
    }
  };

  const handleP2PMasterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      gameTransport.startHostMode();
      const endpoint =
        p2pMasterSubMode === 'setup' && p2pMasterNeedsSetup
          ? '/api/auth/claim-master'
          : '/api/auth/login';
      const payloadCode =
        p2pMasterSubMode === 'setup' && p2pMasterNeedsSetup ? setupCode : code;
      const res = await gameTransport.apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: payloadCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Неверный код Мастера');
        setLoading(false);
        return;
      }
      if (data.role !== 'master') {
        setError('Введите ключ Мастера. Игроки входят во вкладке «Игрок».');
        setLoading(false);
        return;
      }
      onSuccess({ token: data.token, role: 'master' });
    } catch {
      setError('Не удалось запустить локальный сервер Мастера');
      setLoading(false);
    }
  };

  const handleServerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      gameTransport.resetToServerMode();
      const isSetup = serverSubMode === 'setup' && serverNeedsSetup;
      const endpoint = isSetup ? '/api/auth/claim-master' : '/api/auth/login';
      const payloadCode = isSetup ? setupCode : code;
      const res = await gameTransport.apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: payloadCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Неверный код');
        setLoading(false);
        return;
      }
      onSuccess({ token: data.token, role: data.role, playerId: data.playerId });
    } catch {
      setError('Ошибка соединения с сервером');
      setLoading(false);
    }
  };

  const handleApplyCustomServerUrl = async () => {
    setError(null);
    gameTransport.setCustomServerUrl(customServerUrl);
    const avail = await gameTransport.detectServerAvailable();
    setServerAvailable(avail);
    if (avail) {
      setEntryMode('server');
      try {
        const stRes = await gameTransport.apiFetch('/api/auth/status');
        const data = (await stRes.json()) as { needsMasterSetup?: boolean };
        const needs = Boolean(data?.needsMasterSetup);
        setServerNeedsSetup(needs);
        if (needs) setServerSubMode('setup');
      } catch {
        setServerNeedsSetup(false);
      }
    } else if (customServerUrl.trim()) {
      setError('Не удалось связаться с указанным URL сервера');
    }
  };

  const handleDownloadApp = async () => {
    if (downloadingHtml) return;
    setDownloadingHtml(true);
    try {
      await downloadStandaloneAppHtml();
    } finally {
      setDownloadingHtml(false);
    }
  };

  const activeNeedsSetup =
    entryMode === 'p2p-master'
      ? p2pMasterNeedsSetup
      : entryMode === 'server'
      ? serverNeedsSetup
      : false;
  const activeSubMode = entryMode === 'p2p-master' ? p2pMasterSubMode : serverSubMode;
  const setActiveSubMode =
    entryMode === 'p2p-master' ? setP2pMasterSubMode : setServerSubMode;

  return (
    <div
      style={{
        background:
          'radial-gradient(circle at 50% 35%, #231A11 0%, #110E0B 60%, #090705 100%)',
      }}
      className="flex min-h-screen items-center justify-center px-4 py-6 text-[#F0E6D2]"
    >
      <div className="alchemy-brass-glow relative w-full max-w-md rounded-xl border border-[#473723] bg-[#17130F] p-7">
        {/* Decorative brass corner ticks */}
        <span className="pointer-events-none absolute top-2 left-2 h-2.5 w-2.5 border-t border-l border-[#D9A441]/55" />
        <span className="pointer-events-none absolute top-2 right-2 h-2.5 w-2.5 border-t border-r border-[#D9A441]/55" />
        <span className="pointer-events-none absolute bottom-2 left-2 h-2.5 w-2.5 border-b border-l border-[#D9A441]/55" />
        <span className="pointer-events-none absolute right-2 bottom-2 h-2.5 w-2.5 border-r border-b border-[#D9A441]/55" />

        <div className="flex items-center gap-3.5 border-b border-[#332719] pb-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#D9A441]/45 bg-[#231B12] text-[#D9A441]">
            <FlaskConical className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-wide text-[#F7EEDB]">
              Алхимический тигель
            </h1>
            <p className="text-xs text-[#9E8F79]">
              Герметическая лаборатория D&D
            </p>
          </div>
        </div>

        {/* Role / Connection Mode Switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-[#322719] bg-[#120F0B] p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setEntryMode('p2p-player');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 font-medium transition-colors ${
              entryMode === 'p2p-player'
                ? 'bg-[#D9A441] text-[#14100B]'
                : 'text-[#A69780] hover:text-[#F0E6D2]'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Игрок</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEntryMode('p2p-master');
              refreshP2pMasterStatus();
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 font-medium transition-colors ${
              entryMode === 'p2p-master'
                ? 'bg-[#D9A441] text-[#14100B]'
                : 'text-[#A69780] hover:text-[#F0E6D2]'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            <span>Мастер</span>
          </button>
        </div>

        {serverAvailable && (
          <button
            type="button"
            onClick={() => {
              setEntryMode(entryMode === 'server' ? 'p2p-player' : 'server');
              setError(null);
            }}
            className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors ${
              entryMode === 'server'
                ? 'border-[#D9A441] bg-[#261E14] text-[#F5E6C4]'
                : 'border-[#2E2318] bg-[#120E0B] text-[#8E7F69] hover:border-[#473723] hover:text-[#D8CBB4]'
            }`}
          >
            <Server className="h-3 w-3" />
            <span>
              {entryMode === 'server'
                ? 'Сейчас: вход на веб-сервер · переключить на прямой режим'
                : 'Или войти на веб-сервер по одному коду'}
            </span>
          </button>
        )}

        {/* Mode 1: P2P Player / Remote Client */}
        {entryMode === 'p2p-player' && (
          <form onSubmit={handleP2PPlayerLogin} className="mt-4 space-y-3.5">
            <div className="rounded-lg border border-[#34281A] bg-[#120E0B] p-2.5 text-[11px] leading-relaxed text-[#A69780]">
              Введите <strong className="text-[#E6D9C2]">Код сервера</strong> и ваш{' '}
              <strong className="text-[#E6D9C2]">Код доступа</strong> от Мастера.
            </div>

            <div>
              <label htmlFor="p2p-room-code" className="block text-xs font-medium text-[#C5B59B]">
                Код сервера Мастера
              </label>
              <div className="relative mt-1.5">
                <Radio className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#D9A441]" />
                <input
                  id="p2p-room-code"
                  type="text"
                  value={serverRoomCode}
                  onChange={(e) => setServerRoomCode(e.target.value.toUpperCase())}
                  placeholder="Например, ABC-234"
                  required
                  className="font-mono-nums w-full rounded-lg border border-[#3E3020] bg-[#0F0C09] py-2.5 pr-3 pl-9 text-sm font-semibold tracking-wider text-[#F7EEDB] uppercase placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="p2p-player-code" className="block text-xs font-medium text-[#C5B59B]">
                Код игрока или ключ Мастера
              </label>
              <div className="relative mt-1.5">
                <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#A69780]" />
                <input
                  id="p2p-player-code"
                  type={showCode ? 'text' : 'password'}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Например, ALC-7K9P2M"
                  required
                  className="w-full rounded-lg border border-[#3E3020] bg-[#0F0C09] py-2.5 pr-10 pl-9 text-sm text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  aria-label={showCode ? 'Скрыть код' : 'Показать код'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#9E8F79] hover:text-[#F7EEDB]"
                >
                  {showCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && <p className="text-xs font-medium text-[#FBB6BE]">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#D9A441] py-2.5 text-sm font-semibold text-[#14100B] transition-colors hover:bg-[#E6B85C] disabled:opacity-50"
            >
              {loading ? 'Подключение к серверу...' : 'Войти на сервер'}
            </button>

            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => setShowCustomServerInput((v) => !v)}
                className="text-[11px] text-[#8E7F69] hover:text-[#D9A441]"
              >
                {showCustomServerInput
                  ? 'Скрыть прямой адрес сервера'
                  : 'Подключиться по прямому URL веб-сервера'}
              </button>
              {showCustomServerInput && (
                <div className="mt-2 flex gap-1.5">
                  <input
                    type="url"
                    value={customServerUrl}
                    onChange={(e) => setCustomServerUrl(e.target.value)}
                    placeholder="https://my-server.example.com"
                    className="min-w-0 flex-1 rounded-lg border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCustomServerUrl}
                    className="shrink-0 rounded-lg border border-[#D9A441]/55 bg-[#231B12] px-3 py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                  >
                    Проверить
                  </button>
                </div>
              )}
            </div>
          </form>
        )}

        {/* Mode 2 & 3: P2P Master OR Hosted Node Server */}
        {(entryMode === 'p2p-master' || entryMode === 'server') && (
          <>
            {entryMode === 'p2p-master' && (
              <div className="mt-4 rounded-lg border border-[#D9A441]/30 bg-[#1B150E] p-2.5 text-[11px] leading-relaxed text-[#D8C6A7]">
                Вся база хранится только у вас. После входа отправьте игрокам <strong className="text-[#F5E6C4]">Код сервера</strong> и их <strong className="text-[#F5E6C4]">Код игрока</strong>.
              </div>
            )}

            {activeNeedsSetup && (
              <div className="mt-3 flex gap-1 rounded-lg border border-[#322719] bg-[#120F0B] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setActiveSubMode('setup');
                    setError(null);
                  }}
                  className={`flex-1 rounded-md py-1.5 font-medium transition-colors ${
                    activeSubMode === 'setup'
                      ? 'bg-[#D9A441] text-[#14100B]'
                      : 'text-[#A69780] hover:text-[#F0E6D2]'
                  }`}
                >
                  Создать ключ Мастера
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveSubMode('login');
                    setError(null);
                  }}
                  className={`flex-1 rounded-md py-1.5 font-medium transition-colors ${
                    activeSubMode === 'login'
                      ? 'bg-[#2B2217] text-[#F5E6C4]'
                      : 'text-[#A69780] hover:text-[#F0E6D2]'
                  }`}
                >
                  У меня уже есть код
                </button>
              </div>
            )}

            {activeSubMode === 'setup' && activeNeedsSetup ? (
              <form
                onSubmit={entryMode === 'p2p-master' ? handleP2PMasterSubmit : handleServerSubmit}
                className="mt-4 space-y-4"
              >
                <div>
                  <label htmlFor="master-setup-code" className="block text-xs font-medium text-[#C5B59B]">
                    Новый ключ Мастера
                  </label>
                  <div className="relative mt-1.5">
                    <ShieldCheck className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#D9A441]" />
                    <input
                      id="master-setup-code"
                      type={showSetupCode ? 'text' : 'password'}
                      value={setupCode}
                      onChange={(e) => setSetupCode(e.target.value)}
                      placeholder="Минимум 3 символа..."
                      required
                      minLength={3}
                      className="w-full rounded-lg border border-[#3E3020] bg-[#0F0C09] py-2.5 pr-10 pl-9 text-sm text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSetupCode((v) => !v)}
                      aria-label={showSetupCode ? 'Скрыть код' : 'Показать код'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#9E8F79] hover:text-[#F7EEDB]"
                    >
                      {showSetupCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {error && <p className="text-xs font-medium text-[#FBB6BE]">{error}</p>}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#D9A441] py-2.5 text-sm font-semibold text-[#14100B] transition-colors hover:bg-[#E6B85C] disabled:opacity-50"
                >
                  {loading
                    ? 'Запуск...'
                    : entryMode === 'p2p-master'
                    ? 'Запустить свой сервер и войти'
                    : 'Задать ключ и войти как Мастер'}
                </button>
              </form>
            ) : (
              <form
                onSubmit={entryMode === 'p2p-master' ? handleP2PMasterSubmit : handleServerSubmit}
                className="mt-4 space-y-4"
              >
                <div>
                  <label htmlFor="access-code" className="block text-xs font-medium text-[#C5B59B]">
                    {entryMode === 'p2p-master'
                      ? 'Ваш ключ Мастера'
                      : 'Индивидуальный код игрока или ключ Мастера'}
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#A69780]" />
                    <input
                      id="access-code"
                      type={showCode ? 'text' : 'password'}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder={entryMode === 'p2p-master' ? 'Ключ Мастера...' : 'Например, ALC-7K9P2M'}
                      required
                      className="w-full rounded-lg border border-[#3E3020] bg-[#0F0C09] py-2.5 pr-10 pl-9 text-sm text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCode((v) => !v)}
                      aria-label={showCode ? 'Скрыть код' : 'Показать код'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#9E8F79] hover:text-[#F7EEDB]"
                    >
                      {showCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {error && <p className="text-xs font-medium text-[#FBB6BE]">{error}</p>}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#D9A441] py-2.5 text-sm font-semibold text-[#14100B] transition-colors hover:bg-[#E6B85C] disabled:opacity-50"
                >
                  {loading
                    ? 'Запуск...'
                    : entryMode === 'p2p-master'
                    ? 'Запустить свой сервер и войти'
                    : 'Войти в лабораторию'}
                </button>
              </form>
            )}
          </>
        )}

        <div className="mt-5 border-t border-[#2E2318] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadApp}
              disabled={downloadingHtml}
              title="Скачать автономный файл приложения для Мастера и игроков"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#120E0B] px-3 py-2 text-xs font-medium text-[#D8CBB4] transition-colors hover:border-[#D9A441] hover:text-[#F7EEDB] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-[#D9A441]" />
              <span>{downloadingHtml ? 'Сборка...' : 'Скачать приложение'}</span>
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </div>
    </div>
  );
};
