"use strict";

const { API_URL, RELEASES_URL, readRelease } = require("./release-info.js");
const manifest = require("./manifest.json");
const AUTO_CHECK_KEY = "splitStack.autoUpdateCheck.v1";
const LAST_CHECK_KEY = "splitStack.lastUpdateCheck.v1";

function initUpdater() {
  const status = document.getElementById("updateStatus");
  const check = document.getElementById("btnCheckUpdates");
  const install = document.getElementById("btnInstallUpdate");
  const auto = document.getElementById("autoCheckUpdates");
  document.getElementById("pluginVersion").textContent = manifest.version;
  let available = null;
  let checking = false;
  try { auto.checked = localStorage.getItem(AUTO_CHECK_KEY) !== "false"; } catch (_) { auto.checked = true; }
  auto.addEventListener("change", () => {
    try { localStorage.setItem(AUTO_CHECK_KEY, String(auto.checked)); } catch (_) { /* optional preference */ }
  });

  async function checkUpdates(automatic = false) {
    if (checking) return;
    checking = true;
    check.disabled = true;
    status.textContent = "Проверяю GitHub…";
    let timer;
    try {
      const request = (async () => {
        const response = await fetch(API_URL, { headers: { Accept: "application/vnd.github+json" } });
        if (!response.ok) throw new Error(response.status === 403 ? "Лимит GitHub. Попробуйте позже" : `GitHub: HTTP ${response.status}`);
        return readRelease(await response.json(), manifest.version);
      })();
      const release = await Promise.race([
        request,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("GitHub не ответил за 12 секунд")), 12000); }),
      ]);
      available = release.newer ? release : null;
      install.disabled = !available;
      install.textContent = available ? `Установить ${available.version}` : "Установить обновление";
      status.textContent = available
        ? `Доступна версия ${available.version}. Сохраните проект перед установкой.`
        : `Установлена актуальная версия ${manifest.version}.`;
      if (automatic && available) {
        const mainStatus = document.getElementById("status");
        mainStatus.textContent = `Доступно обновление ${available.version} — вкладка «Настройки».`;
      }
      try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch (_) { /* optional cache */ }
    } catch (error) {
      status.textContent = `Не удалось проверить обновления: ${error.message}. Можно повторить вручную.`;
    } finally {
      clearTimeout(timer);
      checking = false;
      check.disabled = false;
    }
  }

  check.addEventListener("click", () => checkUpdates(false));
  install.addEventListener("click", async () => {
    if (!available) return;
    install.disabled = true;
    try {
      const uxp = require("uxp");
      const folder = await uxp.storage.localFileSystem.getPluginFolder();
      const file = await folder.getEntry("update.cmd");
      const result = await uxp.shell.openPath(file.nativePath,
        "Скачать обновление «Нормального сплита» с GitHub и установить после закрытия Premiere.");
      if (result) throw new Error(result);
      status.textContent = "Открыт установщик. Сохраните проект и закройте Premiere: установка продолжится автоматически.";
    } catch (error) {
      status.textContent = `Установщик не запустился: ${error.message}. Скачайте релиз кнопкой «GitHub».`;
      install.disabled = false;
    }
  });
  document.getElementById("btnOpenReleases").addEventListener("click", async () => {
    try {
      const result = await require("uxp").shell.openExternal(RELEASES_URL, "Открыть релизы «Нормального сплита» на GitHub.");
      if (result) throw new Error(result);
    } catch (error) { status.textContent = `Не удалось открыть GitHub: ${error.message}`; }
  });

  let lastCheck = 0;
  try { lastCheck = Number(localStorage.getItem(LAST_CHECK_KEY)) || 0; } catch (_) { /* no cache */ }
  if (auto.checked && Date.now() - lastCheck > 6 * 60 * 60 * 1000) setTimeout(() => checkUpdates(true), 1500);
}

module.exports = { initUpdater };
