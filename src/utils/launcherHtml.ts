export const DEFAULT_SHARED_SERVER_URL =
  'https://ais-pre-pqseq7lq7bzkltk6uzmzsx-696025320906.europe-west3.run.app';

export function getActiveServerUrl(): string {
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    return window.location.origin;
  }
  return DEFAULT_SHARED_SERVER_URL;
}

export function buildLauncherHtml(serverUrl: string): string {
  const safeUrlJson = JSON.stringify(serverUrl.replace(/\/+$/, ''));
  const safeUrlHtml = serverUrl
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const lt = String.fromCharCode(60);

  return `${lt}!doctype html>
${lt}html lang="ru">
  ${lt}head>
    ${lt}meta charset="UTF-8" />
    ${lt}meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${lt}title>Алхимический тигель D&amp;D${lt}/title>
    ${lt}style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: radial-gradient(circle at 50% 35%, #231A11 0%, #110E0B 62%, #090705 100%);
        color: #F0E6D2;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .card {
        width: 100%;
        max-width: 440px;
        border-radius: 14px;
        border: 1px solid #473723;
        background: #17130F;
        padding: 28px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      }
      .head {
        display: flex;
        align-items: center;
        gap: 14px;
        border-bottom: 1px solid #332719;
        padding-bottom: 16px;
      }
      .badge {
        width: 46px;
        height: 46px;
        border-radius: 10px;
        border: 1px solid rgba(217, 164, 65, 0.45);
        background: #231B12;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #D9A441;
        flex-shrink: 0;
      }
      h1 {
        margin: 0;
        font-size: 19px;
        font-weight: 700;
        color: #F7EEDB;
      }
      .sub {
        margin: 4px 0 0;
        font-size: 12px;
        color: #9E8F79;
      }
      .status {
        margin-top: 16px;
        font-size: 13px;
        line-height: 1.5;
        color: #D8CBB4;
      }
      .btn {
        display: inline-block;
        width: 100%;
        margin-top: 16px;
        padding: 11px 16px;
        border: none;
        border-radius: 8px;
        background: #D9A441;
        color: #14100B;
        font-size: 14px;
        font-weight: 700;
        text-align: center;
        text-decoration: none;
        cursor: pointer;
      }
      .btn:hover { background: #E6B85C; }
      .cfg-toggle {
        margin-top: 12px;
        width: 100%;
        background: transparent;
        border: 1px solid #382B1D;
        border-radius: 8px;
        padding: 8px 12px;
        color: #A69780;
        font-size: 12px;
        cursor: pointer;
      }
      .cfg-toggle:hover { color: #F7EEDB; border-color: #D9A441; }
      .cfg-box {
        margin-top: 12px;
        display: none;
        flex-direction: column;
        gap: 8px;
        padding-top: 12px;
        border-top: 1px solid #2A2015;
      }
      .cfg-box.open { display: flex; }
      label { font-size: 11px; color: #9E8F79; }
      input {
        width: 100%;
        padding: 8px 10px;
        border-radius: 6px;
        border: 1px solid #3E3020;
        background: #0F0C09;
        color: #F7EEDB;
        font-size: 12px;
      }
      .row { display: flex; gap: 8px; }
      .btn-sec {
        flex: 1;
        padding: 8px 10px;
        border-radius: 6px;
        border: 1px solid #3E3020;
        background: #231B12;
        color: #F5E6C4;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .btn-sec:hover { border-color: #D9A441; }
    ${lt}/style>
  ${lt}/head>
  ${lt}body>
    ${lt}main class="card">
      <div class="head">
        <div class="badge" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 2v7.31"/><path d="M14 9.3V1.99"/><path d="M8.5 2h7"/>
            <path d="M14 9.3a6.5 6.5 0 1 1-4 0"/><path d="M5.52 16h12.96"/>
          </svg>
        </div>
        <div>
          <h1>Алхимический тигель D&amp;D</h1>
          <p class="sub">Ярлык запуска лаборатории</p>
        </div>
      </div>

      <p class="status" id="statusText">
        Подключаемся к общему серверу лаборатории, чтобы синхронизировать Мастера и игроков...
      </p>

      <a class="btn" id="openBtn" href="${safeUrlHtml}">Открыть Алхимический тигель</a>

      <button type="button" class="cfg-toggle" id="cfgToggleBtn">
        Изменить адрес сервера
      </button>

      <div class="cfg-box" id="cfgBox">
        <label for="serverUrlInput">Адрес сервера:</label>
        <input id="serverUrlInput" type="url" value="${safeUrlHtml}" placeholder="https://..." />
        <div class="row">
          <button type="button" class="btn-sec" id="saveBtn">Сохранить и открыть</button>
          <button type="button" class="btn-sec" id="resetBtn">Сбросить</button>
        </div>
      </div>
    ${lt}/main>

    ${lt}script>
      (function () {
        var STORAGE_KEY = 'alchemy_crucible_server_url';
        var DEFAULT_URL = ${safeUrlJson};
        var params = new URLSearchParams(window.location.search);
        var saved = '';
        try { saved = localStorage.getItem(STORAGE_KEY) || ''; } catch (e) {}
        var targetUrl = saved || DEFAULT_URL;

        var openBtn = document.getElementById('openBtn');
        var input = document.getElementById('serverUrlInput');
        var cfgBox = document.getElementById('cfgBox');
        var statusText = document.getElementById('statusText');

        function applyUrl(url) {
          openBtn.setAttribute('href', url);
          input.value = url;
        }
        applyUrl(targetUrl);

        document.getElementById('cfgToggleBtn').addEventListener('click', function () {
          cfgBox.classList.toggle('open');
        });

        document.getElementById('saveBtn').addEventListener('click', function () {
          var next = (input.value || '').trim().replace(/\\/+$/, '');
          if (!/^https?:\\/\\//i.test(next)) {
            statusText.textContent = 'Введите корректный URL, начинающийся с http:// или https://';
            return;
          }
          try { localStorage.setItem(STORAGE_KEY, next); } catch (e) {}
          window.location.replace(next);
        });

        document.getElementById('resetBtn').addEventListener('click', function () {
          try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
          applyUrl(DEFAULT_URL);
          statusText.textContent = 'Адрес сброшен на стандартный. Нажмите кнопку выше, чтобы войти.';
        });

        if (params.get('config') === '1') {
          cfgBox.classList.add('open');
          statusText.textContent = 'Режим настройки адреса сервера. Нажмите «Открыть Алхимический тигель», когда будете готовы.';
          return;
        }

        window.setTimeout(function () {
          window.location.replace(targetUrl);
        }, 350);
      })();
    ${lt}/script>
  ${lt}/body>
${lt}/html>
`;
}

function triggerHtmlDownload(html: string, filename = 'Алхимический тигель D&D.html'): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadLauncherHtml(serverUrl = getActiveServerUrl()): void {
  triggerHtmlDownload(buildLauncherHtml(serverUrl));
}

export async function downloadStandaloneAppHtml(): Promise<'standalone' | 'launcher'> {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    if (window.__ALCHEMY_PRISTINE_HTML__) {
      triggerHtmlDownload(window.__ALCHEMY_PRISTINE_HTML__);
      return 'standalone';
    }
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    const cloneRoot = clone.querySelector('#root');
    if (cloneRoot) {
      cloneRoot.innerHTML = '';
    }
    const lt = String.fromCharCode(60);
    triggerHtmlDownload(`${lt}!doctype html>\n${clone.outerHTML}`);
    return 'standalone';
  }

  try {
    const res = await fetch('/download/alchemy-crucible.html', { cache: 'no-store' });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Алхимический тигель D&D.html';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'standalone';
    }
  } catch {
    // fallback to launcher
  }
  downloadLauncherHtml();
  return 'launcher';
}
