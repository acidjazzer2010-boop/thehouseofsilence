(function initRuntimeAssetVault() {
  const MIME_BY_EXT = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    mp4: 'video/mp4', webm: 'video/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav'
  };
  function getExt(path) {
    const clean = (path || '').split('?')[0].split('#')[0];
    const dot = clean.lastIndexOf('.');
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : '';
  }
  async function deriveRuntimeCryptoKey() {
    const parts = [
      String.fromCharCode(77,65,78,83,73,79,78),
      String.fromCharCode(83,73,76,69,78,67,69),
      String(2000 + 26),
      '404-06',
      'RUNTIME_VAULT_V1'
    ];
    const seed = new TextEncoder().encode(parts.join('::'));
    const hashBuf = await crypto.subtle.digest('SHA-256', seed);
    return crypto.subtle.importKey('raw', hashBuf, { name: 'AES-GCM' }, false, ['decrypt']);
  }
  async function decryptBinaryPayload(buf, cryptoKey, aadStr) {
    const bytes = new Uint8Array(buf);
    const iv = bytes.slice(0, 12);
    const cipher = bytes.slice(12);
    const aad = new TextEncoder().encode(aadStr);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, cryptoKey, cipher);
  }
  const vaultState = {
    readyPromise: null,
    key: null,
    manifest: null,
    blobCache: new Map(),
    pendingCache: new Map()
  };
  async function ensureVaultManifest() {
    if (vaultState.readyPromise) return vaultState.readyPromise;
    vaultState.readyPromise = (async () => {
      try {
        if (!window.crypto || !window.crypto.subtle) return null;
        const resp = await fetch('vault/manifest.dat', { cache: 'no-store' });
        if (!resp.ok) return null;
        const rawBuf = await resp.arrayBuffer();
        vaultState.key = await deriveRuntimeCryptoKey();
        const plainBuf = await decryptBinaryPayload(rawBuf, vaultState.key, 'manifest');
        const jsonStr = new TextDecoder().decode(plainBuf);
        vaultState.manifest = JSON.parse(jsonStr);
        return vaultState.manifest;
      } catch (e) {
        vaultState.manifest = null;
        return null;
      }
    })();
    return vaultState.readyPromise;
  }
  function normalizeAssetKey(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return '';
    if (urlStr.startsWith('blob:') || urlStr.startsWith('data:') || /^https?:\/\//i.test(urlStr)) return '';
    try {
      return decodeURIComponent(urlStr.split('?')[0].split('#')[0]);
    } catch (e) {
      return urlStr.split('?')[0].split('#')[0];
    }
  }
  window.resolveDecryptedAssetUrl = async function(rawUrl) {
    const norm = normalizeAssetKey(rawUrl);
    if (!norm) return rawUrl;
    if (vaultState.blobCache.has(norm)) return vaultState.blobCache.get(norm);
    if (vaultState.pendingCache.has(norm)) return vaultState.pendingCache.get(norm);
    const task = (async () => {
      const manifest = await ensureVaultManifest();
      if (!manifest || !vaultState.key) return rawUrl;
      const encPath = manifest[norm] || manifest[norm.replace(/^\.\//, '')];
      if (!encPath) return rawUrl;
      try {
        const resp = await fetch(encPath);
        if (!resp.ok) return rawUrl;
        const encBuf = await resp.arrayBuffer();
        const fileName = norm.split('/').pop();
        const plainBuf = await decryptBinaryPayload(encBuf, vaultState.key, fileName);
        const mime = MIME_BY_EXT[getExt(norm)] || 'application/octet-stream';
        const blobUrl = URL.createObjectURL(new Blob([plainBuf], { type: mime }));
        vaultState.blobCache.set(norm, blobUrl);
        return blobUrl;
      } catch (e) {
        return rawUrl;
      } finally {
        vaultState.pendingCache.delete(norm);
      }
    })();
    vaultState.pendingCache.set(norm, task);
    return task;
  };
  window.fetchDecryptedArrayBuffer = async function(rawUrl) {
    const resolved = await window.resolveDecryptedAssetUrl(rawUrl);
    const resp = await fetch(resolved);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    return resp.arrayBuffer();
  };
  async function hydrateDomMediaFromVault() {
    const manifest = await ensureVaultManifest();
    if (!manifest) return;
    const mediaNodes = document.querySelectorAll('img[src], video[src], audio[src], source[src]');
    for (const el of mediaNodes) {
      const orig = el.getAttribute('src');
      if (!orig) continue;
      const resolved = await window.resolveDecryptedAssetUrl(orig);
      if (resolved && resolved !== orig) {
        const parentMedia = el.tagName === 'SOURCE' ? el.parentElement : el;
        const wasPaused = parentMedia && typeof parentMedia.paused === 'boolean' ? parentMedia.paused : true;
        el.setAttribute('src', resolved);
        if (el.tagName === 'SOURCE' && parentMedia && typeof parentMedia.load === 'function') {
          parentMedia.load();
          if (!wasPaused && typeof parentMedia.play === 'function') {
            parentMedia.play().catch(() => {});
          }
        }
      }
    }
  }
  window.addEventListener('pagehide', () => {
    vaultState.blobCache.forEach(url => {
      try { URL.revokeObjectURL(url); } catch (e) {}
    });
    vaultState.blobCache.clear();
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hydrateDomMediaFromVault);
  } else {
    hydrateDomMediaFromVault();
  }
})();
'use strict';
const REDUCE_MOTION     = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const STORAGE_KEY       = 'osobnyak_progress_v4';
const FLASHLIGHT_RATIO  = 0.39;
const TRANSITION_SPEED  = 0.026;
const POINTER_LERP      = 0.12;
const ENTITY_LERP       = 0.035;
const ENTITY_EVADE_LERP = 0.14;
const ROOMS = [
  {
    id: 0, code: "СЕКТОР 01 // TAPEROOM", fileName: "Taperoom.jpg",
    title: "Прихожая с катушечным диктофоном",
    desc: "Сырые обои отслаиваются от гнилой штукатурки. На гниющем полу брошены мокрые домашние тапочки, рядом — ржавый бобинный диктофон.",
    portal: { x: 0.62, y: 0.48, label: "Проём в Gallery" },
    artifact: { x: 0.41, y: 0.42, label: "Катушечный диктофон" },
    clueProp: { x: 0.64, y: 0.78, label: "Мокрые тапочки у порога", clueText: "Под подошвой влажная биркa с поправкой частоты (+42 Гц). Основная отметка шкалы оставлена в Gallery." },
    shadowSpots: [{ x: 0.59, y: 0.52, scale: 1.05 }, { x: 0.67, y: 0.55, scale: 0.90 }],
    palette: { wall: "#18201b", floor: "#0d110e", light: "#6c8074" },
    reverbDecay: 3.5, solved: false, solvedOnce: false, tapePlaying: false, tapeFinished: false,
    puzzleTitle: "Бобинный диктофон «ЭХО-4»",
    puzzleDesc: "Осмотрите мокрые тапочки у порога и пометки на рамах в Gallery, чтобы сложить базовый тон и поправку частоты тонвала.",
    puzzleType: "frequency", targetFreq: 442
  },
  {
    id: 1, code: "СЕКТОР 02 // GALLERY", fileName: "Gallery.jpg",
    title: "Галерея с пустыми рамами и цепями",
    desc: "Вытянутая анфилада с облезлыми стенами, осколками рамок и тяжёлыми цепями.",
    portal: { x: 0.50, y: 0.46, label: "Подъём в Attic" },
    artifact: { x: 0.31, y: 0.44, label: "Узел с кодовым замком" },
    clueProp: { x: 0.68, y: 0.52, label: "Осколок разбитой рамки", clueText: "На тыльной стороне багета выцарапаны первые два римских знака; продолжение ищите на тканях чердака в Attic." },
    shadowSpots: [{ x: 0.45, y: 0.52, scale: 0.85 }, { x: 0.55, y: 0.50, scale: 0.92 }],
    palette: { wall: "#1c221b", floor: "#121510", light: "#7a8c76" },
    reverbDecay: 4.0, solved: false, solvedOnce: false,
    puzzleTitle: "Четырёхдисковый замок смотрителя",
    puzzleDesc: "Первая пара римских знаков скрыта на осколке рамки в галерее, вторая пара — среди вещей на чердаке в Attic.",
    puzzleType: "roman_code", targetCode: ["I", "IV", "VII", "IX"]
  },
  {
    id: 2, code: "СЕКТОР 03 // ATTIC", fileName: "attic.jpg",
    title: "Чердак с заляпанными простынями",
    desc: "Под гниющими стропилами стоят сундуки и мебель под заляпанными простынями и старыми пледами.",
    portal: { x: 0.50, y: 0.45, label: "Люк в Surgeryroom" },
    artifact: { x: 0.14, y: 0.72, label: "Кованый сундук с противовесами" },
    clueProp: { x: 0.52, y: 0.58, label: "Заляпанный плед на кресле", clueText: "На подкладке пледа видны недостающие римские знаки для Gallery и отметка левой чаши; нагрузку правой чаши ищите в Surgeryroom." },
    shadowSpots: [{ x: 0.42, y: 0.48, scale: 0.82 }, { x: 0.73, y: 0.50, scale: 0.95 }],
    palette: { wall: "#211c16", floor: "#14110d", light: "#9c896e" },
    reverbDecay: 3.2, solved: false, solvedOnce: false,
    puzzleTitle: "Рычажные весы чердачного люка",
    puzzleDesc: "Уравновесьте левую и правую чаши, сопоставив метку на заляпанном пледе здесь и этикетку склянки в Surgeryroom.",
    puzzleType: "weights"
  },
  {
    id: 3, code: "СЕКТОР 04 // SURGERYROOM", fileName: "Surgeryroom.jpg",
    title: "Заброшенная операционная",
    desc: "Потрескавшийся кафель, пустые склянки и бутылки, ржавые ширмы и операционный стол.",
    portal: { x: 0.64, y: 0.49, label: "Гермошлюз в Bunker" },
    artifact: { x: 0.48, y: 0.54, label: "Хирургический стол и дозатор" },
    clueProp: { x: 0.24, y: 0.64, label: "Мутная бутылка с осадком", clueText: "На этикетке указана мера для весов чердака и объём первой колбы дозатора; вторую дозу ищите на проводке в Bunker." },
    shadowSpots: [{ x: 0.26, y: 0.53, scale: 1.02 }, { x: 0.64, y: 0.51, scale: 0.88 }],
    palette: { wall: "#172420", floor: "#0e1412", light: "#779c8e" },
    reverbDecay: 4.5, solved: false, solvedOnce: false,
    puzzleTitle: "Дозатор инфузионной стойки №9",
    puzzleDesc: "Объём первой колбы отмечен на бутылке в операционной, а значение второй колбы привязано к оборванному кабелю в Bunker.",
    puzzleType: "dosage", targetA: 3, targetB: 1
  },
  {
    id: 4, code: "СЕКТОР 05 // BUNKER", fileName: "Bunker.jpg",
    title: "Подземный бункер связи",
    desc: "Массивная ржавая гермодверь, оборванные провода, аварийный маяк и полевой телефон.",
    portal: { x: 0.90, y: 0.52, label: "Секретный шлюз: Архив" },
    artifact: { x: 0.33, y: 0.56, label: "Полевой телефон и гермовентиль" },
    clueProp: { x: 0.64, y: 0.38, label: "Оборванный провод под потолком", clueText: "На бирке кабеля записана доза для операционной и первые три поворота штурвала вправо; завершение серии спрятано в Archive." },
    shadowSpots: [{ x: 0.87, y: 0.54, scale: 0.96 }, { x: 0.76, y: 0.55, scale: 0.85 }],
    palette: { wall: "#1b1917", floor: "#0f0d0c", light: "#c93b2b" },
    reverbDecay: 5.2, solved: false, solvedOnce: false,
    puzzleTitle: "Штурвал гермошлюза и передатчик",
    puzzleDesc: "Начало последовательности оборотов отмечено у штурвала в бункере, а последние два поворота — на ржавом ключе в Archive.",
    puzzleType: "valve", targetSequence: ["R", "R", "R", "L", "L"]
  },
  {
    id: 5, code: "СЕКРЕТ 01 // ARCHIVE", fileName: "Archive_secret1.jpg",
    isSecret: true,
    title: "Тайник I: Затопленный архив",
    desc: "Полузатопленное хранилище дел № 404. У стеллажа — ржавый ключ и всплывшие папки, а на сырой штукатурке справа процарапано предостережение.",
    portal: { x: 0.50, y: 0.46, label: "Проход в Тайник II: Котельная" },
    artifact: { x: 0.78, y: 0.56, label: "Водомерный замок стеллажа" },
    clueProp: { x: 0.22, y: 0.64, label: "Ржавый ключ в всплывших бумагах", clueText: "На бирке ключа указаны финальные повороты штурвала бункера и первое слово архивного запрета; второе слово процарапано на стене над водой." },
    shadowSpots: [{ x: 0.48, y: 0.50, scale: 0.95 }, { x: 0.25, y: 0.54, scale: 0.88 }],
    palette: { wall: "#141d17", floor: "#080d0a", light: "#658f74" },
    reverbDecay: 5.4, solved: false, solvedOnce: false,
    puzzleTitle: "Шифр затопленного архива",
    puzzleDesc: "Соедините два слова предостережения: первое сохранилось на всплывших бумагах у ключа, второе процарапано на стене над водой.",
    puzzleType: "text_code",
    placeholder: "Два слова со стены...",
    targetWord: "НЕ СМОТРИ"
  },
  {
    id: 6, code: "СЕКРЕТ 02 // FURNACE", fileName: "Furnace_secret1.jpg",
    hallucinationFileName: "Furnace_secret2.jpg",
    isSecret: true,
    title: "Тайник II: Заброшенная котельная",
    desc: "Чёрная от копоти топка со старыми манометрами и лопнувшими стеклянными колбами в золе.",
    portal: { x: 0.68, y: 0.46, label: "Лаз в Тайник III: Камера маятника" },
    artifact: { x: 0.34, y: 0.54, label: "Топочный засов котла" },
    clueProp: { x: 0.56, y: 0.74, label: "Лопнувшая склянка в золе", clueText: "Первая цифра выжжена на горлышке склянки, вторую ищите на кабеле в Bunker, третья прочерчена в золе перед топкой." },
    shadowSpots: [{ x: 0.66, y: 0.52, scale: 1.0 }, { x: 0.82, y: 0.54, scale: 0.9 }],
    palette: { wall: "#1f1712", floor: "#0d0907", light: "#c27838" },
    reverbDecay: 4.8, solved: false, solvedOnce: false,
    puzzleTitle: "Термозамок топочной дверцы",
    puzzleDesc: "Соберите трёхзначный шифр из трёх мест: метки на склянке в котельной, бирки провода в Bunker и следа в золе у топки.",
    puzzleType: "pin_digits",
    targetPin: [6, 1, 8]
  },
  {
    id: 7, code: "СЕКРЕТ 03 // GORECHAMBER", fileName: "Gorechamber_secret1.jpg",
    hallucinationFileName: "Gorechamber_secret2.jpg",
    isSecret: true,
    title: "Тайник III: Камера с маятником",
    desc: "Сырой каземат с ржавыми кандалами, порванными ремнями и четырьмя римскими знаками на каменной плите пола.",
    portal: { x: 0.54, y: 0.45, label: "Переход в Тайник IV: Зеркальный изолятор" },
    artifact: { x: 0.16, y: 0.46, label: "Цепной стопор маятника" },
    clueProp: { x: 0.74, y: 0.66, label: "Порванный кожаный ремень у стены", clueText: "На коже тиснено начало ряда (I, III), следующий знак сверяется с осколком рамки в Gallery, последний выбит на плите под маятником." },
    shadowSpots: [{ x: 0.55, y: 0.52, scale: 0.96 }, { x: 0.84, y: 0.54, scale: 0.88 }],
    palette: { wall: "#1c2019", floor: "#0d100c", light: "#85967e" },
    reverbDecay: 5.6, solved: false, solvedOnce: false,
    puzzleTitle: "Римский замок каземата",
    puzzleDesc: "Восстановите четыре римских знака по тиснению на порванном ремне, метке на рамке в Gallery и плите под лезвием маятника.",
    puzzleType: "roman_code_extended",
    targetCode: ["I", "III", "IX", "X"]
  },
  {
    id: 8, code: "СЕКРЕТ 04 // MIRROROOM", fileName: "Mirroroom_secret1.jpg",
    isSecret: true,
    title: "Тайник IV: Зеркальный изолятор",
    desc: "Круглая камера с треснувшими зеркалами, ржавой клеткой, грязными тапочками у порога и отметками в проломе потолка.",
    portal: { x: 0.62, y: 0.48, label: "Спуск в Процедурную аномалию" },
    artifact: { x: 0.62, y: 0.55, label: "Засов заколоченной двери" },
    clueProp: { x: 0.36, y: 0.76, label: "Осколок зеркала у ржавой клетки", clueText: "В проломе потолка нацарапана первая цифра кода, а в трещине осколка зеркала у клетки отражается вторая." },
    shadowSpots: [{ x: 0.28, y: 0.52, scale: 0.92 }, { x: 0.80, y: 0.52, scale: 0.92 }],
    palette: { wall: "#1c1c18", floor: "#0d0c0a", light: "#b59d78" },
    reverbDecay: 5.0, solved: false, solvedOnce: false,
    puzzleTitle: "Зеркальный шифр изолятора",
    puzzleDesc: "Осмотрите пролом в потолке и отражение в осколке зеркала у ржавой клетки, чтобы восстановить двузначный код.",
    puzzleType: "pin_digits",
    targetPin: [9, 4]
  },
  {
    id: 9, code: "СЕКТОР 10 // 360° АНОМАЛИЯ", fileName: "./assets/1000405137.jpg",
    fallbackFileName: "1000405137.jpg",
    is360EditorRoom: true,
    startCamera: { lon: 145, lat: 5 },
    editorInteractives: [
      {
        id: "sparks_panel",
        type: "video",
        src: "./assets/1000405140.mp4",
        fallbackSrc: "1000405140.mp4",
        targetRoomId: null,
        position: { u: 0.378, v: 0.462 },
        scale: 0.45,
        rotationDeg: 0,
        size: { width: 248.89, height: 140 },
        additiveBlend: true,
        loop: true
      }
    ],
    title: "Комната 1 (Заброшенная)",
    desc: "Сырая заброшенная камера полного 360°-обзора с осыпающимися искрами проводки. Осмотрите пространство вокруг и разблокируйте выход.",
    portal: { x: 0.78, y: 0.50, label: "Выход на поверхность (В начало)" },
    artifact: { x: 0.38, y: 0.48, label: "Искрящий щиток проводки" },
    shadowSpots: [{ x: 0.74, y: 0.53, scale: 1.05 }, { x: 0.22, y: 0.56, scale: 0.92 }],
    palette: { wall: "#161a18", floor: "#0a0c0b", light: "#8f3222" },
    reverbDecay: 5.8, solved: false, solvedOnce: false,
    puzzleTitle: "Релейный замок заброшенной комнаты",
    puzzleDesc: "Осмотрите искрящую проводку, проёмы и стены этой 360°-комнаты, чтобы восстановить трёхзначный релейный код.",
    puzzleType: "pin_digits",
    targetPin: [4, 0, 9]
  }
];
function areMainRoomsCompleted() {
  for (let i = 0; i < 5; i++) {
    if (!ROOMS[i].solved && !ROOMS[i].solvedOnce) return false;
  }
  return true;
}
function isRoomAccessible(targetIdx) {
  if (freeMode) return true;
  const target = ROOMS[targetIdx];
  if (!target) return false;
  if (target.isSecret && !areMainRoomsCompleted()) return false;
  if (targetIdx === 9 && !areMainRoomsCompleted()) return false;
  if (targetIdx <= currentRoomIndex) return true;
  for (let i = 0; i < targetIdx; i++) {
    if (!ROOMS[i].solved) return false;
  }
  return true;
}
(function initPreloaderFlow() {
  const preloaderEl = document.getElementById("preloader-screen");
  const preloaderVid = document.getElementById("preloader-video");
  const barFillEl = document.getElementById("preloader-bar-fill");
  const statusEl = document.getElementById("preloader-status");
  const titleEl = document.getElementById("preloader-title");
  const introEl = document.getElementById("intro-screen");
  function fitPreloaderTitle() {
    if (!titleEl) return;
    const avail = Math.max(200, window.innerWidth * 0.86);
    let size = Math.min(30, Math.max(12, Math.floor(window.innerWidth * 0.032)));
    titleEl.style.fontSize = size + "px";
    titleEl.style.letterSpacing = size > 18 ? "4px" : "2px";
    while (size > 11 && titleEl.scrollWidth > avail) {
      size -= 1;
      titleEl.style.fontSize = size + "px";
      titleEl.style.letterSpacing = size > 16 ? "3px" : "1px";
    }
  }
  fitPreloaderTitle();
  window.addEventListener("resize", fitPreloaderTitle);
  if (!preloaderEl) {
    if (introEl) introEl.classList.remove("hidden");
    return;
  }
  preloaderEl.style.display = "flex";
  preloaderEl.classList.remove("done");
  if (introEl) introEl.classList.add("hidden");
  const unmuteBtn = document.getElementById("btn-preloader-unmute");
  function tryStartPreloaderVideoWithSound() {
    if (!preloaderVid) return;
    preloaderVid.playsInline = true;
    preloaderVid.loop = true;
    preloaderVid.muted = false;
    preloaderVid.volume = 0.9;
    const p = preloaderVid.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        if (unmuteBtn) unmuteBtn.style.display = "none";
      }).catch(() => {
        preloaderVid.muted = true;
        preloaderVid.play().catch(() => {});
        if (unmuteBtn) unmuteBtn.style.display = "inline-block";
      });
    }
  }
  const unlockPreloaderSound = () => {
    if (!preloaderVid || finished) return;
    preloaderVid.muted = false;
    preloaderVid.volume = 0.9;
    if (preloaderVid.paused) preloaderVid.play().catch(() => {});
    if (unmuteBtn) unmuteBtn.style.display = "none";
    window.removeEventListener("pointerdown", unlockPreloaderSound);
    window.removeEventListener("keydown", unlockPreloaderSound);
    window.removeEventListener("touchstart", unlockPreloaderSound);
  };
  if (unmuteBtn) {
    unmuteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      unlockPreloaderSound();
    });
  }
  window.addEventListener("pointerdown", unlockPreloaderSound, { passive: true });
  window.addEventListener("keydown", unlockPreloaderSound, { passive: true });
  window.addEventListener("touchstart", unlockPreloaderSound, { passive: true });
  tryStartPreloaderVideoWithSound();
  try {
    ["title.jpg", "Taperoom.jpg"].forEach(src => {
      const img = new Image();
      img.src = src;
    });
  } catch (e) {}
  const totalDurationMs = 10000;
  const startMs = performance.now();
  let currentPct = 0;
  let finished = false;
  function applyProgress(pct) {
    currentPct = Math.max(currentPct, Math.min(100, Math.round(pct)));
    if (barFillEl) barFillEl.style.width = currentPct + "%";
    if (statusEl) {
      if (currentPct < 30) statusEl.textContent = `Загрузка картинок и текстур... ${currentPct}%`;
      else if (currentPct < 65) statusEl.textContent = `Загрузка звуковых треков... ${currentPct}%`;
      else if (currentPct < 100) statusEl.textContent = `Сборка сцен и теней... ${currentPct}%`;
      else statusEl.textContent = "Загрузка завершена · 100%";
    }
  }
  function startSlowFadeToTitle() {
    if (finished) return;
    finished = true;
    clearInterval(tickTimer);
    clearTimeout(hardTimer);
    window.removeEventListener("pointerdown", unlockPreloaderSound);
    window.removeEventListener("keydown", unlockPreloaderSound);
    window.removeEventListener("touchstart", unlockPreloaderSound);
    applyProgress(100);
    if (preloaderVid && !preloaderVid.muted) {
      const fadeAudio = setInterval(() => {
        if (!preloaderVid || preloaderVid.volume <= 0.08) {
          clearInterval(fadeAudio);
          if (preloaderVid) preloaderVid.volume = 0;
          return;
        }
        preloaderVid.volume = Math.max(0, preloaderVid.volume - 0.08);
      }, 90);
    }
    preloaderEl.classList.add("done");
    setTimeout(() => {
      if (introEl) introEl.classList.remove("hidden");
      try {
        if (typeof armAndLoadIntroBgm === "function") armAndLoadIntroBgm();
        if (typeof startIntroProceduralLayer === "function") startIntroProceduralLayer();
        const b = document.getElementById("intro-bgm");
        if (b) {
          b.preload = "auto";
          b.volume = 0.65;
          const p = b.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch (e) {}
    }, 2200);
    setTimeout(() => {
      if (preloaderVid && !preloaderVid.paused) {
        try { preloaderVid.pause(); } catch (e) {}
      }
      preloaderEl.style.display = "none";
    }, 3900);
  }
  const tickTimer = setInterval(() => {
    if (finished) return;
    const elapsed = performance.now() - startMs;
    const pct = (elapsed / totalDurationMs) * 100;
    applyProgress(pct);
    if (elapsed >= totalDurationMs) {
      startSlowFadeToTitle();
    }
  }, 100);
  const hardTimer = setTimeout(startSlowFadeToTitle, totalDurationMs + 200);
})();
class DarkAmbientAudio {
  constructor() {
    this.ctx = null; this.enabled = false; this.master = null;
    this.convolver = null; this.wetGain = null; this.dryGain = null;
    this.ambientBuffer = null; this.crackleBuffer = null;
    this.scheduler = null; this.heartbeatTimer = null;
    this._irCache = new Map();
    this.activeVoices = 0; this.maxVoices = 5;
  }
  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -6;
    this.compressor.knee.value = 24;
    this.compressor.ratio.value = 3.5;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.18;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.88; 
    this.master.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);
    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.65;
    this.dryGain.connect(this.master);
    this.convolver = this.ctx.createConvolver();
    this.wetGain = this.ctx.createGain();
    this.wetGain.gain.value = 0.85;
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.master);
    this.ambientBuffer = this.buildDarkNoiseBuffer(8.0);
    this.crackleBuffer = this.buildCrackleBuffer(4.0);
    this.updateCavernReverb(4.5);
    this.startSubbassDroneBed();
    this.enabled = true;
    this.startEnvironmentalScheduler();
    this.startHeartbeatLoop();
  }
  buildDarkNoiseBuffer(sec) {
    const sr = this.ctx.sampleRate, len = sr * sec;
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555; b1 = 0.99332 * b1 + w * 0.0750;
        b2 = 0.96900 * b2 + w * 0.1538; b3 = 0.86650 * b3 + w * 0.3104;
        b4 = 0.55000 * b4 + w * 0.5329;
        d[i] = (b0 + b1 + b2 + b3 + b4 + w * 0.53) * 0.035;
      }
    }
    return buf;
  }
  buildCrackleBuffer(sec) {
    const sr = this.ctx.sampleRate, len = sr * sec;
    const buf = this.ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const hiss = (Math.random() * 2 - 1) * 0.025;
      const pop = Math.random() < 0.0012 ? (Math.random() * 2 - 1) * 0.75 : 0;
      d[i] = hiss + pop;
    }
    return buf;
  }
  updateCavernReverb(decaySec) {
    if (!this.ctx) return;
    const key = decaySec.toFixed(2);
    let imp = this._irCache.get(key);
    if (!imp) {
      const sr = this.ctx.sampleRate, len = Math.floor(sr * decaySec);
      imp = this.ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const out = imp.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / sr, noise = Math.random() * 2 - 1;
          const env = Math.pow(1 - i / len, 3.2) * Math.exp(-t * (2.1 / decaySec));
          out[i] = noise * env * 0.55;
        }
      }
      this._irCache.set(key, imp);
    }
    this.convolver.buffer = imp;
  }
  startSubbassDroneBed() {
    const src1 = this.ctx.createBufferSource();
    src1.buffer = this.ambientBuffer; src1.loop = true;
    const lp1 = this.ctx.createBiquadFilter();
    lp1.type = "lowpass"; lp1.frequency.value = 42; lp1.Q.value = 4.0;
    const g1 = this.ctx.createGain(); g1.gain.value = 0.85;
    src1.connect(lp1); lp1.connect(g1);
    g1.connect(this.convolver); g1.connect(this.dryGain);
    src1.start();
  }
  toggle() {
    if (!this.ctx) { this.init(); return true; }
    this.enabled = !this.enabled;
    if (this.enabled) { this.ctx.resume(); this.master.gain.setTargetAtTime(0.88, this.ctx.currentTime, 0.2); }
    else { this.master.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.2); }
    return this.enabled;
  }
  _canPlay() { return this.ctx && this.enabled && this.activeVoices < this.maxVoices; }
  _trackVoice(ms) {
    this.activeVoices++;
    setTimeout(() => { this.activeVoices = Math.max(0, this.activeVoices - 1); }, ms);
  }
  duckForPanic() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, curr = this.master.gain.value;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(curr, now);
    this.master.gain.linearRampToValueAtTime(0.68, now + 0.1);
    this.master.gain.linearRampToValueAtTime(this.enabled ? 0.88 : 0.0001, now + 2.5);
  }
  playHeartbeatPulse(intensity = 0.55) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    [0, 0.24].forEach((offset, idx) => {
      const t = now + offset;
      const osc = this.ctx.createOscillator(); osc.type = "sine";
      osc.frequency.setValueAtTime(idx === 0 ? 64 : 52, t);
      osc.frequency.exponentialRampToValueAtTime(24, t + 0.18);
      const g = this.ctx.createGain();
      const peak = (idx === 0 ? 0.48 : 0.34) * intensity;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.21);
      osc.connect(g); g.connect(this.dryGain);
      osc.start(t); osc.stop(t + 0.23);
    });
  }
  startHeartbeatLoop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (document.hidden || !this.enabled) return;
      const baseIntensity = entityState.visible ? 1.0 : (0.35 + Math.min(5, currentRoomIndex) * 0.11);
      this.playHeartbeatPulse(baseIntensity);
    }, 1450);
  }
  playDistantShriek() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime, dur = 1.1 + Math.random() * 0.6;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.6) - 0.8;
    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientBuffer;
    const f1 = this.ctx.createBiquadFilter();
    f1.type = "bandpass";
    const startF = 720 + Math.random() * 380;
    f1.frequency.setValueAtTime(startF, now);
    f1.frequency.exponentialRampToValueAtTime(startF * 1.35, now + dur * 0.35);
    f1.frequency.exponentialRampToValueAtTime(340, now + dur);
    f1.Q.value = 14.0;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0008, now);
    env.gain.linearRampToValueAtTime(0.55, now + dur * 0.22);
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    src.connect(f1); f1.connect(env); env.connect(panner); panner.connect(this.convolver);
    src.start(now); src.stop(now + dur + 0.05);
    this._trackVoice(dur * 1000 + 100);
  }
  playWhisper() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime, dur = 2.0 + Math.random() * 1.5;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.6) - 0.8;
    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientBuffer; src.loop = true;
    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = "bandpass"; bp1.frequency.value = 1800 + Math.random() * 400; bp1.Q.value = 6;
    const bp2 = this.ctx.createBiquadFilter();
    bp2.type = "bandpass"; bp2.frequency.value = 2600 + Math.random() * 600; bp2.Q.value = 8;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 4 + Math.random() * 3;
    const lfoGain = this.ctx.createGain(); lfoGain.gain.value = 0.12;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.28, now + 0.35);
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    src.connect(bp1); bp1.connect(bp2); bp2.connect(env);
    env.connect(panner); panner.connect(this.dryGain); panner.connect(this.convolver);
    lfo.connect(lfoGain); lfoGain.connect(env.gain);
    src.start(now); src.stop(now + dur + 0.05);
    lfo.start(now); lfo.stop(now + dur + 0.05);
    this._trackVoice(dur * 1000 + 200);
  }
  playBreathing() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const cycles = 3, cycleDur = 3.2, total = cycles * cycleDur;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 0.8) - 0.4;
    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientBuffer; src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 320;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    for (let i = 0; i < cycles; i++) {
      const t0 = now + i * cycleDur;
      env.gain.linearRampToValueAtTime(0.4, t0 + 0.9);
      env.gain.linearRampToValueAtTime(0.05, t0 + 2.4);
    }
    env.gain.linearRampToValueAtTime(0.0001, now + total);
    src.connect(lp); lp.connect(env); env.connect(panner); panner.connect(this.dryGain);
    src.start(now); src.stop(now + total + 0.1);
    this._trackVoice(total * 1000 + 200);
  }
  playDistantCry() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime, dur = 2.5;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.6) - 0.8;
    const osc = this.ctx.createOscillator(); osc.type = "sawtooth";
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + dur);
    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = "bandpass"; bp1.frequency.value = 700; bp1.Q.value = 5;
    const bp2 = this.ctx.createBiquadFilter();
    bp2.type = "bandpass"; bp2.frequency.value = 1150; bp2.Q.value = 6;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.35, now + 0.4);
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    osc.connect(bp1); bp1.connect(bp2); bp2.connect(env);
    env.connect(panner); panner.connect(this.convolver);
    osc.start(now); osc.stop(now + dur);
    this._trackVoice(dur * 1000 + 100);
  }
  playDrip() {
    if (!this._canPlay()) return;
    const count = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const t = this.ctx.currentTime + i * (0.7 + Math.random() * 0.8);
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = (Math.random() * 1.4) - 0.7;
      const osc = this.ctx.createOscillator(); osc.type = "sine";
      const base = 900 + Math.random() * 400;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 0.55, t + 0.08);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.45, t + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.12);
      osc.connect(env); env.connect(panner); panner.connect(this.convolver);
      osc.start(t); osc.stop(t + 0.15);
    }
  }
  playMorse() {
    if (!this._canPlay()) return;
    const pattern = [1,0,1,1,0,1,0,1,1,1,0,1];
    const unit = 0.09;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.2) - 0.6;
    let t = this.ctx.currentTime;
    pattern.forEach(p => {
      if (p === 1) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.crackleBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = "bandpass"; bp.frequency.value = 1800; bp.Q.value = 4;
        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.3, t + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0005, t + unit);
        src.connect(bp); bp.connect(env); env.connect(panner); panner.connect(this.dryGain);
        src.start(t); src.stop(t + unit + 0.02);
      }
      t += unit * 1.5;
    });
  }
  playStepBehind() {
    if (!this._canPlay()) return;
    const pan = pointer.normX > 0 ? -0.9 : 0.9;
    for (let i = 0; i < 4; i++) {
      const t = this.ctx.currentTime + i * 0.42;
      const src = this.ctx.createBufferSource();
      src.buffer = this.ambientBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 160;
      const g = this.ctx.createGain();
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      g.gain.setValueAtTime(0.7, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      src.connect(lp); lp.connect(g); g.connect(panner); panner.connect(this.dryGain);
      src.start(t); src.stop(t + 0.24);
    }
    this._trackVoice(2000);
  }
  playWoodCreak() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime, dur = 0.8 + Math.random() * 0.9;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.5) - 0.75;
    const osc = this.ctx.createOscillator(); osc.type = "sawtooth";
    const base = 180 + Math.random() * 140;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.linearRampToValueAtTime(base * 1.45, now + dur * 0.4);
    osc.frequency.linearRampToValueAtTime(base * 0.82, now + dur);
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = base * 2.1; bp.Q.value = 9.0;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.14, now + 0.12);
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    osc.connect(bp); bp.connect(env); env.connect(panner);
    panner.connect(this.dryGain); panner.connect(this.convolver);
    osc.start(now); osc.stop(now + dur + 0.03);
    this._trackVoice(dur * 1000 + 100);
  }
  playWallScratching() {
    if (!this._canPlay()) return;
    const strokes = 3 + Math.floor(Math.random() * 3);
    const pan = (Math.random() * 1.6) - 0.8;
    for (let i = 0; i < strokes; i++) {
      const t = this.ctx.currentTime + i * (0.18 + Math.random() * 0.14);
      const dur = 0.14 + Math.random() * 0.08;
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      const src = this.ctx.createBufferSource();
      src.buffer = this.crackleBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2400 + Math.random() * 900, t);
      bp.frequency.exponentialRampToValueAtTime(1100, t + dur);
      bp.Q.value = 8.0;
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.4, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      src.connect(bp); bp.connect(env); env.connect(panner);
      panner.connect(this.dryGain); panner.connect(this.convolver);
      src.start(t); src.stop(t + dur + 0.02);
    }
  }
  playTick() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.crackleBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 1900; bp.Q.value = 18;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.04);
    src.connect(bp); bp.connect(g); g.connect(this.dryGain);
    src.start(now); src.stop(now + 0.045);
  }
  playSteelChains(panOverride = null) {
    if (!this._canPlay()) return;
    const count = 8 + Math.floor(Math.random() * 6);
    const pan = panOverride !== null ? panOverride : (Math.random() * 1.6) - 0.8;
    for (let i = 0; i < count; i++) {
      const t = this.ctx.currentTime + i * (0.045 + Math.random() * 0.07);
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan + (Math.random() - 0.5) * 0.25));
      const hit = this.ctx.createBufferSource();
      hit.buffer = this.crackleBuffer;
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.6, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
      [1450, 2320, 3780, 5120].forEach((freq, idx) => {
        const bp = this.ctx.createBiquadFilter();
        bp.type = "bandpass"; bp.frequency.value = freq + Math.random() * 150;
        bp.Q.value = 55 + idx * 15;
        const g = this.ctx.createGain();
        g.gain.value = 1.4 / (idx + 1);
        hit.connect(env); env.connect(bp); bp.connect(g); g.connect(panner);
      });
      panner.connect(this.dryGain); panner.connect(this.convolver);
      hit.start(t); hit.stop(t + 0.32);
    }
  }
  playSubterraneanRumble() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime, dur = 4.2 + Math.random() * 2.0;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.4) - 0.7;
    const src1 = this.ctx.createBufferSource();
    src1.buffer = this.ambientBuffer; src1.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(36, now);
    lp.frequency.exponentialRampToValueAtTime(78, now + dur * 0.45);
    lp.frequency.exponentialRampToValueAtTime(30, now + dur);
    lp.Q.value = 3.5;
    const src2 = this.ctx.createBufferSource();
    src2.buffer = this.ambientBuffer; src2.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(115 + Math.random() * 45, now);
    bp.frequency.exponentialRampToValueAtTime(68, now + dur);
    bp.Q.value = 8.5;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.55, now + 1.1);
    env.gain.linearRampToValueAtTime(0.32, now + dur * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src1.connect(lp); lp.connect(env);
    src2.connect(bp); bp.connect(env);
    env.connect(panner); panner.connect(this.dryGain); panner.connect(this.convolver);
    src1.start(now); src1.stop(now + dur + 0.05);
    src2.start(now); src2.stop(now + dur + 0.05);
    this._trackVoice(dur * 1000 + 200);
  }
  playMetallicGroan() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime, dur = 2.6 + Math.random() * 1.4;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 1.6) - 0.8;
    const src = this.ctx.createBufferSource();
    src.buffer = this.crackleBuffer; src.loop = true;
    const bp1 = this.ctx.createBiquadFilter();
    bp1.type = "bandpass";
    const fStart = 390 + Math.random() * 180;
    bp1.frequency.setValueAtTime(fStart, now);
    bp1.frequency.exponentialRampToValueAtTime(fStart * 0.62, now + dur);
    bp1.Q.value = 28;
    const bp2 = this.ctx.createBiquadFilter();
    bp2.type = "bandpass";
    bp2.frequency.setValueAtTime(fStart * 1.62, now);
    bp2.frequency.exponentialRampToValueAtTime(fStart * 0.95, now + dur);
    bp2.Q.value = 34;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.24, now + 0.45);
    env.gain.exponentialRampToValueAtTime(0.0004, now + dur);
    src.connect(bp1); bp1.connect(env);
    src.connect(bp2); bp2.connect(env);
    env.connect(panner); panner.connect(this.convolver);
    src.start(now); src.stop(now + dur + 0.05);
    this._trackVoice(dur * 1000 + 200);
  }
  playPanicBurst() {
    if (!this.ctx || !this.enabled) return;
    this.duckForPanic();
    this.playHeartbeatPulse(1.0);
    setTimeout(() => this.playHeartbeatPulse(1.0), 480);
    setTimeout(() => {
      const r = Math.random();
      if (r < 0.4) this.playDistantCry();
      else if (r < 0.7) this.playWallScratching();
      else this.playWhisper();
    }, 170);
    setTimeout(() => this.playWoodCreak(), 620);
    setTimeout(() => this.playStepBehind(), 1200);
  }
  playFootsteps() {
    if (!this.ctx || !this.enabled) return;
    for (let i = 0; i < 4; i++) {
      const t = this.ctx.currentTime + i * 0.35;
      const src = this.ctx.createBufferSource();
      src.buffer = this.ambientBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(130, t);
      lp.frequency.exponentialRampToValueAtTime(38, t + 0.18);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.8, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      src.connect(lp); lp.connect(g);
      g.connect(this.dryGain); g.connect(this.convolver);
      src.start(t); src.stop(t + 0.24);
    }
  }
  triggerRandomAmbient() {
    if (!this._canPlay()) return;
    const pools = [
      ['shriek', 'creak', 'scratch', 'whisper'],
      ['chains', 'shriek', 'creak', 'whisper', 'step'],
      ['creak', 'scratch', 'cry', 'rumble'],
      ['drip', 'whisper', 'creak', 'scratch'],
      ['morse', 'rumble', 'shriek', 'chains'],
      ['drip', 'whisper', 'rumble', 'breathing'],
      ['rumble', 'creak', 'scratch', 'shriek'],
      ['chains', 'cry', 'rumble', 'step'],
      ['whisper', 'breathing', 'creak', 'shriek'],
      ['whisper', 'cry', 'scratch', 'rumble', 'breathing']
    ];
    const pool = pools[currentRoomIndex] || pools[0];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const fn = {
      shriek: () => this.playDistantShriek(), creak: () => this.playWoodCreak(),
      scratch: () => this.playWallScratching(), chains: () => this.playSteelChains(),
      rumble: () => (Math.random() < 0.5 ? this.playSubterraneanRumble() : this.playMetallicGroan()), whisper: () => this.playWhisper(),
      cry: () => this.playDistantCry(), drip: () => this.playDrip(),
      morse: () => this.playMorse(), step: () => this.playStepBehind(),
      breathing: () => this.playBreathing()
    }[pick];
    if (fn) fn();
  }
  startEnvironmentalScheduler() {
    if (this.scheduler) clearInterval(this.scheduler);
    this.scheduler = setInterval(() => {
      if (document.hidden) return;
      if (this.enabled && Math.random() < 0.82) this.triggerRandomAmbient();
    }, 4800);
  }
  destroy() {
    if (this.scheduler) { clearInterval(this.scheduler); this.scheduler = null; }
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }
}
const audioEngine = new DarkAmbientAudio();
const glCanvas = document.getElementById("gl-canvas");
const fxCanvas = document.getElementById("fx-canvas");
const fxCtx = fxCanvas.getContext("2d");
const gifRoomLayer = document.getElementById("gif-room-layer");
const tapeVideoWrap = document.getElementById("tape-video-wrap");
const tapeVideo = document.getElementById("tape-video");
let tapeAudioSourceNode = null;
function connectTapeVideoToAudio() {
  if (!audioEngine.ctx || !audioEngine.master || !tapeVideo || tapeAudioSourceNode) return;
  try {
    tapeAudioSourceNode = audioEngine.ctx.createMediaElementSource(tapeVideo);
    tapeAudioSourceNode.connect(audioEngine.master);
  } catch (e) {}
}
if (tapeVideo) {
  tapeVideo.addEventListener("ended", () => {
    const room0 = ROOMS[0];
    room0.tapePlaying = false;
    room0.tapeFinished = true;
    if (tapeVideoWrap) tapeVideoWrap.classList.remove("playing");
  });
}
function syncTapeVideo() {
  if (!tapeVideo || !tapeVideoWrap) return;
  const room = ROOMS[currentRoomIndex];
  const shouldPlay = room.id === 0 && room.tapePlaying && !room.tapeFinished;
  if (shouldPlay) {
    tapeVideoWrap.classList.add("playing");
    tapeVideo.muted = !audioEngine.enabled;
    connectTapeVideoToAudio();
    if (tapeVideo.paused) {
      const p = tapeVideo.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  } else {
    tapeVideoWrap.classList.remove("playing");
    if (!tapeVideo.paused) tapeVideo.pause();
  }
}
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 0, 10);
scene.add(new THREE.AmbientLight(0x222a24, 0.7));
const spotLight = new THREE.SpotLight(0xffe6bd, 2.8, 35, Math.PI * 0.22, 0.65, 1.2);
spotLight.position.set(0, 0, 10);
scene.add(spotLight);
scene.add(spotLight.target);
const roomPlaneGeo = new THREE.PlaneGeometry(16, 9);
const roomSphereGeo = new THREE.SphereGeometry(28, 64, 40);
roomSphereGeo.scale(-1, 1, 1);
const roomPlaneMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const roomMesh = new THREE.Mesh(roomPlaneGeo, roomPlaneMat);
scene.add(roomMesh);
const view25D = {
  isDragging: false,
  lon: 180,
  lat: 0,
  targetLon: 180,
  targetLat: 0,
  downLon: 180,
  downLat: 0,
  downX: 0,
  downY: 0,
  lastX: 0,
  lastY: 0,
  lastTime: 0,
  velX: 0,
  velY: 0,
  maxLonOffset: 180, 
  maxLatOffset: 68   
};
function clamp25DAngles() {
  view25D.targetLat = Math.max(-view25D.maxLatOffset, Math.min(view25D.maxLatOffset, view25D.targetLat));
}
function update25DCameraLook(timeMs, dt, camX, camY, camZ) {
  const room = ROOMS[currentRoomIndex];
  if (!room || !room.is360EditorRoom) {
    camera.position.set(camX, camY, camZ);
    camera.lookAt(camX * 0.65, camY * 0.65, 0);
    return;
  }
  if (view25D.isDragging) {
    const k = 1 - Math.pow(1 - 0.35, dt);
    view25D.lon += (view25D.targetLon - view25D.lon) * k;
    view25D.lat += (view25D.targetLat - view25D.lat) * k;
  } else {
    if (Math.abs(view25D.velX) > 0.005 || Math.abs(view25D.velY) > 0.005) {
      view25D.targetLon -= view25D.velX * 6.5 * dt;
      view25D.targetLat += view25D.velY * 5.0 * dt;
      clamp25DAngles();
      view25D.velX *= Math.pow(0.87, dt);
      view25D.velY *= Math.pow(0.87, dt);
    } else {
      view25D.targetLat += Math.sin(timeMs * 0.0012) * 0.04 * dt;
      clamp25DAngles();
    }
    const k = 1 - Math.pow(1 - 0.16, dt);
    view25D.lon += (view25D.targetLon - view25D.lon) * k;
    view25D.lat += (view25D.targetLat - view25D.lat) * k;
  }
  view25D.lat = Math.max(-view25D.maxLatOffset, Math.min(view25D.maxLatOffset, view25D.lat));
  const phi = THREE.MathUtils.degToRad(90 - view25D.lat);
  const theta = THREE.MathUtils.degToRad(view25D.lon);
  const radius = 28;
  const targetPt = new THREE.Vector3(
    camX + radius * Math.sin(phi) * Math.cos(theta),
    camY + radius * Math.cos(phi),
    camZ + radius * Math.sin(phi) * Math.sin(theta)
  );
  camera.position.set(camX, camY, camZ);
  camera.lookAt(targetPt);
}
function buildGodRaysRig() {
  const group = new THREE.Group();
  const rayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.24 },
      uColor: { value: new THREE.Color(0x9fb89d) }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      void main() {
        float fresnel = pow(abs(dot(vNormalView, vViewDir)), 1.65);
        float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
        float edgeFade = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float shimmer = 0.78 + 0.22 * sin(uTime * 0.85 + vUv.x * 14.0 + vUv.y * 5.0);
        float alpha = fresnel * along * edgeFade * shimmer * uIntensity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `
  });
  const beamGeo = new THREE.PlaneGeometry(2.6, 8.5, 1, 1);
  const beam1 = new THREE.Mesh(beamGeo, rayMat);
  beam1.position.set(3.2, 0.8, 1.35);
  beam1.rotation.z = 0.42;
  beam1.rotation.y = -0.25;
  group.add(beam1);
  const beam2 = new THREE.Mesh(beamGeo, rayMat);
  beam2.position.set(1.6, 1.4, 1.05);
  beam2.rotation.z = 0.34;
  beam2.rotation.y = -0.15;
  beam2.scale.set(0.68, 0.86, 1.0);
  group.add(beam2);
  return { group, rayMat };
}
const godRaysRig = buildGodRaysRig();
scene.add(godRaysRig.group);
function createRefractionNormalCanvas() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  const img = g.createImageData(256, 256);
  const d = img.data;
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const nx = x / 256;
      const ny = y / 256;
      const wave = Math.sin(nx * Math.PI * 10 + ny * Math.PI * 6) * 0.5 +
                   Math.cos(nx * Math.PI * 18 - ny * Math.PI * 14) * 0.5;
      const b = Math.max(0, Math.min(255, Math.floor(128 + wave * 90)));
      const idx = (y * 256 + x) * 4;
      d[idx] = b;
      d[idx + 1] = b;
      d[idx + 2] = 255;
      d[idx + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
const refractionBumpTex = createRefractionNormalCanvas();
const physicalLensMat = new THREE.MeshPhysicalMaterial({
  color: 0x8fa899,
  roughness: 0.18,
  metalness: 0.05,
  ior: 1.48,
  reflectivity: 0.85,
  bumpMap: refractionBumpTex,
  bumpScale: 0.035,
  transparent: true,
  opacity: 0.24
});
if ("transmission" in physicalLensMat) {
  physicalLensMat.transmission = 0.55;
}
const refractionLensMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 2), physicalLensMat);
refractionLensMesh.position.set(-2.6, -1.1, 1.55);
scene.add(refractionLensMesh);
const proceduralTextureCache = {};
let currentRoomIndex = 0;
let freeMode = false;
let flashlightOn = true;
const roomTextures = {};
const roomHallucinationTextures = {};
const roomImageDims = {};
const roomTickFlags = {};
const roomDarkAnchors = {};
function detectDarkSpotsForImageSource(img, roomIdx) {
  try {
    const gw = 48, gh = 27;
    const c = document.createElement("canvas");
    c.width = gw;
    c.height = gh;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, gw, gh);
    const data = g.getImageData(0, 0, gw, gh).data;
    const luma = new Float32Array(gw * gh);
    for (let i = 0; i < gw * gh; i++) {
      const r = data[i * 4] / 255;
      const gr = data[i * 4 + 1] / 255;
      const b = data[i * 4 + 2] / 255;
      luma[i] = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
    }
    const MAX_DARK_LUMA = 0.23;
    const candidates = [];
    for (let y = 3; y < gh - 3; y++) {
      for (let x = 3; x < gw - 3; x++) {
        let sum = 0;
        let count = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            sum += luma[(y + dy) * gw + (x + dx)];
            count++;
          }
        }
        const avgLuma = sum / count;
        if (avgLuma > MAX_DARK_LUMA) continue;
        const nx = (x + 0.5) / gw;
        const ny = (y + 0.5) / gh;
        candidates.push({ nx, ny, avgLuma, darkness: 1.0 - avgLuma });
      }
    }
    candidates.sort((a, b) => a.avgLuma - b.avgLuma);
    const chosen = [];
    for (let i = 0; i < candidates.length && chosen.length < 2; i++) {
      const cand = candidates[i];
      const tooClose = chosen.some(ex => Math.hypot(ex.nx - cand.nx, ex.ny - cand.ny) < 0.38);
      if (!tooClose) {
        chosen.push({
          id: chosen.length,
          nx: cand.nx,
          ny: cand.ny,
          darkness: Math.max(0.4, cand.darkness)
        });
      }
    }
    roomDarkAnchors[roomIdx] = chosen;
    if (roomIdx === currentRoomIndex) {
      applyDarkAnchorsToCornerShadows(roomIdx);
    }
  } catch (e) {}
}
function applyDarkAnchorsToCornerShadows(roomIdx) {
  if (!shadowEntity || !shadowEntity.userData || !Array.isArray(shadowEntity.userData.corners)) return;
  const detected = roomDarkAnchors[roomIdx];
  shadowEntity.userData.corners.forEach((c, idx) => {
    if (detected && detected[idx]) {
      c.anchor = detected[idx];
      c.enabled = true;
    } else {
      c.anchor = null;
      c.enabled = false;
      c.growth = 0.0;
      c.disperse = 1.0;
      c.mesh.visible = false;
    }
  });
}
const HALLUCINATION_DELAYS_MS = [60000, 75000, 105000];
const hallucinationState = {
  roomIdx: -1,
  phase: "idle", 
  nextTriggerAt: 0,
  phaseStartedAt: 0,
  holdDurationMs: 12000,
  flashSeqMs: [0, 140, 290, 460, 620],
  flashAlpha: 0,
  swappedToAlt: false,
  heartbeatTimer: null
};
function scheduleNextHallucination(roomIdx, customDelayMs = null) {
  const room = ROOMS[roomIdx];
  if (!room || !room.hallucinationFileName) {
    hallucinationState.roomIdx = -1;
    hallucinationState.phase = "idle";
    hallucinationState.nextTriggerAt = 0;
    hallucinationState.flashAlpha = 0;
    return;
  }
  const delay = customDelayMs !== null
    ? customDelayMs
    : HALLUCINATION_DELAYS_MS[Math.floor(Math.random() * HALLUCINATION_DELAYS_MS.length)];
  hallucinationState.roomIdx = roomIdx;
  hallucinationState.phase = "idle";
  hallucinationState.nextTriggerAt = performance.now() + delay;
  hallucinationState.flashAlpha = 0;
}
function stopHallucinationHeartbeat() {
  if (hallucinationState.heartbeatTimer) {
    clearInterval(hallucinationState.heartbeatTimer);
    hallucinationState.heartbeatTimer = null;
  }
}
function startHallucinationHeartbeat() {
  stopHallucinationHeartbeat();
  if (audioEngine.enabled) audioEngine.playHeartbeatPulse(1.0);
  hallucinationState.heartbeatTimer = setInterval(() => {
    if (document.hidden || hallucinationState.phase === "idle") {
      stopHallucinationHeartbeat();
      return;
    }
    if (audioEngine.enabled) audioEngine.playHeartbeatPulse(1.0);
  }, 540); 
}
function triggerHallucinationNow(now = performance.now()) {
  const room = ROOMS[currentRoomIndex];
  if (!room || !room.hallucinationFileName) return;
  if (hallucinationState.phase !== "idle") return;
  const flashCount = Math.random() < 0.5 ? 2 : 3;
  hallucinationState.roomIdx = currentRoomIndex;
  hallucinationState.phase = "flash_in";
  hallucinationState.phaseStartedAt = now;
  hallucinationState.holdDurationMs = 10000 + Math.floor(Math.random() * 5001); 
  hallucinationState.flashSeqMs = flashCount === 2 ? [0, 150, 320, 490] : [0, 130, 270, 420, 580, 740];
  startHallucinationHeartbeat();
  if (audioEngine.enabled) audioEngine.playWhisper();
}
function createHallucinationFallbackTexture(room) {
  const base = roomTextures[room.id] || proceduralTextureCache[room.id];
  const c = document.createElement("canvas");
  c.width = 1600;
  c.height = 900;
  const g = c.getContext("2d");
  if (base && base.image) {
    try { g.drawImage(base.image, 0, 0, 1600, 900); } catch (e) {}
  } else {
    g.fillStyle = "#111310";
    g.fillRect(0, 0, 1600, 900);
  }
  const bx = 680, by = 690;
  const vig = g.createRadialGradient(bx, by, 20, bx, by, 280);
  vig.addColorStop(0, "rgba(65, 10, 8, 0.42)");
  vig.addColorStop(1, "rgba(0, 0, 0, 0)");
  g.fillStyle = vig;
  g.fillRect(bx - 280, by - 280, 560, 560);
  g.fillStyle = "#3c2a1d";
  g.beginPath(); g.ellipse(bx, by + 25, 58, 72, 0.08, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(bx - 6, by - 62, 46, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(bx - 42, by - 96, 17, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(bx + 30, by - 94, 17, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(bx - 56, by + 18, 22, 34, 0.5, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(bx + 54, by + 22, 22, 34, -0.45, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(bx - 36, by + 84, 24, 30, -0.3, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(bx + 42, by + 82, 24, 30, 0.35, 0, Math.PI * 2); g.fill();
  g.fillStyle = "rgba(115, 10, 10, 0.86)";
  g.beginPath(); g.ellipse(bx - 4, by - 36, 26, 20, 0.1, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(bx + 4, by + 12, 32, 36, -0.1, 0, Math.PI * 2); g.fill();
  g.fillStyle = "#060505";
  g.beginPath(); g.arc(bx - 20, by - 66, 7, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(bx + 10, by - 64, 7, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
function updateHallucinationSystem(time) {
  const room = ROOMS[currentRoomIndex];
  if (!room || !room.hallucinationFileName || transition.active) {
    hallucinationState.flashAlpha = 0;
    return;
  }
  if (hallucinationState.roomIdx !== currentRoomIndex) {
    scheduleNextHallucination(currentRoomIndex);
    return;
  }
  const seq = hallucinationState.flashSeqMs;
  const totalFlashDur = seq[seq.length - 1] + 130;
  if (hallucinationState.phase === "idle") {
    hallucinationState.flashAlpha = 0;
    if (hallucinationState.nextTriggerAt > 0 && time >= hallucinationState.nextTriggerAt) {
      triggerHallucinationNow(time);
    }
  } else if (hallucinationState.phase === "flash_in") {
    const elapsed = time - hallucinationState.phaseStartedAt;
    let activePulse = 0;
    for (let i = 0; i < seq.length; i += 2) {
      const start = seq[i];
      const end = (seq[i + 1] || start + 120) + 50;
      if (elapsed >= start && elapsed <= end) {
        activePulse = 1;
        break;
      }
    }
    hallucinationState.flashAlpha = activePulse ? 0.92 : 0.0;
    if (elapsed >= (seq[2] || 260) && !hallucinationState.swappedToAlt) {
      hallucinationState.swappedToAlt = true;
      applyRoomTexture(currentRoomIndex, true);
    }
    if (elapsed >= totalFlashDur) {
      hallucinationState.phase = "active";
      hallucinationState.phaseStartedAt = time;
      hallucinationState.flashAlpha = 0;
      applyRoomTexture(currentRoomIndex, true);
    }
  } else if (hallucinationState.phase === "active") {
    hallucinationState.flashAlpha = 0;
    if (time - hallucinationState.phaseStartedAt >= hallucinationState.holdDurationMs) {
      const flashCount = Math.random() < 0.5 ? 2 : 3;
      hallucinationState.phase = "flash_out";
      hallucinationState.phaseStartedAt = time;
      hallucinationState.flashSeqMs = flashCount === 2 ? [0, 150, 320, 490] : [0, 130, 270, 420, 580, 740];
    }
  } else if (hallucinationState.phase === "flash_out") {
    const elapsed = time - hallucinationState.phaseStartedAt;
    let activePulse = 0;
    for (let i = 0; i < seq.length; i += 2) {
      const start = seq[i];
      const end = (seq[i + 1] || start + 120) + 50;
      if (elapsed >= start && elapsed <= end) {
        activePulse = 1;
        break;
      }
    }
    hallucinationState.flashAlpha = activePulse ? 0.92 : 0.0;
    if (elapsed >= (seq[2] || 260) && hallucinationState.swappedToAlt) {
      hallucinationState.swappedToAlt = false;
      applyRoomTexture(currentRoomIndex, false);
    }
    if (elapsed >= totalFlashDur) {
      hallucinationState.flashAlpha = 0;
      hallucinationState.swappedToAlt = false;
      applyRoomTexture(currentRoomIndex, false);
      stopHallucinationHeartbeat();
      scheduleNextHallucination(currentRoomIndex);
    }
  }
}
const pointer = {
  x: window.innerWidth * 0.5, y: window.innerHeight * 0.5,
  targetX: window.innerWidth * 0.5, targetY: window.innerHeight * 0.5,
  normX: 0, normY: 0
};
const transition = { active: false, phase: "none", progress: 0, targetRoom: 0, focusX: 0.5, focusY: 0.5 };
const entityState = { visible: false, opacity: 0, targetOpacity: 0, evading: false, timer: 0, spot: { x: 0.59, y: 0.52, scale: 1.0 } };
const layout = { planeW: 16, planeH: 9, viewW: 16, viewH: 9 };
const PANIC_CHANCE_PER_CLICK = 0.055;
const PANIC_COOLDOWN_MS      = 26000;
const PANIC_DURATION_MS      = 6800;
const panicState = {
  active: false, startedAt: 0, duration: PANIC_DURATION_MS,
  lastTriggeredAt: -PANIC_COOLDOWN_MS, intensity: 0, dread: 0
};
const ENDINGS = {
  loop: {
    id: "loop",
    btnId: "btn-ending-loop",
    tag: "КОНЦОВКА I // ЗАМКНУТЫЙ КРУГ ПАМЯТИ",
    subtitle: "Вы сами оставили эти следы, пытаясь забыть ту ночь",
    text: "Мокрые тапочки у порога, царапины на штукатурке и голос на плёнке принадлежат вам. Вы уже пытались сбежать из этого дома раньше — и сами спрятали ключи, чтобы не встретиться с тем, что сделали. Дверь щёлкает, но за ней снова тянется знакомый сырой коридор, а счётчик попыток начинает тикать заново."
  },
  archive: {
    id: "archive",
    btnId: "btn-ending-archive",
    tag: "КОНЦОВКА II // АРХИВ НАБЛЮДЕНИЯ",
    subtitle: "Особняк не держит вас — он записывает каждый ваш срыв",
    text: "Каждая вспышка паники, каждый взгляд в темноту и каждый открытый тайник фиксировались стенами. Вы понимаете, что особняк работает как жуткий архив-установка, где комнаты считывают человеческий страх. Выход не выводит на улицу: вы остаётесь внутри системы — уже не жертвой, а новым наблюдателем за следующим вошедшим."
  },
  break: {
    id: "break",
    btnId: "btn-ending-break",
    tag: "КОНЦОВКА III // ПРОБУЖДЕНИЕ В ТРЕВОГЕ",
    subtitle: "Вы вырвались наверх, но эхо дома осталось с вами",
    text: "Пройдя сквозь сырой подвал и ловушки памяти, вы выталкиваете тяжёлый засов наружу. Холодный воздух бьёт в лицо, особняк остаётся позади — но в тишине по-прежнему слышится глухой пульс, скрип половиц и чьё-то дыхание за спиной. Полного покоя больше не будет."
  }
};
let unlockedEndings = [];
let selectedEndingId = "loop";
let panicEpisodesCount = 0;
let basementDescendedOnce = false;
function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      solved: ROOMS.map(r => r.solved),
      solvedOnce: ROOMS.map(r => Boolean(r.solvedOnce)),
      currentRoom: currentRoomIndex,
      freeMode, flashlightOn,
      unlockedEndings,
      selectedEndingId,
      panicEpisodesCount,
      basementDescendedOnce,
      collectedItemIds,
      appliedItemIds
    }));
  } catch (e) {}
}
function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.solved)) data.solved.forEach((s, i) => { if (ROOMS[i]) ROOMS[i].solved = Boolean(s); });
    if (Array.isArray(data.solvedOnce)) data.solvedOnce.forEach((s, i) => { if (ROOMS[i]) ROOMS[i].solvedOnce = Boolean(s); });
    if (typeof data.currentRoom === "number" && data.currentRoom >= 0 && data.currentRoom < ROOMS.length) currentRoomIndex = data.currentRoom;
    if (typeof data.freeMode === "boolean") freeMode = data.freeMode;
    if (typeof data.flashlightOn === "boolean") flashlightOn = data.flashlightOn;
    if (Array.isArray(data.unlockedEndings)) unlockedEndings = data.unlockedEndings.filter(id => Boolean(ENDINGS[id]));
    if (typeof data.selectedEndingId === "string" && ENDINGS[data.selectedEndingId]) selectedEndingId = data.selectedEndingId;
    if (typeof data.panicEpisodesCount === "number") panicEpisodesCount = data.panicEpisodesCount;
    if (typeof data.basementDescendedOnce === "boolean") basementDescendedOnce = data.basementDescendedOnce;
    if (Array.isArray(data.collectedItemIds)) collectedItemIds = data.collectedItemIds.filter(id => ROOM_COLLECTIBLE_ITEMS.some(it => it.id === id));
    if (Array.isArray(data.appliedItemIds)) appliedItemIds = data.appliedItemIds.filter(id => collectedItemIds.includes(id));
  } catch (e) {}
}
function inferEndingFromRun() {
  if (panicEpisodesCount === 0) return "break";
  if (panicEpisodesCount >= 2) return "archive";
  return "loop";
}
function renderEndingModal(endingId = null) {
  const chosenId = endingId && ENDINGS[endingId] ? endingId : selectedEndingId;
  selectedEndingId = chosenId;
  const info = ENDINGS[chosenId];
  if (!unlockedEndings.includes(chosenId)) {
    unlockedEndings.push(chosenId);
  }
  saveProgress();
  const tagEl = document.getElementById("final-ending-tag");
  const subEl = document.getElementById("ending-subtitle");
  const narEl = document.getElementById("ending-narrative");
  const stEl  = document.getElementById("endings-unlocked-status");
  if (tagEl) tagEl.textContent = info.tag;
  if (subEl) subEl.textContent = info.subtitle;
  if (narEl) narEl.textContent = info.text;
  if (stEl)  stEl.textContent = `Открыто концовок: ${unlockedEndings.length} / 3 (вспышек паники за прохождение: ${panicEpisodesCount})`;
  Object.values(ENDINGS).forEach(item => {
    const b = document.getElementById(item.btnId);
    if (!b) return;
    const isSel = item.id === chosenId;
    const isUnl = unlockedEndings.includes(item.id);
    b.classList.toggle("active", isSel);
    b.textContent = `${item.id === "loop" ? "I. ПЕТЛЯ ВИНЫ" : item.id === "archive" ? "II. АРХИВ / ЭКСПОНАТ" : "III. ПРОБУЖДЕНИЕ"}${isUnl ? " ✓" : ""}`;
  });
}
function openFinalModalWithSmartDefault() {
  const inferred = inferEndingFromRun();
  renderEndingModal(inferred);
  openModalEl(document.getElementById("final-modal"));
}
function resetProgress() {
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
}
let flashlightSprite = null;
let flashlightSpriteRad = 0;
function ensureFlashlightSprite() {
  const rad = Math.min(window.innerWidth, window.innerHeight) * FLASHLIGHT_RATIO;
  if (flashlightSprite && Math.abs(rad - flashlightSpriteRad) < 0.5) return;
  flashlightSpriteRad = rad;
  const size = Math.ceil(rad * 2);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(rad, rad, rad * 0.08, rad, rad, rad);
  grad.addColorStop(0, "rgba(0, 0, 0, 1)");
  grad.addColorStop(0.48, "rgba(0, 0, 0, 0.55)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  flashlightSprite = c;
}
function projectRoomNormToScreen(nx, ny, w, h) {
  const room = ROOMS[currentRoomIndex];
  if (!room || !room.is360EditorRoom) {
    const t = getOverlayTransform(w, h);
    return {
      x: t.offsetX + nx * t.scaleX,
      y: t.offsetY + ny * t.scaleY
    };
  }
  const yawRad = (0.5 - nx) * THREE.MathUtils.degToRad(270);
  const pitchRad = (0.5 - ny) * THREE.MathUtils.degToRad(95);
  const r = 18.0;
  const dirX = -Math.cos(pitchRad) * Math.cos(yawRad);
  const dirY = Math.sin(pitchRad);
  const dirZ = -Math.cos(pitchRad) * Math.sin(yawRad);
  const worldPt = new THREE.Vector3(
    roomMesh.position.x + dirX * r,
    roomMesh.position.y + dirY * r,
    roomMesh.position.z + dirZ * r
  );
  worldPt.project(camera);
  if (worldPt.z > 1) {
    return { x: -9999, y: -9999 };
  }
  return {
    x: (worldPt.x * 0.5 + 0.5) * w,
    y: (-worldPt.y * 0.5 + 0.5) * h
  };
}
function getOverlayTransform(w, h) {
  const scaleX = (layout.planeW / layout.viewW) * w;
  const scaleY = (layout.planeH / layout.viewH) * h;
  return {
    scaleX, scaleY,
    offsetX: (w - scaleX) * 0.5 - pointer.normX * 16,
    offsetY: (h - scaleY) * 0.5 - pointer.normY * 11
  };
}
function resizeAll() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  fxCanvas.width  = Math.floor(window.innerWidth * dpr);
  fxCanvas.height = Math.floor(window.innerHeight * dpr);
  fxCanvas.style.width  = window.innerWidth + "px";
  fxCanvas.style.height = window.innerHeight + "px";
  fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ensureFlashlightSprite();
  }
window.addEventListener("resize", resizeAll);
resizeAll();
function createTextureFromImageSource(img, roomIdx) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return false;
  const tex = new THREE.Texture(img);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false; tex.needsUpdate = true;
  if (roomTextures[roomIdx] && roomTextures[roomIdx] !== proceduralTextureCache[roomIdx]) roomTextures[roomIdx].dispose();
  roomTextures[roomIdx] = tex;
  roomImageDims[roomIdx] = { w, h };
  detectDarkSpotsForImageSource(img, roomIdx);
  if (roomIdx === currentRoomIndex) applyRoomTexture(roomIdx);
  return true;
}
function drawFallbackHint(g, room) {
  if (room.isProceduralRoom) return;
  const hints = {
    0: { text: "F = 442 Hz", x: 0.14, y: 0.36, size: 32, rot: -0.05, sub: "несущая частота плёнки" },
    1: { text: "I · IV · VII · IX", x: 0.68, y: 0.34, size: 26, rot: 0.04, sub: "порядок дисков" },
    2: { text: "Л: 6 кг  =  П: 6 кг", x: 0.48, y: 0.60, size: 26, rot: -0.03, sub: "уравновесить чаши" },
    3: { text: "A = 3  ·  B = 1", x: 0.50, y: 0.42, size: 28, rot: 0.02, sub: "пропорция дозатора" },
    4: { text: "R · R · R · L · L", x: 0.82, y: 0.42, size: 24, rot: 0.06, sub: "обороты штурвала" },
    5: { text: "НЕ СМОТРИ", x: 0.72, y: 0.52, size: 30, rot: -0.02, sub: "выцарапано над водой" },
    6: { text: "618", x: 0.44, y: 0.76, size: 36, rot: -0.04, sub: "процарапано в золе" },
    7: { text: "I - III - IX - X", x: 0.40, y: 0.72, size: 28, rot: 0.0, sub: "выбито на плите пола" },
    8: { text: "9 / 4", x: 0.62, y: 0.14, size: 28, rot: 0.03, sub: "в проломе потолка" }
  };
  const h = hints[room.id];
  if (!h) return;
  g.save();
  g.translate(h.x * 1280, h.y * 720);
  g.rotate(h.rot);
  g.font = `bold ${h.size}px 'Courier New', monospace`;
  g.fillStyle = "rgba(10, 8, 7, 0.85)";
  g.fillText(h.text, 2, 2);
  g.fillStyle = "rgba(210, 195, 170, 0.55)";
  g.fillText(h.text, 0, 0);
  g.font = `italic 13px 'Courier New', monospace`;
  g.fillStyle = "rgba(160, 148, 130, 0.45)";
  g.fillText(h.sub, 0, h.size * 0.9);
  g.restore();
}
function createProceduralTexture(room) {
  const c = document.createElement("canvas");
  c.width = 1280; c.height = 720;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(640, 320, 40, 640, 360, 780);
  grad.addColorStop(0, room.palette.wall);
  grad.addColorStop(1, "#020302");
  g.fillStyle = grad; g.fillRect(0, 0, 1280, 720);
  const px = 1280 * room.portal.x, py = 720 * room.portal.y;
  g.strokeStyle = "rgba(120, 138, 115, 0.18)"; g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(px - 110, py - 150);
  g.moveTo(1280, 0); g.lineTo(px + 110, py - 150);
  g.moveTo(0, 720); g.lineTo(px - 110, py + 150);
  g.moveTo(1280, 720); g.lineTo(px + 110, py + 150);
  g.stroke();
  g.fillStyle = "#010201";
  g.fillRect(px - 110, py - 150, 220, 300);
  if (room.id === 0) {
    const sx = 1280 * 0.25, sy = 720 * 0.72;
    g.fillStyle = "rgba(8, 12, 10, 0.75)";
    g.beginPath(); g.ellipse(sx, sy + 14, 58, 22, 0.08, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#3a3632";
    g.beginPath(); g.ellipse(sx - 18, sy, 14, 28, -0.18, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(sx + 18, sy + 4, 14, 28, 0.14, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "#1e1c1a"; g.lineWidth = 2;
    g.stroke();
  }
  for (let i = 0; i < 50; i++) {
    const mx = Math.random() * 1280, my = Math.random() * 720, mr = 30 + Math.random() * 100;
    const mg = g.createRadialGradient(mx, my, 4, mx, my, mr);
    mg.addColorStop(0, i % 3 === 0 ? "rgba(65, 22, 14, 0.32)" : "rgba(10, 14, 10, 0.5)");
    mg.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = mg; g.beginPath(); g.arc(mx, my, mr, 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false; tex.needsUpdate = true;
  return tex;
}
const editor360ActiveObjects = [];
function uvToSpherePos360(u, v, radius = 25.5) {
  const phi = v * Math.PI;
  const theta = u * Math.PI * 2;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
     radius * Math.cos(phi),
     radius * Math.sin(phi) * Math.sin(theta)
  );
}
function clearEditor360Objects() {
  while (editor360ActiveObjects.length > 0) {
    const item = editor360ActiveObjects.pop();
    if (item.video) {
      try { item.video.pause(); item.video.removeAttribute("src"); item.video.load(); } catch (e) {}
    }
    if (item.mat && item.mat.map) {
      try { item.mat.map.dispose(); } catch (e) {}
    }
    if (item.mat) {
      try { item.mat.dispose(); } catch (e) {}
    }
    if (item.holder) scene.remove(item.holder);
  }
}
function mountEditor360ObjectsForRoom(room) {
  clearEditor360Objects();
  if (!room || !room.is360EditorRoom) return;
  if (room.startCamera) {
    view25D.lon = view25D.targetLon = room.startCamera.lon;
    view25D.lat = view25D.targetLat = room.startCamera.lat;
    view25D.velX = 0;
    view25D.velY = 0;
  }
  const list = Array.isArray(room.editorInteractives) ? room.editorInteractives : [];
  const radiusScale = 25.5 / 460;
  list.forEach(cfg => {
    const holder = new THREE.Group();
    holder.position.copy(uvToSpherePos360(cfg.position.u, cfg.position.v, 25.5));
    holder.lookAt(0, 0, 0);
    holder.rotateZ(THREE.MathUtils.degToRad(cfg.rotationDeg || 0));
    const s = (cfg.scale || 1) * radiusScale;
    holder.scale.set(s, s, 1);
    scene.add(holder);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      blending: cfg.additiveBlend ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      opacity: 0
    });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.size.width, cfg.size.height),
      mat
    );
    holder.add(mesh);
    let video = null;
    if (cfg.type === "video" && cfg.src) {
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.loop = Boolean(cfg.loop);
      video.preload = "auto";
      video.crossOrigin = "anonymous";
      let triedFallback = false;
      video.addEventListener("error", () => {
        if (!triedFallback && cfg.fallbackSrc) {
          triedFallback = true;
          video.src = cfg.fallbackSrc;
          if (cfg.loop) video.play().catch(() => {});
        }
      });
      video.addEventListener("ended", () => {
        if (!cfg.loop) mat.opacity = 0;
      });
      (window.resolveDecryptedAssetUrl ? window.resolveDecryptedAssetUrl(cfg.src) : Promise.resolve(cfg.src)).then(u => { video.src = u; if (cfg.loop) { mat.opacity = 1; video.play().catch(() => {}); } });
      const vTex = new THREE.VideoTexture(video);
      vTex.minFilter = THREE.LinearFilter;
      vTex.magFilter = THREE.LinearFilter;
      vTex.generateMipmaps = false;
      mat.map = vTex;
      if (cfg.loop) {
        mat.opacity = 1;
        const p = video.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    }
    editor360ActiveObjects.push({ cfg, holder, mat, mesh, video });
  });
}
function applyRoomTexture(idx, useHallucination = false) {
  const room = ROOMS[idx];
  applyDarkAnchorsToCornerShadows(idx);
  const targetGeo = room.is360EditorRoom ? roomSphereGeo : roomPlaneGeo;
  if (roomMesh.geometry !== targetGeo) {
    roomMesh.geometry = targetGeo;
  }
  const desiredFov = room.is360EditorRoom ? 75 : 42;
  if (!psychoState.active && Math.abs(camera.fov - desiredFov) > 0.1) {
    camera.fov = desiredFov;
    camera.updateProjectionMatrix();
  }
  psychoState.baseFov = desiredFov;
  if (!useHallucination) mountEditor360ObjectsForRoom(room);
  if (room.isAnimatedGif && gifRoomLayer) {
    if (gifRoomLayer.getAttribute("src") !== room.fileName) {
      (window.resolveDecryptedAssetUrl ? window.resolveDecryptedAssetUrl(room.fileName) : Promise.resolve(room.fileName)).then(u => { gifRoomLayer.src = u; });
    }
    gifRoomLayer.classList.add("visible");
  } else if (gifRoomLayer) {
    gifRoomLayer.classList.remove("visible");
  }
  if (useHallucination && room.hallucinationFileName) {
    if (!roomHallucinationTextures[idx]) {
      roomHallucinationTextures[idx] = createHallucinationFallbackTexture(room);
    }
    roomPlaneMat.map = roomHallucinationTextures[idx];
  } else if (roomTextures[idx]) {
    roomPlaneMat.map = roomTextures[idx];
  } else {
    if (!proceduralTextureCache[idx]) proceduralTextureCache[idx] = createProceduralTexture(room);
    roomPlaneMat.map = proceduralTextureCache[idx];
  }
  roomPlaneMat.needsUpdate = true;
}
function tryAutoLoadImages() {
  ROOMS.forEach((room, idx) => {
    const img = new Image();
    img.onload = () => {
      createTextureFromImageSource(img, idx);
      if (room.hallucinationFileName && (!roomHallucinationTextures[idx] || !roomHallucinationTextures[idx]._fromRealFile)) {
        roomHallucinationTextures[idx] = createHallucinationFallbackTexture(room);
      }
    };
    img.onerror = () => {
      if (room.fallbackFileName && img.getAttribute("data-fallback") !== "1") {
        img.setAttribute("data-fallback", "1");
        img.src = room.fallbackFileName;
        return;
      }
      if (idx === currentRoomIndex) applyRoomTexture(idx);
    };
    (window.resolveDecryptedAssetUrl ? window.resolveDecryptedAssetUrl(room.fileName) : Promise.resolve(room.fileName)).then(u => { img.src = u; });
    if (room.hallucinationFileName) {
      const hImg = new Image();
      hImg.onload = () => {
        const w = hImg.naturalWidth || hImg.width;
        const h = hImg.naturalHeight || hImg.height;
        if (!w || !h) return;
        const tex = new THREE.Texture(hImg);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        tex._fromRealFile = true;
        if (roomHallucinationTextures[idx]) roomHallucinationTextures[idx].dispose();
        roomHallucinationTextures[idx] = tex;
        if (idx === currentRoomIndex && (hallucinationState.phase === "active" || hallucinationState.swappedToAlt)) {
          applyRoomTexture(idx, true);
        }
      };
      (window.resolveDecryptedAssetUrl ? window.resolveDecryptedAssetUrl(room.hallucinationFileName) : Promise.resolve(room.hallucinationFileName)).then(u => { hImg.src = u; });
    }
  });
}
const DARK_POCKET_DEFAULTS = [
  { id: 0, nx: 0.35, ny: 0.50, darkness: 0.8 },
  { id: 1, nx: 0.68, ny: 0.52, darkness: 0.75 }
];
const SECTOR10_WORLD_SHADOWS = [
  { id: 0, lon: 146, lat: 2,  scale: 1.55 }, 
  { id: 1, lon: 215, lat: -4, scale: 1.35 }  
];
function createThickeningDarknessMesh(anchor) {
  const uniforms = {
    uTime: { value: 0 },
    uThickness: { value: 0.0 },   
    uDisperse: { value: 0.0 },    
    uSeed: { value: anchor.id * 31.4 + Math.random() * 12.0 }
  };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uThickness;
      uniform float uDisperse;
      uniform float uSeed;
      varying vec2 vUv;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.04;
          a *= 0.5;
        }
        return v;
      }
      void main() {
        float t = uTime + uSeed;
        // Медленное «дыхание» сгустка тьмы
        float breath = 1.0 + sin(t * 1.15) * 0.08 + cos(t * 0.65) * 0.05;
        vec2 drift = vec2(sin(t * 0.55) * 0.035, cos(t * 0.48) * 0.03);
        // Клубящийся дым внутри тёмного участка
        vec2 q = vec2(
          fbm(vUv * 3.6 + vec2(t * 0.16, -t * 0.22)),
          fbm(vUv * 3.6 + vec2(-t * 0.19, t * 0.15) + vec2(4.2, 7.3))
        );
        vec2 r = vec2(
          fbm(vUv * 6.4 + 2.1 * q + vec2(1.4, 6.2) + vec2(t * 0.21, -t * 0.26)),
          fbm(vUv * 6.4 + 2.1 * q + vec2(8.1, 3.1) + vec2(-t * 0.18, t * 0.23))
        );
        vec2 center = vec2(0.5, 0.52) + drift;
        vec2 p = vUv + (r - 0.5) * (0.11 + uDisperse * 0.18);
        float thick = smoothstep(0.0, 1.0, uThickness);
        // Мягкое, органическое облако сгущающейся тьмы (без каких-либо щупалец!)
        vec2 rad = vec2(0.24 + thick * 0.14, 0.30 + thick * 0.16) * breath;
        float dist = length((p - center) / rad);
        float cloudBase = smoothstep(1.35, 0.12, dist);
        // Внутренний неясный силуэт в самой глубине темноты — чуть темнее и плотнее, едва шевелится
        vec2 innerShift = vec2(sin(t * 0.85) * 0.03, cos(t * 0.7) * 0.02);
        float innerCore = smoothstep(0.62, 0.05, length((p - (center + innerShift)) / vec2(0.14, 0.24)));
        float smokeTex = fbm(vUv * 5.2 + r * 2.0 - vec2(0.0, t * 0.28));
        float wisps    = fbm(vUv * 10.5 - q * 2.2 + vec2(t * 0.12, -t * 0.32));
        float density = cloudBase * (0.58 + smokeTex * 0.68) + innerCore * 0.42 + (wisps - 0.5) * 0.22 * cloudBase;
        density -= uDisperse * (0.65 + (1.0 - wisps) * 0.55);
        float alpha = smoothstep(0.18, 0.74, density) * smoothstep(0.02, 0.25, uThickness) * (1.0 - uDisperse * 0.94);
        // Глубокий бархатный мрак с едва заметной дымчатой кромкой
        vec3 edgeSmoke = vec3(0.055, 0.065, 0.058);
        vec3 deepVoid  = vec3(0.004, 0.006, 0.005);
        vec3 col = mix(edgeSmoke, deepVoid, smoothstep(0.20, 0.68, density));
        // Едва уловимый призрачный отблеск в глубине тьмы (появляется редко, на долю секунды, когда тьма сгустилась)
        float glintCycle = pow(max(0.0, sin(t * 0.62) * sin(t * 1.47)), 8.0);
        vec2 gPos1 = center + innerShift + vec2(-0.022, 0.065);
        vec2 gPos2 = center + innerShift + vec2( 0.022, 0.062);
        float glint = exp(-dot((p - gPos1) / vec2(0.009, 0.005), (p - gPos1) / vec2(0.009, 0.005)) * 3.2)
                    + exp(-dot((p - gPos2) / vec2(0.009, 0.005), (p - gPos2) / vec2(0.009, 0.005)) * 3.2);
        float glintVis = smoothstep(0.68, 0.96, thick) * glintCycle * (1.0 - smoothstep(0.0, 0.25, uDisperse));
        col += vec3(0.72, 0.68, 0.58) * glint * glintVis * 0.65;
        float edgeMask = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x)
                       * smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
        gl_FragColor = vec4(col, clamp(alpha * edgeMask, 0.0, 0.95));
      }
    `
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 5.6), mat);
  return { anchor, mesh, mat, uniforms, growth: 0.0, disperse: 0.0, lastSoundAt: 0 };
}
function build3DShadowEntity() {
  const group = new THREE.Group();
  const corners = DARK_POCKET_DEFAULTS.map(anc => {
    const item = createThickeningDarknessMesh(anc);
    group.add(item.mesh);
    return item;
  });
  group.userData = {
    corners,
    totalTerror: 0.0,
    lastHorrorPulseAt: 0
  };
  return group;
}
const shadowEntity = build3DShadowEntity();
scene.add(shadowEntity);
const dustParticles = Array.from({ length: 80 }, () => ({
  x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.9,
  vx: (Math.random() - 0.5) * 0.00025, vy: -0.00015 - Math.random() * 0.00035,
  size: 1.0 + Math.random() * 2.3
}));
let lastFrameTime = performance.now();
function updateWorldPlaneLayout() {
  const room = ROOMS[currentRoomIndex];
  const dist = Math.max(1, camera.position.z);
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const viewH = 2 * Math.tan(vFov / 2) * dist;
  const viewW = viewH * camera.aspect;
  if (room && room.is360EditorRoom) {
    roomMesh.scale.set(1, 1, 1);
    layout.planeW = viewW * 1.12;
    layout.planeH = viewH * 1.12;
    layout.viewW = viewW;
    layout.viewH = viewH;
    return layout;
  }
  const dims = roomImageDims[currentRoomIndex] || { w: 16, h: 9 };
  const imgAspect = dims.w / dims.h;
  const viewAspect = viewW / viewH;
  let planeW, planeH;
  if (viewAspect > imgAspect) { planeW = viewW * 1.06; planeH = planeW / imgAspect; }
  else { planeH = viewH * 1.06; planeW = planeH * imgAspect; }
  roomMesh.scale.set(planeW / 16, planeH / 9, 1);
  layout.planeW = planeW;
  layout.planeH = planeH;
  layout.viewW = viewW;
  layout.viewH = viewH;
  return layout;
}
const cornerFogCanvas = document.getElementById("corner-fog-canvas");
const cornerFogCtx = cornerFogCanvas ? cornerFogCanvas.getContext("2d") : null;
const CORNER_ANCHORS = [
  { name: "TL", x: 0.0, y: 0.0 },
  { name: "TR", x: 1.0, y: 0.0 },
  { name: "BL", x: 0.0, y: 1.0 },
  { name: "BR", x: 1.0, y: 1.0 }
];
const cornerFogPlumes = CORNER_ANCHORS.map((anc, idx) => ({
  id: idx,
  anchorX: anc.x,
  anchorY: anc.y,
  state: "dormant", 
  stateStartedAt: performance.now() + (idx === 2 ? 1200 : (4500 + idx * 5500)),
  stateDurMs: 6000,
  density: 0.0,
  targetDensity: 0.55,
  reach: 0.25,
  driftAngle: Math.atan2(0.5 - anc.y, 0.5 - anc.x),
  wobblePhase: Math.random() * Math.PI * 2
}));
function resizeCornerFog() {
  if (!cornerFogCanvas || !cornerFogCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cornerFogCanvas.width = Math.floor(window.innerWidth * dpr);
  cornerFogCanvas.height = Math.floor(window.innerHeight * dpr);
  cornerFogCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeCornerFog);
resizeCornerFog();
function updateAndRenderCornerFog(now) {
  if (!cornerFogCanvas || !cornerFogCtx) return;
  const introEl = document.getElementById("intro-screen");
  const preloaderEl = document.getElementById("preloader-screen");
  const preloaderOpen = preloaderEl && !preloaderEl.classList.contains("done");
  const introOpen = introEl && !introEl.classList.contains("hidden");
  if (preloaderOpen || introOpen || chamberCutscenePlaying) {
    cornerFogCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const tSec = now * 0.001;
  cornerFogCtx.clearRect(0, 0, w, h);
  for (let i = 0; i < cornerFogPlumes.length; i++) {
    const p = cornerFogPlumes[i];
    const elapsed = now - p.stateStartedAt;
    if (p.state === "dormant") {
      p.density = 0;
      if (now >= p.stateStartedAt) {
        p.state = "creep_in";
        p.stateStartedAt = now;
        p.stateDurMs = 9500 + Math.floor(Math.random() * 6500);
        p.targetDensity = 0.28 + Math.random() * 0.24;
      }
    } else if (p.state === "creep_in") {
      const k = Math.min(1, Math.max(0, elapsed / p.stateDurMs));
      const ease = k * k * (3 - 2 * k);
      p.density = p.targetDensity * ease;
      p.reach = 0.08 + ease * 0.34;
      if (k >= 1) {
        p.state = "hold";
        p.stateStartedAt = now;
        p.stateDurMs = 6000 + Math.floor(Math.random() * 6000);
      }
    } else if (p.state === "hold") {
      p.density = p.targetDensity * (0.94 + 0.06 * Math.sin(tSec * 0.65 + p.wobblePhase));
      if (now >= p.stateStartedAt + p.stateDurMs) {
        p.state = "dissolve";
        p.stateStartedAt = now;
        p.stateDurMs = 11000 + Math.floor(Math.random() * 8000);
      }
    } else if (p.state === "dissolve") {
      const k = Math.min(1, Math.max(0, elapsed / p.stateDurMs));
      const easeOut = 1 - Math.pow(1 - k, 2.6);
      p.density = p.targetDensity * (1 - easeOut);
      p.reach = 0.42 * (1 - easeOut * 0.65);
      if (k >= 1) {
        p.density = 0;
        p.state = "dormant";
        p.stateStartedAt = now + 16000 + Math.floor(Math.random() * 16000);
      }
    }
    if (p.density <= 0.004) continue;
    const fromRight = p.anchorX > 0.5;
    const fromBottom = p.anchorY > 0.5;
    const horizDir = fromRight ? -1 : 1;
    const floorY = fromBottom ? h * (0.94 - p.reach * 0.16) : h * (0.14 + p.reach * 0.16);
    for (let lobe = 0; lobe < 3; lobe++) {
      const spanX = w * (0.16 + p.reach * (0.36 + lobe * 0.14));
      const spanY = Math.max(36, h * (0.05 + p.reach * (0.09 + lobe * 0.045)));
      const driftX = horizDir * (w * p.reach * (0.12 + lobe * 0.15)) + Math.sin(tSec * 0.25 + p.wobblePhase + lobe) * 18;
      const cx = (fromRight ? w : 0) + driftX;
      const cy = floorY + (fromBottom ? -lobe * 14 : lobe * 14) + Math.cos(tSec * 0.32 + p.wobblePhase) * 6;
      const grad = cornerFogCtx.createLinearGradient(
        fromRight ? cx + spanX * 0.5 : cx - spanX * 0.5,
        cy,
        fromRight ? cx - spanX * 0.5 : cx + spanX * 0.5,
        cy
      );
      const a = Math.min(0.48, p.density * (0.42 - lobe * 0.06));
      grad.addColorStop(0.0, `rgba(168, 178, 166, ${a.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(138, 148, 136, ${(a * 0.45).toFixed(3)})`);
      grad.addColorStop(1.0, "rgba(110, 120, 108, 0.0)");
      cornerFogCtx.fillStyle = grad;
      cornerFogCtx.beginPath();
      cornerFogCtx.ellipse(cx, cy, Math.max(40, spanX * 0.65), spanY, 0, 0, Math.PI * 2);
      cornerFogCtx.fill();
    }
  }
}
const PSYCHO_MIN_DURATION_MS = 11000;
const PSYCHO_MAX_DURATION_MS = 18000;
const PSYCHO_AFTERMATH_MS    = 3800;
const psychoBgm = document.getElementById("psycho-bgm");
let psychoAudioUnlocked = false;
const whisperStereoRig = {
  loadingStarted: false,
  buffers: [null, null, null],
  files: ["whispers1.ogg", "whispers2.ogg", "whispers3.ogg"],
  poemBuffer: null,
  poemLoading: false,
  poemPlaying: false,
  poemCompleted: false,
  poemStartRequested: false,
  poemActiveNode: null,
  nextWhisperAt: 0,
  lastPickedIdx: -1,
  activeNodes: []
};
function initWhisperStereoTracks() {
  if (!audioEngine.ctx) audioEngine.init();
  if (!audioEngine.ctx) return;
  if (!whisperStereoRig.loadingStarted) {
    whisperStereoRig.loadingStarted = true;
    whisperStereoRig.files.forEach((url, idx) => {
      (window.fetchDecryptedArrayBuffer ? window.fetchDecryptedArrayBuffer(url).then(b => ({ ok: true, arrayBuffer: () => Promise.resolve(b) })) : fetch(url))
        .then(resp => {
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          return resp.arrayBuffer();
        })
        .then(arrBuf => audioEngine.ctx.decodeAudioData(arrBuf))
        .then(audioBuf => {
          whisperStereoRig.buffers[idx] = audioBuf;
        })
        .catch(() => {});
    });
  }
  if (!whisperStereoRig.poemLoading) {
    whisperStereoRig.poemLoading = true;
    (window.fetchDecryptedArrayBuffer ? window.fetchDecryptedArrayBuffer("poem.ogg").then(b => ({ ok: true, arrayBuffer: () => Promise.resolve(b) })) : fetch("poem.ogg"))
      .then(resp => {
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        return resp.arrayBuffer();
      })
      .then(arrBuf => audioEngine.ctx.decodeAudioData(arrBuf))
      .then(audioBuf => {
        whisperStereoRig.poemBuffer = audioBuf;
        if (whisperStereoRig.poemStartRequested && !whisperStereoRig.poemPlaying && !whisperStereoRig.poemCompleted) {
          startFullTaperoomPoem();
        }
      })
      .catch(() => {
        whisperStereoRig.poemCompleted = true;
      });
  }
}
function cleanupAudioChain(entry) {
  if (!entry) return;
  try { if (entry.src) entry.src.disconnect(); } catch (e) {}
  try { if (entry.gain) entry.gain.disconnect(); } catch (e) {}
  try { if (entry.panner) entry.panner.disconnect(); } catch (e) {}
  try { if (entry.wet) entry.wet.disconnect(); } catch (e) {}
}
function playSingleRandomWhisperVoice(intensity = 0.85, forcedIdx = null, delaySec = 0) {
  if (!audioEngine.ctx || !audioEngine.enabled) return;
  if (whisperStereoRig.activeNodes.length >= 3) return; 
  let idx = forcedIdx;
  if (idx === null || idx < 0 || idx > 2) {
    const pool = [0, 1, 2].filter(i => i !== whisperStereoRig.lastPickedIdx);
    idx = pool[Math.floor(Math.random() * pool.length)];
  }
  whisperStereoRig.lastPickedIdx = idx;
  const startPan = (Math.random() * 1.8) - 0.9;
  const endPan = -startPan * (0.65 + Math.random() * 0.35);
  const buf = whisperStereoRig.buffers[idx];
  if (buf) {
    try {
      const now = audioEngine.ctx.currentTime + Math.max(0, delaySec);
      const dur = Math.max(1.4, buf.duration);
      const src = audioEngine.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.setValueAtTime(0.95 + Math.random() * 0.10, now);
      const panner = audioEngine.ctx.createStereoPanner();
      panner.pan.setValueAtTime(startPan, now);
      panner.pan.linearRampToValueAtTime(endPan, now + dur);
      const gain = audioEngine.ctx.createGain();
      const targetVol = Math.min(0.72, (0.34 + intensity * 0.38) * (0.85 + Math.random() * 0.25));
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(targetVol, now + Math.min(0.45, dur * 0.22));
      gain.gain.setValueAtTime(targetVol, Math.max(now + 0.5, now + dur - 0.4));
      gain.gain.linearRampToValueAtTime(0.0001, now + dur);
      src.connect(gain);
      gain.connect(panner);
      panner.connect(audioEngine.master || audioEngine.ctx.destination);
      let wet = null;
      if (audioEngine.convolver) {
        wet = audioEngine.ctx.createGain();
        wet.gain.value = 0.24;
        panner.connect(wet);
        wet.connect(audioEngine.convolver);
      }
      const entry = { src, gain, panner, wet };
      src.onended = () => {
        cleanupAudioChain(entry);
        const pos = whisperStereoRig.activeNodes.indexOf(entry);
        if (pos !== -1) whisperStereoRig.activeNodes.splice(pos, 1);
      };
      whisperStereoRig.activeNodes.push(entry);
      src.start(now);
      return;
    } catch (e) {}
  }
  const fallbackEl = document.getElementById(`whisper-${idx + 1}`);
  if (fallbackEl) {
    fallbackEl.muted = false;
    fallbackEl.volume = Math.min(0.75, 0.35 + intensity * 0.38);
    try { fallbackEl.currentTime = 0; } catch (e) {}
    const p = fallbackEl.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => audioEngine.playWhisper());
    }
  } else {
    audioEngine.playWhisper();
  }
}
function triggerPanningWhisper(intensity = 0.85, forceCacophony = false) {
  if (!audioEngine.ctx) audioEngine.init();
  if (!audioEngine.ctx || !audioEngine.enabled) return;
  if (audioEngine.ctx.state === "suspended") {
    audioEngine.ctx.resume().catch(() => {});
  }
  initWhisperStereoTracks();
  const cacophonyChance = forceCacophony ? 1.0 : (0.35 + intensity * 0.40);
  if (Math.random() < cacophonyChance) {
    const order = [0, 1, 2].sort(() => Math.random() - 0.5);
    for (let v = 0; v < 2; v++) {
      const staggerSec = v * (0.35 + Math.random() * 0.85);
      playSingleRandomWhisperVoice(intensity * (v === 0 ? 0.95 : 0.78), order[v], staggerSec);
    }
  } else {
    playSingleRandomWhisperVoice(intensity, null, 0);
  }
}
function startFullTaperoomPoem() {
  if (currentRoomIndex !== 0) return;
  if (whisperStereoRig.poemCompleted || whisperStereoRig.poemPlaying) return;
  if (!audioEngine.enabled) return;
  if (!audioEngine.ctx) audioEngine.init();
  whisperStereoRig.poemStartRequested = true;
  initWhisperStereoTracks();
  if (whisperStereoRig.poemBuffer && audioEngine.ctx) {
    try {
      if (audioEngine.ctx.state === "suspended") {
        audioEngine.ctx.resume().catch(() => {});
      }
      const now = audioEngine.ctx.currentTime;
      const dur = Math.max(2.0, whisperStereoRig.poemBuffer.duration);
      const src = audioEngine.ctx.createBufferSource();
      src.buffer = whisperStereoRig.poemBuffer;
      const panner = audioEngine.ctx.createStereoPanner();
      panner.pan.setValueAtTime(-0.22, now);
      panner.pan.linearRampToValueAtTime(0.22, now + dur);
      const gain = audioEngine.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.76, now + 0.9);
      gain.gain.setValueAtTime(0.76, Math.max(now + 1.0, now + dur - 0.9));
      gain.gain.linearRampToValueAtTime(0.0001, now + dur);
      src.connect(gain);
      gain.connect(panner);
      panner.connect(audioEngine.master || audioEngine.ctx.destination);
      let wet = null;
      if (audioEngine.convolver) {
        wet = audioEngine.ctx.createGain();
        wet.gain.value = 0.25;
        panner.connect(wet);
        wet.connect(audioEngine.convolver);
      }
      const entry = { src, gain, panner, wet };
      whisperStereoRig.poemPlaying = true;
      whisperStereoRig.poemActiveNode = entry;
      src.onended = () => {
        cleanupAudioChain(entry);
        whisperStereoRig.poemPlaying = false;
        whisperStereoRig.poemActiveNode = null;
        whisperStereoRig.poemCompleted = true;
      };
      src.start(now);
      return;
    } catch (e) {
      whisperStereoRig.poemPlaying = false;
    }
  }
}
function maybeTriggerTaperoomPoemEasterEgg(time) {
  if (currentRoomIndex !== 0) return;
  if (whisperStereoRig.poemCompleted || whisperStereoRig.poemPlaying) return;
  const introEl = document.getElementById("intro-screen");
  if (introEl && !introEl.classList.contains("hidden")) return;
  startFullTaperoomPoem();
}
function stopAllPanningWhispers(keepPoem = false) {
  while (whisperStereoRig.activeNodes.length > 0) {
    const entry = whisperStereoRig.activeNodes.pop();
    try { entry.src.stop(); } catch (e) {}
    cleanupAudioChain(entry);
  }
  if (!keepPoem && whisperStereoRig.poemActiveNode) {
    try { whisperStereoRig.poemActiveNode.src.stop(); } catch (e) {}
    cleanupAudioChain(whisperStereoRig.poemActiveNode);
    whisperStereoRig.poemActiveNode = null;
    whisperStereoRig.poemPlaying = false;
  }
  const ids = keepPoem ? ["whisper-1", "whisper-2", "whisper-3"] : ["whisper-1", "whisper-2", "whisper-3", "poem-easter-egg"];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      try { el.pause(); el.currentTime = 0; } catch (e) {}
    }
  });
}
function unlockPsychoAudioElement() {
  initWhisperStereoTracks();
  if (!psychoAudioUnlocked && psychoBgm) {
    try {
      const prevVol = psychoBgm.volume;
      psychoBgm.volume = 0.001;
      const p = psychoBgm.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (!psychoState.active) {
            psychoBgm.pause();
            psychoBgm.currentTime = 0;
          }
          psychoBgm.volume = prevVol || 0.92;
          psychoAudioUnlocked = true;
        }).catch(() => {});
      }
    } catch (e) {}
  }
}
const psychoState = {
  active: false,
  stage: "calm",          
  stageStartedAt: 0,
  stageEndsAt: 0,
  tensionLevel: 0.0,      
  roomEnteredAt: 0,
  startedAt: 0,
  durationMs: 14000,
  flashAlpha: 0,
  flashInvert: false,
  nextFlashAt: 0,
  nextRoomFlickerAt: 0,
  flickerActive: false,
  lastGlitchRoom: -1,
  heartTimer: null,
  baseFov: 42
};
function scheduleNextPsychoStage(now = performance.now(), afterFakeout = false) {
  psychoState.stage = "calm";
  psychoState.stageStartedAt = now;
  psychoState.tensionLevel = 0.0;
  whisperStereoRig.nextWhisperAt = 0;
  let waitMs;
  if (afterFakeout) {
    waitMs = 11000 + Math.floor(Math.random() * 14000);
  } else {
    const roll = Math.random();
    if (roll < 0.30) {
      waitMs = 14000 + Math.floor(Math.random() * 13000); 
    } else if (roll < 0.72) {
      waitMs = 28000 + Math.floor(Math.random() * 22000); 
    } else {
      waitMs = 50000 + Math.floor(Math.random() * 26000); 
    }
  }
  psychoState.stageEndsAt = now + waitMs;
}
function beginFakeoutWhisperStage(now) {
  psychoState.stage = "fakeout";
  psychoState.stageStartedAt = now;
  psychoState.stageEndsAt = now + 2200 + Math.floor(Math.random() * 7300);
  whisperStereoRig.nextWhisperAt = now;
}
function beginLeadInToPsychoStage(now, shortAmbush = false) {
  psychoState.stage = "leadin";
  psychoState.stageStartedAt = now;
  const leadDur = shortAmbush
    ? (1500 + Math.floor(Math.random() * 1000))
    : (6000 + Math.floor(Math.random() * 6500));
  psychoState.stageEndsAt = now + leadDur;
  whisperStereoRig.nextWhisperAt = now;
}
function resetPsychoTimerForRoom(roomIdx) {
  stopPsychoMode();
  stopAllPanningWhispers();
  const now = performance.now();
  psychoState.roomEnteredAt = now;
  scheduleNextPsychoStage(now, false);
}
function startPsychoMode(now = performance.now()) {
  if (psychoState.active) return;
  if (currentRoomIndex === 0 && !whisperStereoRig.poemCompleted) return;
  const room = ROOMS[currentRoomIndex];
  if (!room) return;
  psychoState.active = true;
  psychoState.stage = "psycho";
  psychoState.startedAt = now;
  psychoState.durationMs = PSYCHO_MIN_DURATION_MS + Math.floor(Math.random() * (PSYCHO_MAX_DURATION_MS - PSYCHO_MIN_DURATION_MS + 1));
  psychoState.tensionLevel = 1.0;
  psychoState.flashAlpha = 1.0;
  psychoState.flashInvert = true;
  psychoState.nextFlashAt = now + 90;
  psychoState.nextRoomFlickerAt = now + 110;
  psychoState.flickerActive = false;
  psychoState.baseFov = room.is360EditorRoom ? 75 : 42;
  document.body.classList.add("psycho-mode");
  if (psychoBgm) {
    psychoBgm.loop = true;
    psychoBgm.muted = false;
    psychoBgm.volume = 0.92;
    try { psychoBgm.currentTime = 0; } catch (e) {}
    const p = psychoBgm.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }
  triggerPanningWhisper(1.0);
  if (audioEngine.ctx && audioEngine.enabled) {
    audioEngine.playHeartbeatPulse(1.0);
  }
  if (psychoState.heartTimer) clearInterval(psychoState.heartTimer);
  psychoState.heartTimer = setInterval(() => {
    if (document.hidden || !psychoState.active) return;
    if (audioEngine.enabled) {
      audioEngine.playHeartbeatPulse(1.0);
      if (Math.random() < 0.35) triggerPanningWhisper(1.0);
    }
  }, 440);
  spawnShadowEntity(true);
}
function stopPsychoMode() {
  const wasActive = psychoState.active || document.body.classList.contains("psycho-mode") || psychoState.flickerActive;
  psychoState.active = false;
  psychoState.stage = "calm";
  psychoState.tensionLevel = 0.0;
  psychoState.flashAlpha = 0;
  psychoState.flashInvert = false;
  psychoState.flickerActive = false;
  document.body.classList.remove("psycho-mode");
  if (psychoState.heartTimer) {
    clearInterval(psychoState.heartTimer);
    psychoState.heartTimer = null;
  }
  if (psychoBgm) {
    try {
      psychoBgm.pause();
      psychoBgm.currentTime = 0;
    } catch (e) {}
  }
  stopAllPanningWhispers();
  if (wasActive && ROOMS[currentRoomIndex]) {
    applyRoomTexture(currentRoomIndex, false);
  }
  if (camera) {
    const restoreFov = (ROOMS[currentRoomIndex] && ROOMS[currentRoomIndex].is360EditorRoom) ? 75 : 42;
    if (Math.abs(camera.fov - restoreFov) > 0.2) {
      camera.fov = restoreFov;
      camera.updateProjectionMatrix();
    }
  }
}
function applyTemporaryPsychoRoomGlitch() {
  const candidates = [];
  for (let i = 0; i < ROOMS.length; i++) {
    if (i !== currentRoomIndex && i !== psychoState.lastGlitchRoom && (roomTextures[i] || proceduralTextureCache[i])) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) return;
  const pickIdx = candidates[Math.floor(Math.random() * candidates.length)];
  psychoState.lastGlitchRoom = pickIdx;
  const tex = roomTextures[pickIdx] || proceduralTextureCache[pickIdx];
  if (tex) {
    roomPlaneMat.map = tex;
    roomPlaneMat.needsUpdate = true;
    psychoState.flickerActive = true;
  }
}
function updatePsychoState(time, dt) {
  const room = ROOMS[currentRoomIndex];
  const introEl = document.getElementById("intro-screen");
  const introOpen = introEl && !introEl.classList.contains("hidden");
  const modalOpen = Boolean(document.querySelector(".modal-backdrop.open"));
  if (!room || transition.active || introOpen || chamberCutscenePlaying) {
    if (psychoState.active) stopPsychoMode();
    return;
  }
  if (!psychoState.active && modalOpen) {
    psychoState.stageEndsAt += dt * 16.667;
    return;
  }
  if (!psychoState.active) {
    if (psychoState.stageEndsAt <= 0) {
      scheduleNextPsychoStage(time, false);
    }
    if (psychoState.stage === "calm") {
      psychoState.tensionLevel = Math.max(0, psychoState.tensionLevel - 0.04 * dt);
      if (time >= psychoState.stageEndsAt) {
        const poemBlocksPsycho = (currentRoomIndex === 0) && !whisperStereoRig.poemCompleted;
        if (poemBlocksPsycho) {
          beginFakeoutWhisperStage(time);
          return;
        }
        const r = Math.random();
        if (r < 0.48) {
          beginFakeoutWhisperStage(time);
        } else if (r < 0.82) {
          beginLeadInToPsychoStage(time, false);
        } else {
          beginLeadInToPsychoStage(time, true);
        }
      }
      return;
    }
    if (psychoState.stage === "fakeout") {
      const span = Math.max(1, psychoState.stageEndsAt - psychoState.stageStartedAt);
      const prog = Math.min(1, Math.max(0, (time - psychoState.stageStartedAt) / span));
      psychoState.tensionLevel = 0.25 + prog * 0.55;
      if (time >= whisperStereoRig.nextWhisperAt) {
        triggerPanningWhisper(0.45 + prog * 0.50);
        whisperStereoRig.nextWhisperAt = time + 1200 + Math.floor(Math.random() * 2400);
      }
      if (time >= psychoState.stageEndsAt) {
        stopAllPanningWhispers();
        psychoState.tensionLevel = 0.0;
        scheduleNextPsychoStage(time, true);
      }
      return;
    }
    if (psychoState.stage === "leadin") {
      const span = Math.max(1, psychoState.stageEndsAt - psychoState.stageStartedAt);
      const prog = Math.min(1, Math.max(0, (time - psychoState.stageStartedAt) / span));
      psychoState.tensionLevel = 0.35 + prog * 0.65;
      if (time >= whisperStereoRig.nextWhisperAt) {
        triggerPanningWhisper(0.5 + prog * 0.5);
        whisperStereoRig.nextWhisperAt = time + Math.max(1700, 3200 - prog * 1400);
      }
      if (time >= psychoState.stageEndsAt) {
        startPsychoMode(time);
      }
      return;
    }
  }
  const elapsedMs = time - psychoState.startedAt;
  const activeDur = psychoState.durationMs || 14000;
  if (elapsedMs >= activeDur) {
    stopPsychoMode();
    scheduleNextPsychoStage(time, false);
    return;
  }
  if (psychoBgm && !document.hidden) {
    if (psychoBgm.paused) {
      psychoBgm.play().catch(() => {});
    }
    const remainingMs = activeDur - elapsedMs;
    psychoBgm.volume = remainingMs < 1500 ? Math.max(0, (remainingMs / 1500) * 0.92) : 0.92;
  }
  const tSec = elapsedMs * 0.001;
  const inAftermath = elapsedMs >= (activeDur - PSYCHO_AFTERMATH_MS);
  if (time >= psychoState.nextFlashAt) {
    const burst = Math.random() < (inAftermath ? 0.42 : 0.52);
    const aftermathFade = inAftermath ? Math.max(0.25, (activeDur - elapsedMs) / PSYCHO_AFTERMATH_MS) : 1.0;
    psychoState.flashAlpha = burst ? (0.82 + Math.random() * 0.18) * aftermathFade : 0.0;
    psychoState.flashInvert = burst && Math.random() < 0.62;
    psychoState.nextFlashAt = time + (burst ? (55 + Math.random() * 75) : (120 + Math.random() * 260));
  } else {
    psychoState.flashAlpha *= Math.pow(0.72, dt);
  }
  if (time >= psychoState.nextRoomFlickerAt) {
    const visionProb = inAftermath ? 0.55 : 0.72;
    if (Math.random() < visionProb) {
      applyTemporaryPsychoRoomGlitch();
    } else if (psychoState.flickerActive) {
      psychoState.flickerActive = false;
      const baseTex = roomTextures[currentRoomIndex] || proceduralTextureCache[currentRoomIndex];
      if (baseTex) {
        roomPlaneMat.map = baseTex;
        roomPlaneMat.needsUpdate = true;
      }
    }
    psychoState.nextRoomFlickerAt = time + (inAftermath ? 150 : 120) + Math.floor(Math.random() * 170);
  }
  const swayScale = inAftermath ? Math.max(0.15, (activeDur - elapsedMs) / PSYCHO_AFTERMATH_MS) : 1.0;
  if (!view25D.isDragging && room.is360EditorRoom) {
    const erraticYaw = (Math.sin(tSec * 0.9) * 26 + Math.cos(tSec * 0.48) * 14) * swayScale;
    const erraticPitch = (Math.sin(tSec * 1.05) * 7) * swayScale;
    view25D.targetLon = 180 + erraticYaw;
    view25D.targetLat = erraticPitch;
    clamp25DAngles();
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const sweepX = w * (0.5 + Math.sin(tSec * 1.15) * 0.28 * swayScale);
  const sweepY = h * (0.5 + Math.cos(tSec * 0.88) * 0.18 * swayScale);
  pointer.targetX += (sweepX - pointer.targetX) * (1 - Math.pow(1 - 0.07, dt));
  pointer.targetY += (sweepY - pointer.targetY) * (1 - Math.pow(1 - 0.07, dt));
  const baseFov = room.is360EditorRoom ? 75 : 42;
  const fovDrop = room.is360EditorRoom ? 11 : 5.5;
  const targetFov = inAftermath
    ? (baseFov - fovDrop * swayScale + Math.sin(tSec * 1.8) * 1.5 * swayScale)
    : (baseFov - fovDrop + Math.sin(tSec * 1.6) * 2.5);
  camera.fov += (targetFov - camera.fov) * (1 - Math.pow(1 - 0.09, dt));
  camera.updateProjectionMatrix();
}
const visitedRoomsHistory = new Set([0]);
const mandelaRoomMutations = {}; 
const peripheralObserver = {
  active: false,
  retreating: false,
  nx: 0.14,
  ny: 0.48,
  side: -1, 
  alpha: 0.0,
  retreatProgress: 0.0,
  nextSpawnAt: performance.now() + 9000,
  lastSoundAt: 0
};
const uvFlashlightAnomaly = {
  mode: "normal", 
  until: 0,
  nextCheckAt: performance.now() + 14000,
  stains: Array.from({ length: 14 }, (_, i) => ({
    nx: 0.14 + ((i * 37) % 72) / 100,
    ny: 0.22 + ((i * 53) % 62) / 100,
    kind: i % 3, 
    rot: ((i * 41) % 360) * Math.PI / 180,
    scale: 0.75 + (i % 4) * 0.18
  }))
};
const HUD_GLITCH_MESSAGES = [
  "ОН УЖЕ ВНУТРИ. НЕ ОБОРАЧИВАЙСЯ.",
  "ТЫ САМ ЗАПЕР ЭТУ ДВЕРЬ СНАРУЖИ.",
  "СЛЕДЫ НА ПОЛУ ВЕДУТ К ТЕБЕ.",
  "ОНА ВСЁ ЕЩЁ СМОТРИТ ИЗ ТЕМНОТЫ.",
  "НЕ СВЕТИ В УГОЛ. НЕ СВЕТИ В УГОЛ.",
  "ЭТА КОМНАТА ЗАПОМНИЛА ТВОЙ ГОЛОС."
];
const hudGlitchState = {
  active: false,
  until: 0,
  nextCheckAt: 0
};
function notifyRoomVisitedForMandela(roomIdx) {
  if (visitedRoomsHistory.has(roomIdx)) {
    mandelaRoomMutations[roomIdx] = true;
  } else {
    visitedRoomsHistory.add(roomIdx);
  }
}
function updateHorrorAnomalies(time, dt, w, h, room) {
  const introEl = document.getElementById("intro-screen");
  const inGame = introEl && introEl.classList.contains("hidden") && !transition.active && !chamberCutscenePlaying;
  const terror = (shadowEntity && shadowEntity.userData) ? (shadowEntity.userData.totalTerror || 0) : 0;
  if (!inGame) {
    peripheralObserver.active = false;
    peripheralObserver.alpha = 0;
    uvFlashlightAnomaly.mode = "normal";
    return;
  }
  const prePsychoRatio = psychoState.tensionLevel || 0;
  const targetBreathe = psychoState.active
    ? 1.0
    : Math.max(terror > 0.55 ? (terror - 0.55) * 1.4 : 0, prePsychoRatio * 0.85);
  if (psychoState.active) {
    uvFlashlightAnomaly.mode = "uv";
  } else if (time < uvFlashlightAnomaly.until) {
  } else {
    uvFlashlightAnomaly.mode = "normal";
    if (time >= uvFlashlightAnomaly.nextCheckAt) {
      uvFlashlightAnomaly.nextCheckAt = time + 11000 + Math.random() * 12000;
      if (flashlightOn && (terror > 0.42 || prePsychoRatio > 0.25 || Math.random() < 0.35)) {
        uvFlashlightAnomaly.mode = Math.random() < 0.65 ? "uv" : "amber";
        uvFlashlightAnomaly.until = time + 3200 + Math.random() * 2400;
        if (audioEngine.enabled) audioEngine.playTick();
      }
    }
  }
  const beamRad = (flashlightSpriteRad || Math.min(w, h) * FLASHLIGHT_RATIO) * 0.92;
  if (!peripheralObserver.active) {
    if (time >= peripheralObserver.nextSpawnAt) {
      peripheralObserver.nextSpawnAt = time + 13000 + Math.random() * 11000;
      const spawnLeft = pointer.x > w * 0.45;
      peripheralObserver.side = spawnLeft ? -1 : 1;
      peripheralObserver.nx = spawnLeft ? (0.05 + Math.random() * 0.07) : (0.88 + Math.random() * 0.07);
      peripheralObserver.ny = 0.34 + Math.random() * 0.32;
      peripheralObserver.active = true;
      peripheralObserver.retreating = false;
      peripheralObserver.alpha = 0.02;
      peripheralObserver.retreatProgress = 0.0;
    }
  } else {
    const obsX = peripheralObserver.nx * w;
    const obsY = peripheralObserver.ny * h;
    const distPointer = Math.hypot(pointer.x - obsX, pointer.y - obsY);
    if (!peripheralObserver.retreating && distPointer < beamRad * 1.12) {
      peripheralObserver.retreating = true;
      if ((time - peripheralObserver.lastSoundAt) > 6000 && audioEngine.enabled) {
        peripheralObserver.lastSoundAt = time;
        audioEngine.playWhisper();
      }
    }
    if (peripheralObserver.retreating) {
      peripheralObserver.retreatProgress += 0.085 * dt;
      peripheralObserver.alpha = Math.max(0, peripheralObserver.alpha - 0.07 * dt);
      if (peripheralObserver.alpha <= 0.01 || peripheralObserver.retreatProgress >= 1.0) {
        peripheralObserver.active = false;
      }
    } else {
      peripheralObserver.alpha = Math.min(0.84, peripheralObserver.alpha + 0.022 * dt);
    }
  }
  const dossierTextEl = document.getElementById("dossier-text");
  const dossierCodeEl = document.getElementById("dossier-code");
  if (dossierTextEl && dossierCodeEl) {
    if (hudGlitchState.active) {
      if (time >= hudGlitchState.until) {
        hudGlitchState.active = false;
        dossierTextEl.textContent = room.desc;
        dossierTextEl.style.color = "";
        dossierCodeEl.textContent = room.code;
      }
    } else if ((prePsychoRatio > 0.15 || psychoState.active) && time >= hudGlitchState.nextCheckAt) {
      hudGlitchState.nextCheckAt = time + 3400 + Math.random() * 3500;
      if (Math.random() < 0.65) {
        hudGlitchState.active = true;
        hudGlitchState.until = time + 550 + Math.random() * 650;
        const msg = HUD_GLITCH_MESSAGES[Math.floor(Math.random() * HUD_GLITCH_MESSAGES.length)];
        dossierTextEl.textContent = msg;
        dossierTextEl.style.color = "#d95b43";
        dossierCodeEl.textContent = "СБОЙ СИГНАЛА // ???";
      }
    }
  }
}
function drawUVHiddenMarkings(ctx, w, h, beamX, beamY, beamRadius, time) {
  if (!flashlightOn || uvFlashlightAnomaly.mode === "normal") return;
  const isUV = uvFlashlightAnomaly.mode === "uv";
  ctx.save();
  ctx.beginPath();
  ctx.arc(beamX, beamY, beamRadius * 0.88, 0, Math.PI * 2);
  ctx.clip();
  const tintGrad = ctx.createRadialGradient(beamX, beamY, beamRadius * 0.05, beamX, beamY, beamRadius * 0.9);
  if (isUV) {
    tintGrad.addColorStop(0, "rgba(70, 115, 225, 0.22)");
    tintGrad.addColorStop(1, "rgba(35, 55, 140, 0.0)");
  } else {
    tintGrad.addColorStop(0, "rgba(215, 130, 38, 0.22)");
    tintGrad.addColorStop(1, "rgba(130, 65, 15, 0.0)");
  }
  ctx.fillStyle = tintGrad;
  ctx.fillRect(beamX - beamRadius, beamY - beamRadius, beamRadius * 2, beamRadius * 2);
  const pulse = 0.72 + 0.28 * Math.sin(time * 0.008);
  uvFlashlightAnomaly.stains.forEach(st => {
    const sx = st.nx * w - pointer.normX * 14;
    const sy = st.ny * h - pointer.normY * 10;
    const dist = Math.hypot(sx - beamX, sy - beamY);
    if (dist > beamRadius * 0.92) return;
    const fade = (1 - dist / (beamRadius * 0.92)) * pulse;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(st.rot);
    ctx.scale(st.scale, st.scale);
    ctx.strokeStyle = isUV
      ? `rgba(145, 195, 255, ${(0.55 * fade).toFixed(3)})`
      : `rgba(175, 28, 22, ${(0.62 * fade).toFixed(3)})`;
    ctx.fillStyle = isUV
      ? `rgba(120, 175, 255, ${(0.34 * fade).toFixed(3)})`
      : `rgba(155, 20, 16, ${(0.42 * fade).toFixed(3)})`;
    ctx.lineWidth = 2.0;
    if (st.kind === 0) {
      ctx.beginPath();
      ctx.ellipse(0, 8, 12, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      [-11, -5, 1, 7, 13].forEach((fx, fi) => {
        ctx.beginPath();
        ctx.moveTo(fx * 0.7, -4);
        ctx.lineTo(fx, -22 - (fi === 2 ? 5 : 0));
        ctx.stroke();
      });
    } else if (st.kind === 1) {
      for (let c = -9; c <= 9; c += 6) {
        ctx.beginPath();
        ctx.moveTo(c, -22);
        ctx.quadraticCurveTo(c + 3, 0, c - 2, 24);
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, 18, 9, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
  ctx.restore();
}
function drawPeripheralObserverAndReflections(ctx, w, h, room, time) {
  if (room && (room.id === 8 || room.id === 1)) {
    const mirrorX = (room.id === 8 ? 0.48 : 0.68) * w - pointer.normX * 16;
    const mirrorY = (room.id === 8 ? 0.44 : 0.42) * h - pointer.normY * 11;
    const wave = Math.sin(time * 0.0009);
    if (wave > 0.25) {
      const refAlpha = (wave - 0.25) * 0.48;
      const lagX = mirrorX - pointer.normX * 38;
      const lagY = mirrorY + Math.sin(time * 0.002) * 8;
      ctx.save();
      const grad = ctx.createRadialGradient(lagX, lagY, 4, lagX, lagY, 64);
      grad.addColorStop(0, `rgba(4, 6, 5, ${refAlpha.toFixed(3)})`);
      grad.addColorStop(0.65, `rgba(12, 16, 14, ${(refAlpha * 0.65).toFixed(3)})`);
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(lagX, lagY - 18, 22, 28, 0.12, 0, Math.PI * 2);
      ctx.ellipse(lagX, lagY + 26, 36, 44, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  if (room && mandelaRoomMutations[room.id]) {
    ctx.save();
    if (room.id === 0) {
      const stepX = 0.54 * w - pointer.normX * 16;
      const stepY = 0.76 * h - pointer.normY * 11;
      ctx.fillStyle = "rgba(6, 10, 8, 0.58)";
      ctx.beginPath();
      ctx.ellipse(stepX - 18, stepY, 13, 24, -0.22, 0, Math.PI * 2);
      ctx.ellipse(stepX + 20, stepY - 16, 13, 24, 0.18, 0, Math.PI * 2);
      ctx.fill();
    } else if (room.id === 1) {
      const fx = 0.66 * w - pointer.normX * 16;
      const fy = 0.44 * h - pointer.normY * 11;
      ctx.fillStyle = "rgba(5, 7, 6, 0.62)";
      ctx.beginPath();
      ctx.arc(fx, fy - 24, 15, 0, Math.PI * 2);
      ctx.ellipse(fx, fy + 18, 24, 38, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (room.id === 7) {
      const gx = 0.52 * w - pointer.normX * 16;
      const gy = 0.72 * h - pointer.normY * 11;
      ctx.fillStyle = "rgba(75, 10, 10, 0.46)";
      ctx.beginPath();
      ctx.ellipse(gx, gy, 54, 18, 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  if (peripheralObserver.active && peripheralObserver.alpha > 0.01) {
    const slideBack = peripheralObserver.retreatProgress * 55 * peripheralObserver.side;
    const ox = peripheralObserver.nx * w + slideBack;
    const oy = peripheralObserver.ny * h + Math.sin(time * 0.0024) * 5;
    const a = peripheralObserver.alpha;
    ctx.save();
    const shadowGrad = ctx.createRadialGradient(ox, oy, 6, ox, oy, 95);
    shadowGrad.addColorStop(0, `rgba(3, 5, 4, ${(a * 0.92).toFixed(3)})`);
    shadowGrad.addColorStop(0.6, `rgba(8, 11, 9, ${(a * 0.55).toFixed(3)})`);
    shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = shadowGrad;
    const tilt = -peripheralObserver.side * 0.28;
    ctx.translate(ox, oy);
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.ellipse(0, -24, 20, 26, 0, 0, Math.PI * 2);
    ctx.ellipse(-peripheralObserver.side * 12, 26, 34, 46, 0, 0, Math.PI * 2);
    ctx.fill();
    if (!peripheralObserver.retreating && a > 0.45) {
      ctx.fillStyle = `rgba(215, 205, 180, ${((a - 0.45) * 0.85).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-peripheralObserver.side * 6, -24, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
function animate(time) {
  requestAnimationFrame(animate);
  if (document.hidden) { lastFrameTime = time; return; }
  const dtMs = Math.min(100, time - lastFrameTime);
  lastFrameTime = time;
  const dt = dtMs / 16.667;
  if (panicState.active) {
    const elapsed = time - panicState.startedAt;
    if (elapsed >= panicState.duration) { panicState.active = false; panicState.intensity = 0; }
    else {
      const p = elapsed / panicState.duration;
      panicState.intensity = p < 0.14 ? p / 0.14 : (p > 0.72 ? (1 - p) / 0.28 : 1);
    }
  } else if (panicState.dread > 0.001) {
    panicState.dread *= Math.pow(0.5, dt / 120);
  }
  const w = window.innerWidth, h = window.innerHeight;
  const room = ROOMS[currentRoomIndex];
  const lerpFactor = 1 - Math.pow(1 - POINTER_LERP, dt);
  pointer.x += (pointer.targetX - pointer.x) * lerpFactor;
  pointer.y += (pointer.targetY - pointer.y) * lerpFactor;
  pointer.normX = (pointer.x / w - 0.5) * 2;
  pointer.normY = (pointer.y / h - 0.5) * 2;
  const L = updateWorldPlaneLayout();
  const planeW = L.planeW, planeH = L.planeH, viewW = L.viewW, viewH = L.viewH;
  let camZ = 10.0;
  let camX = pointer.normX * 0.32;
  let camY = -pointer.normY * 0.22 + Math.sin(time * 0.0022) * 0.03;
  if (panicState.active && !REDUCE_MOTION) {
    const pAmp = panicState.intensity;
    camX += Math.sin(time * 0.0028) * 0.07 * pAmp;
    camY += Math.cos(time * 0.0021) * 0.05 * pAmp;
    camZ -= (0.28 + Math.sin(time * 0.0045) * 0.12) * pAmp;
  }
  let blackFade = 0;
  if (transition.active) {
    transition.progress += TRANSITION_SPEED * dt;
    if (transition.phase === "in") {
      const ease = transition.progress * transition.progress;
      camZ = 10.0 - ease * 6.4;
      const twX = (transition.focusX - 0.5) * planeW;
      const twY = (0.5 - transition.focusY) * planeH;
      camX += twX * ease * 0.85;
      camY += twY * ease * 0.85 + Math.sin(transition.progress * Math.PI * 5) * 0.12;
      blackFade = Math.min(1, transition.progress * 1.15);
      if (transition.progress >= 1) {
        currentRoomIndex = transition.targetRoom;
        notifyRoomVisitedForMandela(currentRoomIndex);
        entityState.visible = false;
        stopHallucinationHeartbeat();
        hallucinationState.swappedToAlt = false;
        scheduleNextHallucination(currentRoomIndex);
        resetPsychoTimerForRoom(currentRoomIndex);
  if (currentRoomIndex === 0) startFullTaperoomPoem();
        applyRoomTexture(currentRoomIndex, false);
        updateRoomHUD();
        syncTapeVideo();
    editor360ActiveObjects.forEach(o => { if (o.video && o.cfg.loop && o.video.paused) o.video.play().catch(() => {}); });
        if (audioEngine.ctx) audioEngine.updateCavernReverb(ROOMS[currentRoomIndex].reverbDecay);
        saveProgress();
        transition.phase = "out";
        transition.progress = 0;
      }
    } else if (transition.phase === "out") {
      const ease = 1 - Math.pow(1 - transition.progress, 3);
      camZ = 7.6 + ease * 2.4;
      blackFade = 1 - ease;
      if (transition.progress >= 1) { transition.active = false; transition.phase = "none"; }
    }
  }
  update25DCameraLook(time, dt, camX, camY, camZ);
  if (gifRoomLayer && gifRoomLayer.classList.contains("visible") && !REDUCE_MOTION) {
    gifRoomLayer.style.transform = `scale(1.06) translate(${(-pointer.normX * 14).toFixed(1)}px, ${(-pointer.normY * 10).toFixed(1)}px)`;
  }
  const lightWorldX = pointer.normX * (viewW * 0.5);
  const lightWorldY = -pointer.normY * (viewH * 0.5);
  spotLight.position.set(camX, camY, camZ);
  spotLight.target.position.set(lightWorldX, lightWorldY, 0);
  spotLight.intensity = flashlightOn ? 2.8 : 0.35;
  const entData = shadowEntity.userData;
  const introScreenEl = document.getElementById("intro-screen");
  const inGameActive = introScreenEl && introScreenEl.classList.contains("hidden") && !transition.active && !chamberCutscenePlaying;
  if (entData && Array.isArray(entData.corners) && inGameActive) {
    shadowEntity.visible = true;
    const beamRadiusPx = (flashlightSpriteRad || Math.min(w, h) * FLASHLIGHT_RATIO) * 0.92;
    let terrorSum = 0;
    for (let i = 0; i < entData.corners.length; i++) {
      const c = entData.corners[i];
      if (!room.is360EditorRoom && (!c.enabled || !c.anchor)) {
        c.mesh.visible = false;
        continue;
      }
      c.mesh.visible = true;
      const anc = c.anchor || DARK_POCKET_DEFAULTS[i];
      if (room && room.is360EditorRoom) {
        const wSpot = SECTOR10_WORLD_SHADOWS[i] || SECTOR10_WORLD_SHADOWS[0];
        const phi = THREE.MathUtils.degToRad(90 - wSpot.lat);
        const theta = THREE.MathUtils.degToRad(wSpot.lon);
        const r = 15.5;
        c.mesh.position.set(
          r * Math.sin(phi) * Math.cos(theta),
          r * Math.cos(phi),
          r * Math.sin(phi) * Math.sin(theta)
        );
        c.mesh.lookAt(camera.position);
        const s360 = wSpot.scale || 1.45;
        c.mesh.scale.set(s360, s360, 1);
      } else {
        const cx = (anc.nx - 0.5) * planeW;
        const cy = (0.5 - anc.ny) * planeH;
        const sc = planeH * 0.175;
        c.mesh.position.set(cx, cy, 0.35);
        c.mesh.rotation.set(0, 0, 0);
        c.mesh.scale.set(sc, sc, 1);
      }
      const wp = c.mesh.position.clone().project(camera);
      const screenX = (wp.x * 0.5 + 0.5) * w;
      const screenY = (-wp.y * 0.5 + 0.5) * h;
      const distToBeam = Math.hypot(pointer.x - screenX, pointer.y - screenY);
      const litByFlashlight = flashlightOn && (distToBeam < beamRadiusPx);
      if (litByFlashlight) {
        if (c.growth > 0.52 && c.disperse < 0.25 && (time - c.lastSoundAt) > 8000 && audioEngine.enabled) {
          c.lastSoundAt = time;
          audioEngine.playWhisper();
        }
        c.disperse += (1.0 - c.disperse) * (1 - Math.pow(1 - 0.16, dt));
        c.growth   += (0.0 - c.growth)   * (1 - Math.pow(1 - 0.08, dt));
      } else {
        c.disperse += (0.0 - c.disperse) * (1 - Math.pow(1 - 0.045, dt));
        const awakeRate = flashlightOn ? (0.0045 + i * 0.0015) : 0.011;
        c.growth += (1.0 - c.growth) * (1 - Math.pow(1 - awakeRate, dt));
        if (c.growth > 0.78 && (time - c.lastSoundAt) > 16000 && Math.random() < 0.009 && audioEngine.enabled) {
          c.lastSoundAt = time;
          audioEngine.playWoodCreak();
        }
      }
      c.uniforms.uTime.value = time * 0.001;
      c.uniforms.uThickness.value = c.growth;
      c.uniforms.uDisperse.value = c.disperse;
      terrorSum += Math.max(0, c.growth * (1.0 - c.disperse));
    }
    const normTerror = Math.min(1.0, terrorSum / 1.65);
    entData.totalTerror += (normTerror - entData.totalTerror) * (1 - Math.pow(1 - 0.05, dt));
    if (entData.totalTerror > 0.45) {
      panicState.dread = Math.min(1.0, panicState.dread + (entData.totalTerror - 0.45) * 0.0028 * dt);
      const pulseInterval = Math.max(620, 1450 - entData.totalTerror * 780);
      if ((time - entData.lastHorrorPulseAt) > pulseInterval && audioEngine.enabled) {
        entData.lastHorrorPulseAt = time;
        audioEngine.playHeartbeatPulse(Math.min(1.0, 0.5 + entData.totalTerror * 0.5));
      }
    }
  } else {
    shadowEntity.visible = false;
  }
  const tSec = time * 0.001;
  godRaysRig.rayMat.uniforms.uTime.value = tSec;
  godRaysRig.rayMat.uniforms.uIntensity.value = flashlightOn
    ? (panicState.active ? 0.38 : 0.22)
    : 0.07;
  refractionLensMesh.rotation.x = tSec * 0.22;
  refractionLensMesh.rotation.y = tSec * 0.31;
  refractionLensMesh.position.x = -2.6 + Math.sin(tSec * 0.45) * 0.25;
  refractionLensMesh.position.y = -1.1 + Math.cos(tSec * 0.38) * 0.18;
  updateHorrorAnomalies(time, dt, w, h, room);
  maybeTriggerTaperoomPoemEasterEgg(time);
  updatePsychoState(time, dt);
  updateHallucinationSystem(time);
  updateDiscoveryTicks(w, h);
  renderer.render(scene, camera);
  render2DOverlay(w, h, room, blackFade, time, dt);
  syncRoomPngItemsOverlay(w, h, room, inGameActive);
  updateAndRenderCornerFog(time);
}
function updateDiscoveryTicks(w, h) {
  if (transition.active) return;
  const room = ROOMS[currentRoomIndex];
  const t = getOverlayTransform(w, h);
  if (!roomTickFlags[currentRoomIndex]) roomTickFlags[currentRoomIndex] = {};
  const flags = roomTickFlags[currentRoomIndex];
  const artX = t.offsetX + room.artifact.x * t.scaleX;
  const artY = t.offsetY + room.artifact.y * t.scaleY;
  if (!flags.artifact && Math.hypot(pointer.x - artX, pointer.y - artY) < 100) { flags.artifact = true; audioEngine.playTick(); }
  const portX = t.offsetX + room.portal.x * t.scaleX;
  const portY = t.offsetY + room.portal.y * t.scaleY;
  if (!flags.portal && Math.hypot(pointer.x - portX, pointer.y - portY) < 100) { flags.portal = true; audioEngine.playTick(); }
}
const filmGrainPatterns = [];
let filmGrainPatternTick = 0;
function ensureFilmGrainPatterns(ctx) {
  if (filmGrainPatterns.length > 0) return;
  const size = 160;
  for (let p = 0; p < 4; p++) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    const img = g.createImageData(size, size);
    const d = img.data;
    for (let i = 0; i < size * size; i++) {
      const n = ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 255;
      const val = n > 0 ? 235 : 12;
      const alpha = Math.min(255, Math.abs(n) * 0.42);
      const idx = i * 4;
      d[idx] = val;
      d[idx + 1] = val;
      d[idx + 2] = val;
      d[idx + 3] = alpha;
    }
    g.putImageData(img, 0, 0);
    const pat = ctx.createPattern(c, "repeat");
    if (pat) filmGrainPatterns.push(pat);
  }
}
function drawCinematicFilmGrain(ctx, w, h, time) {
  ensureFilmGrainPatterns(ctx);
  if (filmGrainPatterns.length === 0) return;
  filmGrainPatternTick = (filmGrainPatternTick + 1) % filmGrainPatterns.length;
  const pat = filmGrainPatterns[filmGrainPatternTick];
  ctx.save();
  ctx.globalAlpha = psychoState.active ? 0.24 : (panicState.active ? 0.18 : 0.125);
  const ox = Math.floor(Math.random() * 160);
  const oy = Math.floor(Math.random() * 160);
  ctx.translate(-ox, -oy);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w + 160, h + 160);
  ctx.restore();
}
function render2DOverlay(w, h, room, blackFade, time, dt) {
  fxCtx.clearRect(0, 0, w, h);
  const t = getOverlayTransform(w, h);
  dustParticles.forEach(p => {
    p.x += p.vx * dt * 0.65;
    p.y += p.vy * dt * 0.65;
    if (p.y < 0) p.y = 1;
    if (p.x < 0) p.x = 1;
    if (p.x > 1) p.x = 0;
    const px = p.x * w - pointer.normX * 18 * p.z;
    const py = p.y * h - pointer.normY * 12 * p.z;
    const dist = Math.hypot(px - pointer.x, py - pointer.y);
    const boost = (flashlightOn && dist < 250) ? (1 - dist / 250) * 0.65 : 0;
    const rTiny = Math.max(0.8, p.size * 0.62 * p.z);
    fxCtx.fillStyle = `rgba(206, 216, 198, ${Math.min(0.85, 0.18 + boost)})`;
    fxCtx.beginPath(); fxCtx.arc(px, py, rTiny, 0, Math.PI * 2); fxCtx.fill();
  });
  const artPos = projectRoomNormToScreen(room.artifact.x, room.artifact.y, w, h);
  drawMarker2D(artPos.x, artPos.y, room.artifact.label, room.solved ? "#528c63" : "#bd7d3b", time);
  if (room.clueProp) {
    const cpPos = projectRoomNormToScreen(room.clueProp.x, room.clueProp.y, w, h);
    drawMarker2D(cpPos.x, cpPos.y, room.clueProp.label, "#8c7d65", time);
  }
  const canPass = room.solved || freeMode;
  const portPos = projectRoomNormToScreen(room.portal.x, room.portal.y, w, h);
  drawMarker2D(portPos.x, portPos.y, room.portal.label, canPass ? "#528c63" : "#8f3222", time);
  const cornerTerror = (shadowEntity && shadowEntity.userData) ? (shadowEntity.userData.totalTerror || 0) : 0;
  if (flashlightOn) {
    const flicker = REDUCE_MOTION ? 1.0 : (Math.sin(time * 0.041) * Math.sin(time * 0.017) > 0.96 ? 0.72 : 1.0);
    const darkAlpha = Math.min(0.76, 0.62 + cornerTerror * 0.14);
    fxCtx.fillStyle = `rgba(1, 2, 1, ${darkAlpha.toFixed(3)})`;
    fxCtx.fillRect(0, 0, w, h);
    if (!flashlightSprite) ensureFlashlightSprite();
    const terrorNarrow = 1.0 - cornerTerror * 0.16;
    const psychoBeamScale = psychoState.active ? (0.66 + 0.08 * Math.sin(time * 0.025)) : 1.0;
    const s = flashlightSpriteRad * flicker * psychoBeamScale * terrorNarrow;
    fxCtx.globalCompositeOperation = "destination-out";
    fxCtx.drawImage(flashlightSprite, pointer.x - s, pointer.y - s, s * 2, s * 2);
    fxCtx.globalCompositeOperation = "source-over";
  } else {
    const darkNoLight = Math.min(0.74, 0.56 + cornerTerror * 0.18);
    fxCtx.fillStyle = `rgba(1, 2, 1, ${darkNoLight.toFixed(3)})`;
    fxCtx.fillRect(0, 0, w, h);
  }
  if (panicState.active) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.019);
    const alarmAlpha = (REDUCE_MOTION ? 0.12 : 0.28 * pulse) * panicState.intensity;
    const alarmGrad = fxCtx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.16, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    alarmGrad.addColorStop(0, "rgba(143, 50, 34, 0)");
    alarmGrad.addColorStop(1, `rgba(143, 50, 34, ${alarmAlpha.toFixed(3)})`);
    fxCtx.fillStyle = alarmGrad; fxCtx.fillRect(0, 0, w, h);
  }
  if (psychoState.active) {
    const pPulse = 0.5 + 0.5 * Math.sin(time * 0.028);
    const crushGrad = fxCtx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.14, w * 0.5, h * 0.5, Math.max(w, h) * 0.68);
    crushGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
    crushGrad.addColorStop(0.65, `rgba(45, 4, 4, ${(0.28 + pPulse * 0.22).toFixed(3)})`);
    crushGrad.addColorStop(1, `rgba(5, 0, 0, ${(0.78 + pPulse * 0.18).toFixed(3)})`);
    fxCtx.fillStyle = crushGrad;
    fxCtx.fillRect(0, 0, w, h);
    if (psychoState.flashAlpha > 0.02) {
      fxCtx.fillStyle = psychoState.flashInvert
        ? `rgba(245, 250, 255, ${(psychoState.flashAlpha * 0.85).toFixed(3)})`
        : `rgba(190, 18, 14, ${(psychoState.flashAlpha * 0.58).toFixed(3)})`;
      fxCtx.fillRect(0, 0, w, h);
    }
  }
  if (hallucinationState.flashAlpha > 0.01) {
    fxCtx.fillStyle = `rgba(215, 224, 212, ${(hallucinationState.flashAlpha * 0.72).toFixed(3)})`;
    fxCtx.fillRect(0, 0, w, h);
    const hGrad = fxCtx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.12, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    hGrad.addColorStop(0, "rgba(120, 14, 12, 0)");
    hGrad.addColorStop(1, `rgba(120, 14, 12, ${(hallucinationState.flashAlpha * 0.65).toFixed(3)})`);
    fxCtx.fillStyle = hGrad;
    fxCtx.fillRect(0, 0, w, h);
  }
  drawPeripheralObserverAndReflections(fxCtx, w, h, room, time);
  if (flashlightOn) {
    const sUv = flashlightSpriteRad || Math.min(w, h) * FLASHLIGHT_RATIO;
    drawUVHiddenMarkings(fxCtx, w, h, pointer.x, pointer.y, sUv, time);
  }
  drawCinematicFilmGrain(fxCtx, w, h, time);
  if (blackFade > 0.01) {
    fxCtx.fillStyle = `rgba(1, 2, 1, ${blackFade})`;
    fxCtx.fillRect(0, 0, w, h);
  }
}
function drawMarker2D(x, y, label, color, time) {
  if (x < -1000 || y < -1000 || x > window.innerWidth + 1000 || y > window.innerHeight + 1000) return;
  const pulse = REDUCE_MOTION ? 1 : 1 + Math.sin(time * 0.005) * 0.2;
  fxCtx.save();
  fxCtx.strokeStyle = color; fxCtx.lineWidth = 1.6;
  fxCtx.beginPath(); fxCtx.arc(x, y, 14 * pulse, 0, Math.PI * 2); fxCtx.stroke();
  fxCtx.fillStyle = color;
  fxCtx.beginPath(); fxCtx.arc(x, y, 4, 0, Math.PI * 2); fxCtx.fill();
  fxCtx.font = "11px 'Courier New', monospace";
  const tw = fxCtx.measureText(label).width + 14;
  fxCtx.fillStyle = "rgba(5, 7, 5, 0.88)";
  fxCtx.fillRect(x - tw * 0.5, y + 19, tw, 20);
  fxCtx.strokeStyle = color; fxCtx.strokeRect(x - tw * 0.5, y + 19, tw, 20);
  fxCtx.fillStyle = "#ded6cc"; fxCtx.textAlign = "center";
  fxCtx.fillText(label, x, y + 33);
  fxCtx.restore();
}
const depthNav = document.getElementById("depth-nav");
function buildDepthNav() {
  depthNav.innerHTML = "";
  ROOMS.forEach((r, idx) => {
    const node = document.createElement("div");
    const lockedSecret = r.isSecret && !areMainRoomsCompleted() && !freeMode;
    node.className = `depth-node ${idx === currentRoomIndex ? "active" : ""} ${r.solved ? "solved" : ""} ${r.isSecret ? "secret" : ""} ${lockedSecret ? "locked-secret" : ""}`;
    node.setAttribute("role", "button"); node.setAttribute("tabindex", "0");
    const numStr = idx < 9 ? `0${idx + 1}` : `${idx + 1}`;
    const shortName = lockedSecret ? "ЗАПЕЧАТАНО" : r.title.split(" ")[0];
    node.setAttribute("title", `${numStr} // ${shortName}`);
    node.innerHTML = `<span class="depth-dot"></span>`;
    node.addEventListener("click", () => attemptRoomTransition(idx));
    node.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); attemptRoomTransition(idx); }
    });
    depthNav.appendChild(node);
  });
}
function refreshDepthNavState() {
  const mainDone = areMainRoomsCompleted();
  depthNav.querySelectorAll(".depth-node").forEach((node, idx) => {
    const r = ROOMS[idx];
    const lockedSecret = r.isSecret && !mainDone && !freeMode;
    node.classList.toggle("active", idx === currentRoomIndex);
    node.classList.toggle("solved", r.solved);
    node.classList.toggle("locked-secret", lockedSecret);
    const numStr = idx < 9 ? `0${idx + 1}` : `${idx + 1}`;
    const shortName = lockedSecret ? "ЗАПЕЧАТАНО" : r.title.split(" ")[0];
    node.setAttribute("title", `${numStr} // ${shortName}`);
  });
}
function updateRoomHUD() {
  const room = ROOMS[currentRoomIndex];
  const curStr = currentRoomIndex < 9 ? `0${currentRoomIndex + 1}` : `${currentRoomIndex + 1}`;
  document.getElementById("hud-room-indicator").textContent =
    `ЛОКАЦИЯ ${curStr} / ${ROOMS.length} — ${room.title.toUpperCase()}`;
  document.getElementById("dossier-code").textContent = room.code;
  document.getElementById("dossier-title").textContent = room.title;
  document.getElementById("dossier-text").textContent = room.desc;
  const badge = document.getElementById("puzzle-badge");
  if (room.solved || freeMode) {
    badge.textContent = room.solved ? "ЗАМОК ОТКРЫТ" : "СВОБОДНЫЙ ОБХОД";
    badge.className = "status-badge unlocked";
  } else {
    badge.textContent = "ПРОХОД ЗАБЛОКИРОВАН";
    badge.className = "status-badge";
  }
  refreshDepthNavState();
}
function attemptRoomTransition(targetIdx) {
  if (transition.active || targetIdx === currentRoomIndex) return;
  if (targetIdx < 0 || targetIdx >= ROOMS.length) return;
  const currentRoom = ROOMS[currentRoomIndex];
  const targetRoom = ROOMS[targetIdx];
  if (targetRoom.isSecret && !areMainRoomsCompleted() && !freeMode) {
    audioEngine.playSubterraneanRumble();
    audioEngine.playWallScratching();
    const badge = document.getElementById("puzzle-badge");
    badge.textContent = "НУЖНО ПРОЙТИ ПЕРВЫЕ 5 КОМНАТ";
    badge.className = "status-badge";
    setTimeout(updateRoomHUD, 2400);
    return;
  }
  if (targetIdx > currentRoomIndex && !currentRoom.solved && !freeMode) {
    audioEngine.playSubterraneanRumble();
    openPuzzleModal();
    return;
  }
  if (!isRoomAccessible(targetIdx)) {
    audioEngine.playSubterraneanRumble();
    return;
  }
  audioEngine.playFootsteps();
  transition.active = true;
  transition.phase = "in"; transition.progress = 0;
  transition.targetRoom = targetIdx;
  if (targetIdx < currentRoomIndex) {
    const tr = ROOMS[targetIdx];
    transition.focusX = tr.portal.x; transition.focusY = tr.portal.y;
  } else {
    transition.focusX = currentRoom.portal.x; transition.focusY = currentRoom.portal.y;
  }
}
let focusedBeforeModal = null;
function openModalEl(modalEl) {
  focusedBeforeModal = document.activeElement;
  modalEl.classList.add("open");
  setTimeout(() => {
    const first = modalEl.querySelector('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (first) first.focus();
  }, 60);
}
function closeModalEl(modalEl) {
  modalEl.classList.remove("open");
  if (focusedBeforeModal && focusedBeforeModal.focus) { try { focusedBeforeModal.focus(); } catch (e) {} }
  focusedBeforeModal = null;
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const openModal = document.querySelector(".modal-backdrop.open");
  if (!openModal) return;
  const focusable = openModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusable.length === 0) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
document.querySelectorAll(".modal-backdrop").forEach(m => {
  m.addEventListener("click", (e) => { if (e.target === m) closeModalEl(m); });
});
glCanvas.addEventListener("pointerdown", (e) => {
  unlockPsychoAudioElement();
  pointer.targetX = e.clientX; pointer.targetY = e.clientY;
  view25D.isDragging = true;
  view25D.downX = e.clientX;
  view25D.downY = e.clientY;
  view25D.downLon = view25D.targetLon;
  view25D.downLat = view25D.targetLat;
  view25D.lastX = e.clientX;
  view25D.lastY = e.clientY;
  view25D.lastTime = performance.now();
  view25D.velX = 0;
  view25D.velY = 0;
});
window.addEventListener("pointermove", (e) => {
  if (document.querySelector(".modal-backdrop.open")) return;
  pointer.targetX = e.clientX; pointer.targetY = e.clientY;
  if (!view25D.isDragging) return;
  const factor = camera.fov / 420;
  view25D.targetLon = view25D.downLon + (view25D.downX - e.clientX) * factor;
  view25D.targetLat = view25D.downLat + (e.clientY - view25D.downY) * factor;
  clamp25DAngles();
  const now = performance.now();
  const dtMove = now - view25D.lastTime;
  if (dtMove > 0) {
    const instX = (e.clientX - view25D.lastX) / dtMove;
    const instY = (e.clientY - view25D.lastY) / dtMove;
    view25D.velX = view25D.velX * 0.5 + instX * 0.5;
    view25D.velY = view25D.velY * 0.5 + instY * 0.5;
  }
  view25D.lastX = e.clientX;
  view25D.lastY = e.clientY;
  view25D.lastTime = now;
}, { passive: true });
window.addEventListener("pointerup", () => {
  if (!view25D.isDragging) return;
  view25D.isDragging = false;
  if (performance.now() - view25D.lastTime > 110) {
    view25D.velX = 0;
    view25D.velY = 0;
  } else {
    view25D.velX = Math.max(-1.2, Math.min(1.2, view25D.velX));
    view25D.velY = Math.max(-1.2, Math.min(1.2, view25D.velY));
  }
});
glCanvas.addEventListener("click", (e) => {
  if (transition.active) return;
  if (document.querySelector(".modal-backdrop.open")) return;
  pointer.x = pointer.targetX = e.clientX;
  pointer.y = pointer.targetY = e.clientY;
  pointer.normX = (e.clientX / window.innerWidth - 0.5) * 2;
  pointer.normY = (e.clientY / window.innerHeight - 0.5) * 2;
  const w = window.innerWidth, h = window.innerHeight;
  const room = ROOMS[currentRoomIndex];
  updateWorldPlaneLayout();
  const t = getOverlayTransform(w, h);
  const artPosClick = projectRoomNormToScreen(room.artifact.x, room.artifact.y, w, h);
  if (Math.hypot(e.clientX - artPosClick.x, e.clientY - artPosClick.y) < 90) { openPuzzleModal(); return; }
  if (room.clueProp) {
    const cpPosClick = projectRoomNormToScreen(room.clueProp.x, room.clueProp.y, w, h);
    if (Math.hypot(e.clientX - cpPosClick.x, e.clientY - cpPosClick.y) < 90) {
      audioEngine.playTick();
      openPuzzleModal();
      const fb = document.getElementById("modal-feedback");
      if (fb) fb.textContent = `УЛИКА: ${room.clueProp.clueText}`;
      return;
    }
  }
  const portPosClick = projectRoomNormToScreen(room.portal.x, room.portal.y, w, h);
  if (Math.hypot(e.clientX - portPosClick.x, e.clientY - portPosClick.y) < 90) {
    attemptRoomTransition((currentRoomIndex + 1) % ROOMS.length); return;
  }
  const now = performance.now();
  panicState.dread = Math.min(1.0, panicState.dread + 0.14);
  const effectiveChance = PANIC_CHANCE_PER_CLICK + panicState.dread * 0.12;
  if (Math.random() < effectiveChance) triggerPanicEpisode(now);
});
let lastWheelTime = 0;
window.addEventListener("wheel", (e) => {
  const now = performance.now();
  if (now - lastWheelTime < 1100) return;
  if (document.querySelector(".modal-backdrop.open")) return;
  if (e.deltaY > 25) { lastWheelTime = now; attemptRoomTransition(Math.min(ROOMS.length - 1, currentRoomIndex + 1)); }
  else if (e.deltaY < -25) { lastWheelTime = now; attemptRoomTransition(Math.max(0, currentRoomIndex - 1)); }
}, { passive: true });
const IS_DEBUG_MODE = new URLSearchParams(window.location.search).get("debug") === "1";
window.addEventListener("keydown", (e) => {
  if (e.target && e.target.closest && e.target.closest("input, textarea, select")) return;
  const k = e.key.toLowerCase();
  if (k === "f" || k === "а") document.getElementById("btn-toggle-flashlight").click();
  if (k === "i" || k === "ш") toggleItemsCarousel();
  if (IS_DEBUG_MODE && (k === "h" || k === "р")) triggerHallucinationNow();
  if (k === "p" || k === "з") { startPsychoMode(); }
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop.open").forEach(m => closeModalEl(m));
  }
});
function triggerPanicEpisode(now = performance.now()) {
  if (panicState.active) return;
  if (now - panicState.lastTriggeredAt < PANIC_COOLDOWN_MS) return;
  const room0 = ROOMS[0];
  if (room0.id === 0 && room0.tapePlaying && !room0.tapeFinished && currentRoomIndex === 0) return;
  panicState.active = true;
  panicState.startedAt = now;
  panicState.lastTriggeredAt = now;
  panicState.intensity = 1.0;
  panicState.dread = 0;
  panicEpisodesCount += 1;
  saveProgress();
  if (audioEngine.enabled) audioEngine.playPanicBurst();
  spawnShadowEntity(true);
}
function spawnShadowEntity(force = false) {
  if (!shadowEntity || !shadowEntity.userData || !Array.isArray(shadowEntity.userData.corners)) return;
  const corners = shadowEntity.userData.corners;
  corners.forEach(c => {
    if (!c.enabled || !c.anchor) return;
    if (force || Math.random() < 0.7) {
      c.growth = Math.max(c.growth, force ? 0.65 : 0.38);
      c.disperse = 0.0;
      c.uniforms.uSeed.value = c.anchor.id * 31.4 + Math.random() * 15.0;
    }
  });
  if (audioEngine.enabled) audioEngine.playSubterraneanRumble();
}
let entitySpawnTimeout = null;
function scheduleNextShadowEntitySpawn() {
  if (entitySpawnTimeout) clearTimeout(entitySpawnTimeout);
  const nextDelayMs = 10000 + Math.floor(Math.random() * 4001); 
  entitySpawnTimeout = setTimeout(() => {
    if (!document.hidden &&
        document.getElementById("intro-screen").classList.contains("hidden") &&
        !transition.active) {
      if (Math.random() < 0.40) spawnShadowEntity(false);
    }
    scheduleNextShadowEntitySpawn();
  }, nextDelayMs);
}
scheduleNextShadowEntitySpawn();
function openPuzzleModal() {
  const room = ROOMS[currentRoomIndex];
  const modal = document.getElementById("puzzle-modal");
  document.getElementById("modal-tag").textContent = room.code;
  document.getElementById("modal-title").textContent = room.puzzleTitle;
  document.getElementById("modal-desc").textContent = room.puzzleDesc;
  const container = document.getElementById("modal-interactive");
  const feedback = document.getElementById("modal-feedback");
  container.innerHTML = "";
  const appliedForRoom = appliedItemIds
    .map(id => ROOM_COLLECTIBLE_ITEMS.find(x => x.id === id && x.appliesToRoomId === currentRoomIndex))
    .filter(Boolean);
  const appliedBar = document.createElement("div");
  appliedBar.className = "puzzle-applied-box";
  appliedBar.innerHTML = `<span>ПРИМЕНЕНО: <strong id="puzzle-applied-slot-value" style="color:var(--amber-glow);">${appliedForRoom.length ? appliedForRoom.map(x => `${x.shortLabel} (${x.applyNote})`).join(" + ") : "НЕ ВЫБРАН"}</strong></span><button type="button" class="hud-btn" id="btn-puzzle-pick-item">ПРЕДМЕТЫ</button>`;
  container.appendChild(appliedBar);
  appliedBar.querySelector("#btn-puzzle-pick-item").addEventListener("click", () => {
    closeModalEl(modal);
    toggleItemsCarousel(true);
  });
  feedback.textContent = room.solved ? "МЕХАНИЗМ УЖЕ РАЗБЛОКИРОВАН." : "Осмотрите поверхности комнаты лучом фонаря.";
  if (room.puzzleType === "frequency") {
    let cur = room.solved ? room.targetFreq : 390;
    container.innerHTML = `
      <div class="puzzle-row"><span>ЧАСТОТА ТОНВАЛА:</span><strong id="freq-rd" style="color:var(--amber-glow); font-size:16px;">${cur} Гц</strong></div>
      <input type="range" id="freq-sl" min="350" max="500" step="1" value="${cur}">
      <div style="margin-top:12px; display:flex; justify-content:space-between; gap:8px;">
        <button class="btn" id="btn-replay-tape" style="${room.solved ? '' : 'display:none;'}">ПОВТОРИТЬ ПЛЁНКУ</button>
        <button class="btn btn-primary" id="btn-chk" style="margin-left:auto;">ЗАПУСТИТЬ КАТУШКИ</button>
      </div>`;
    const sl = container.querySelector("#freq-sl");
    const rd = container.querySelector("#freq-rd");
    sl.addEventListener("input", () => { rd.textContent = `${sl.value} Гц`; audioEngine.playTick(); });
    const replayBtn = container.querySelector("#btn-replay-tape");
    if (replayBtn) replayBtn.addEventListener("click", () => {
      room.tapePlaying = true; room.tapeFinished = false;
      closeModalEl(modal);
      if (tapeVideo) { tapeVideo.currentTime = 0; syncTapeVideo(); }
    });
    container.querySelector("#btn-chk").addEventListener("click", () => {
      if (parseInt(sl.value, 10) === room.targetFreq) {
        room.tapePlaying = true; room.tapeFinished = false;
        solveCurrentRoom("Катушки запущены.");
        setTimeout(() => { closeModalEl(modal); if (tapeVideo) { tapeVideo.currentTime = 0; syncTapeVideo(); } }, 400);
      } else { audioEngine.playWallScratching(); feedback.textContent = "Неверная частота. Осмотрите стену слева."; }
    });
  } else if (room.puzzleType === "roman_code" || room.puzzleType === "roman_code_extended") {
    const syms = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
    const st = room.solved ? [...room.targetCode] : ["I", "I", "I", "I"];
    const wrap = document.createElement("div"); wrap.className = "code-slots";
    st.forEach((s, i) => {
      const b = document.createElement("button"); b.className = "code-slot-btn"; b.textContent = s;
      b.addEventListener("click", () => { st[i] = syms[(syms.indexOf(st[i]) + 1) % syms.length]; b.textContent = st[i]; audioEngine.playTick(); });
      wrap.appendChild(b);
    });
    const cb = document.createElement("button");
    cb.className = "btn btn-primary"; cb.style.width = "100%"; cb.textContent = "ПРОВЕРНУТЬ ЗАСОВ";
    cb.addEventListener("click", () => {
      if (st.join("-") === room.targetCode.join("-")) solveCurrentRoom("Знаки совпали. Замок открыт.");
      else { audioEngine.playWallScratching(); feedback.textContent = "Замок заклинило. Сверьтесь с вырезанными цифрами на поверхности."; }
    });
    container.appendChild(wrap); container.appendChild(cb);
  } else if (room.puzzleType === "weights") {
    const weights = [{ kg: 2, side: "L" }, { kg: 4, side: room.solved ? "L" : "R" }, { kg: 6, side: "R" }];
    const renderW = () => {
      const l = weights.filter(x => x.side === "L").reduce((a, b) => a + b.kg, 0);
      const r = weights.filter(x => x.side === "R").reduce((a, b) => a + b.kg, 0);
      container.innerHTML = `
        <div class="puzzle-row"><span>ЛЕВАЯ (Л): <strong>${l} КГ</strong></span><span>ПРАВАЯ (П): <strong>${r} КГ</strong></span></div>
        <div class="scale-pan-group" id="w-grid"></div>
        <button class="btn btn-primary" id="btn-w" style="width:100%; margin-top:8px;">ОСВОБОДИТЬ СТОПОР</button>`;
      const grid = container.querySelector("#w-grid");
      weights.forEach(w => {
        const card = document.createElement("div"); card.className = "weight-card";
        card.innerHTML = `<div style="font-size:14px; font-weight:bold; margin-bottom:6px;">ГИРЯ ${w.kg}КГ</div><button class="hud-btn" style="width:100%">${w.side === "L" ? "ЛЕВАЯ" : "ПРАВАЯ"}</button>`;
        card.querySelector("button").addEventListener("click", () => {
          w.side = w.side === "L" ? "R" : "L"; audioEngine.playSteelChains(); renderW();
        });
        grid.appendChild(card);
      });
      container.querySelector("#btn-w").addEventListener("click", () => {
        if (l === 6 && r === 6) solveCurrentRoom("Весы в равновесии. Люк открыт.");
        else { audioEngine.playWallScratching(); feedback.textContent = "Перекос. Сверьтесь с отметкой на простыне."; }
      });
    };
    renderW();
  } else if (room.puzzleType === "dosage") {
    let dA = room.solved ? room.targetA : 0, dB = room.solved ? room.targetB : 0;
    const renderD = () => {
      container.innerHTML = `
        <div class="puzzle-row"><span>КОЛБА А: <strong>${dA}</strong></span><button class="hud-btn" id="ba">+1</button></div>
        <div class="puzzle-row"><span>КОЛБА B: <strong>${dB}</strong></span><button class="hud-btn" id="bb">+1</button></div>
        <div style="display:flex; gap:8px; margin-top:12px;">
          <button class="btn" id="br" style="flex:1;">СБРОС</button>
          <button class="btn btn-primary" id="bi" style="flex:2;">ПОДАТЬ</button>
        </div>`;
      container.querySelector("#ba").addEventListener("click", () => { dA = (dA + 1) % 7; audioEngine.playTick(); renderD(); });
      container.querySelector("#bb").addEventListener("click", () => { dB = (dB + 1) % 7; audioEngine.playTick(); renderD(); });
      container.querySelector("#br").addEventListener("click", () => { dA = 0; dB = 0; audioEngine.playTick(); renderD(); });
      container.querySelector("#bi").addEventListener("click", () => {
        if (dA === room.targetA && dB === room.targetB) solveCurrentRoom("Давление стабильно. Шлюз открыт.");
        else { audioEngine.playWallScratching(); feedback.textContent = "Неверная доза. Осмотрите кафель за столом."; }
      });
    };
    renderD();
  } else if (room.puzzleType === "valve") {
    let seq = [];
    const renderV = () => {
      container.innerHTML = `
        <div class="puzzle-row"><span>ОБОРОТЫ:</span><strong style="color:var(--amber-glow);">${seq.join(" → ") || "НЕТ"}</strong></div>
        <div style="display:flex; gap:8px; margin-bottom:12px;">
          <button class="btn" id="vr" style="flex:1;">↻ ВПРАВО (R)</button>
          <button class="btn" id="vl" style="flex:1;">↺ ВЛЕВО (L)</button>
          <button class="hud-btn" id="vrs">СБРОС</button>
        </div>
        <input type="text" id="b-msg" maxlength="80" placeholder="Сообщение в эфир..." style="width:100%; padding:9px; background:#050705; border:1px solid var(--mold-green); color:var(--bone-white); font-family:inherit; margin-bottom:8px;">
        <button class="btn btn-primary" id="bs" style="width:100%;">ОТПРАВИТЬ СИГНАЛ</button>`;
      const chk = () => {
        if (seq.join(",") === room.targetSequence.join(",")) solveCurrentRoom("Гермошлюз разгерметизирован. Путь в секретные сектора открыт.");
        else if (seq.length >= room.targetSequence.length) {
          audioEngine.playWallScratching(); feedback.textContent = "Клапан сорвался. Осмотрите металл у штурвала.";
          seq = []; setTimeout(renderV, 500);
        }
      };
      container.querySelector("#vr").addEventListener("click", () => { seq.push("R"); audioEngine.playSteelChains(); renderV(); chk(); });
      container.querySelector("#vl").addEventListener("click", () => { seq.push("L"); audioEngine.playSteelChains(); renderV(); chk(); });
      container.querySelector("#vrs").addEventListener("click", () => { seq = []; renderV(); });
      container.querySelector("#bs").addEventListener("click", () => {
        const msg = container.querySelector("#b-msg").value.trim();
        audioEngine.playSteelChains();
        feedback.textContent = msg ? `СИГНАЛ УШЁЛ: «${msg}»` : "АВАРИЙНЫЙ МАЯК ОТПРАВЛЕН.";
      });
    };
    renderV();
  } else if (room.puzzleType === "text_code") {
    const val = room.solved ? room.targetWord : "";
    container.innerHTML = `
      <div class="puzzle-row"><span>НАДПИСЬ НА СТЕНЕ:</span></div>
      <input type="text" id="secret-word-inp" maxlength="30" value="${val}" placeholder="${room.placeholder || 'Введите фразу...'}"
             style="width:100%; padding:10px; background:#050705; border:1px solid var(--mold-green); color:var(--bone-white); font-family:inherit; font-size:15px; letter-spacing:2px; text-transform:uppercase; margin-bottom:10px;">
      <button class="btn btn-primary" id="btn-word-chk" style="width:100%;">ПОДТВЕРДИТЬ ФРАЗУ</button>
    `;
    const inp = container.querySelector("#secret-word-inp");
    const submit = () => {
      const normalized = inp.value.trim().toUpperCase().replace(/\s+/g, " ");
      if (normalized === room.targetWord) {
        solveCurrentRoom("Засов архива поддался. Проход открыт.");
      } else {
        audioEngine.playWallScratching();
        feedback.textContent = "Неверная фраза. Осветите правую стену над водой.";
      }
    };
    container.querySelector("#btn-word-chk").addEventListener("click", submit);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  } else if (room.puzzleType === "pin_digits" || room.puzzleType === "procedural_pin") {
    const len = room.targetPin.length;
    const curPin = room.solved ? [...room.targetPin] : Array(len).fill(0);
    const wrap = document.createElement("div"); wrap.className = "code-slots";
    curPin.forEach((digit, idx) => {
      const btn = document.createElement("button"); btn.className = "code-slot-btn"; btn.textContent = String(digit);
      btn.addEventListener("click", () => {
        curPin[idx] = (curPin[idx] + 1) % 10;
        btn.textContent = String(curPin[idx]);
        audioEngine.playTick();
      });
      wrap.appendChild(btn);
    });
    const submitBtn = document.createElement("button");
    submitBtn.className = "btn btn-primary"; submitBtn.style.width = "100%"; submitBtn.textContent = "СНЯТЬ БЛОКИРОВКУ";
    submitBtn.addEventListener("click", () => {
      if (curPin.join("-") === room.targetPin.join("-")) solveCurrentRoom("Шифр принят. Механизм разблокирован.");
      else { audioEngine.playWallScratching(); feedback.textContent = "Неверный шифр. Проведите фонарём по стенам, полу и потолку."; }
    });
    container.appendChild(wrap); container.appendChild(submitBtn);
  }
  openModalEl(modal);
}
function triggerLockHapticFeedback() {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([75, 55, 130]);
    } catch (e) {}
  }
}
function playMechanismUnlockClank() {
  if (!audioEngine.ctx || !audioEngine.enabled) return;
  const now = audioEngine.ctx.currentTime;
  [0, 0.14, 0.29].forEach((offset, idx) => {
    const t = now + offset;
    const osc = audioEngine.ctx.createOscillator();
    osc.type = idx === 1 ? "square" : "sawtooth";
    const startFreq = idx === 0 ? 195 : (idx === 1 ? 132 : 86);
    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(idx === 2 ? 34 : 58, t + 0.16);
    const bp = audioEngine.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(idx === 0 ? 1150 : 680, t);
    bp.Q.value = 6.5;
    const g = audioEngine.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(idx === 2 ? 0.55 : 0.42, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.19);
    osc.connect(bp);
    bp.connect(g);
    g.connect(audioEngine.dryGain);
    g.connect(audioEngine.convolver);
    osc.start(t);
    osc.stop(t + 0.21);
  });
  audioEngine.playSteelChains(0);
}
const chamberCutsceneWrap = document.getElementById("chamber-cutscene-wrap");
const chamberCutsceneVideo = document.getElementById("chamber-cutscene-video");
let chamberCutscenePlaying = false;
function playChamberCutscene() {
  if (!chamberCutsceneWrap || !chamberCutsceneVideo) return;
  chamberCutscenePlaying = true;
  if (tapeVideo && !tapeVideo.paused) tapeVideo.pause();
  if (tapeVideoWrap) tapeVideoWrap.classList.remove("playing");
  chamberCutsceneWrap.classList.add("playing");
  chamberCutsceneVideo.muted = !audioEngine.enabled;
  try { chamberCutsceneVideo.currentTime = 0; } catch (e) {}
  const p = chamberCutsceneVideo.play();
  if (p && typeof p.catch === "function") p.catch(() => {});
}
function stopChamberCutscene() {
  chamberCutscenePlaying = false;
  if (chamberCutsceneVideo && !chamberCutsceneVideo.paused) {
    try { chamberCutsceneVideo.pause(); } catch (e) {}
  }
  if (chamberCutsceneWrap) chamberCutsceneWrap.classList.remove("playing");
}
if (chamberCutsceneVideo) {
  chamberCutsceneVideo.addEventListener("ended", () => {
    stopChamberCutscene();
    if (ROOMS.every(r => r.solvedOnce)) {
      setTimeout(() => openFinalModalWithSmartDefault(), 900);
    }
  });
}
function solveCurrentRoom(msg) {
  const room = ROOMS[currentRoomIndex];
  const alreadySolvedOnce = Boolean(room.solvedOnce);
  room.solved = true;
  room.solvedOnce = true;
  stopPsychoMode();
  playMechanismUnlockClank();
  triggerLockHapticFeedback();
  document.getElementById("modal-feedback").textContent = msg;
  updateRoomHUD();
  saveProgress();
  if (room.id === 7) {
    const pModal = document.getElementById("puzzle-modal");
    if (pModal) closeModalEl(pModal);
    setTimeout(() => playChamberCutscene(), 350);
    return;
  }
  if (!alreadySolvedOnce && ROOMS.every(r => r.solvedOnce)) {
    setTimeout(() => openFinalModalWithSmartDefault(), 1400);
  }
}
const introBgm = document.getElementById("intro-bgm");
let introBgmStarted = false;
let introProceduralMixActive = false;
function startIntroProceduralLayer() {
  if (introProceduralMixActive) return;
  audioEngine.init();
  initWhisperStereoTracks();
  if (!audioEngine.ctx || !audioEngine.enabled) return;
  introProceduralMixActive = true;
  if (audioEngine.master) {
    audioEngine.master.gain.setTargetAtTime(0.42, audioEngine.ctx.currentTime, 0.25);
  }
  audioEngine.playHeartbeatPulse(0.45);
  setTimeout(() => {
    if (!document.getElementById("intro-screen").classList.contains("hidden") && audioEngine.enabled) {
      audioEngine.playWhisper();
    }
  }, 600);
}
function stopIntroProceduralLayer() {
  introProceduralMixActive = false;
  if (audioEngine.ctx && audioEngine.master) {
    audioEngine.master.gain.setTargetAtTime(
      audioEngine.enabled ? 1.38 : 0.0001,
      audioEngine.ctx.currentTime,
      0.25
    );
  }
}
function armAndLoadIntroBgm() {
  if (!introBgm) return;
  introBgm.preload = "metadata";
  introBgm.loop = true;
  introBgm.volume = 0.56; 
  const attemptPlay = () => {
    if (!introBgm || document.getElementById("intro-screen").classList.contains("hidden")) return;
    introBgm.volume = 0.56;
    const p = introBgm.play();
    if (p && typeof p.then === "function") {
      p.then(() => { introBgmStarted = true; }).catch(() => {});
    }
  };
  attemptPlay();
  window.addEventListener("DOMContentLoaded", attemptPlay, { once: true });
  window.addEventListener("load", attemptPlay, { once: true });
  const unlockOnInteraction = () => {
    if (document.getElementById("intro-screen").classList.contains("hidden")) return;
    startIntroProceduralLayer();
    attemptPlay();
    if (introBgmStarted || !introBgm.paused) {
      window.removeEventListener("pointerdown", unlockOnInteraction);
      window.removeEventListener("keydown", unlockOnInteraction);
      window.removeEventListener("touchstart", unlockOnInteraction);
    }
  };
  window.addEventListener("pointerdown", unlockOnInteraction, { passive: true });
  window.addEventListener("keydown", unlockOnInteraction, { passive: true });
  window.addEventListener("touchstart", unlockOnInteraction, { passive: true });
}
function fadeOutIntroBgm() {
  stopIntroProceduralLayer();
  if (!introBgm) return;
  const step = 0.05;
  const timer = setInterval(() => {
    if (!introBgm || introBgm.volume <= step) {
      clearInterval(timer);
      if (introBgm) {
        introBgm.volume = 0;
        introBgm.pause();
      }
      return;
    }
    introBgm.volume = Math.max(0, introBgm.volume - step);
  }, 55);
}
const introFogCanvas = document.getElementById("intro-fog-canvas");
const introFogCtx = introFogCanvas ? introFogCanvas.getContext("2d") : null;
const fogNoiseCanvas = document.createElement("canvas");
fogNoiseCanvas.width = 256;
fogNoiseCanvas.height = 144;
const fogNoiseCtx = fogNoiseCanvas.getContext("2d");
const fogNoiseImg = fogNoiseCtx.createImageData(256, 144);
const GRID_W = 32;
const GRID_H = 18;
const baseGrid = new Float32Array(GRID_W * GRID_H);
for (let i = 0; i < baseGrid.length; i++) {
  baseGrid[i] = Math.random();
}
function samplePeriodicValue(gx, gy, w, h) {
  const xi = ((Math.floor(gx) % w) + w) % w;
  const yi = ((Math.floor(gy) % h) + h) % h;
  const xf = gx - Math.floor(gx);
  const yf = gy - Math.floor(gy);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x1 = (xi + 1) % w;
  const y1 = (yi + 1) % h;
  const v00 = baseGrid[yi * w + xi];
  const v10 = baseGrid[yi * w + x1];
  const v01 = baseGrid[y1 * w + xi];
  const v11 = baseGrid[y1 * w + x1];
  const a = v00 + (v10 - v00) * u;
  const b = v01 + (v11 - v01) * u;
  return a + (b - a) * v;
}
function fbmFog(nx, ny, t) {
  const warpX = (samplePeriodicValue(nx * 5.0 + t * 0.045, ny * 4.0 - t * 0.02, GRID_W, GRID_H) - 0.5) * 1.45;
  const warpY = (samplePeriodicValue(nx * 4.5 - t * 0.03, ny * 5.0 + t * 0.038, GRID_W, GRID_H) - 0.5) * 1.25;
  let sum = 0;
  let amp = 0.55;
  let freq = 4.2;
  let norm = 0;
  for (let oct = 0; oct < 4; oct++) {
    const sx = (nx + warpX * (0.28 + oct * 0.08)) * freq + t * (0.06 + oct * 0.025) * (oct % 2 === 0 ? 1 : -0.7);
    const sy = (ny + warpY * (0.24 + oct * 0.07)) * freq + Math.sin(t * 0.03 + oct) * 0.35;
    sum += samplePeriodicValue(sx, sy, GRID_W, GRID_H) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}
const fogWisps = Array.from({ length: 22 }, (_, i) => ({
  x: Math.random(),
  y: 0.22 + Math.random() * 0.58,
  rx: 0.14 + Math.random() * 0.22,
  ry: 0.035 + Math.random() * 0.075,
  vx: (0.008 + Math.random() * 0.014) * (i % 2 === 0 ? 1 : -1),
  phase: Math.random() * Math.PI * 2,
  alpha: 0.05 + Math.random() * 0.09,
  tint: i % 3 === 0 ? "185, 196, 178" : (i % 3 === 1 ? "158, 168, 152" : "195, 145, 112")
}));
let lastFogTime = performance.now();
let introFogFrameParity = 0;
function resizeIntroFog() {
  if (!introFogCanvas || !introFogCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  introFogCanvas.width = Math.floor(window.innerWidth * dpr);
  introFogCanvas.height = Math.floor(window.innerHeight * dpr);
  introFogCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeIntroFog);
resizeIntroFog();
function renderIntroFog(now) {
  const introEl = document.getElementById("intro-screen");
  if (!introEl || introEl.classList.contains("hidden") || !introFogCanvas || !introFogCtx) {
    lastFogTime = now;
    requestAnimationFrame(renderIntroFog);
    return;
  }
  const dtSec = Math.min(0.08, (now - lastFogTime) / 1000);
  lastFogTime = now;
  const t = now * 0.001;
  const w = window.innerWidth;
  const h = window.innerHeight;
  introFogFrameParity = (introFogFrameParity + 1) & 1;
  if (introFogFrameParity === 1) {
    const data = fogNoiseImg.data;
    const nw = fogNoiseCanvas.width;
    const nh = fogNoiseCanvas.height;
    for (let y = 0; y < nh; y++) {
      const ny = y / nh;
      const bandWeight = 0.55 + 0.45 * Math.exp(-Math.pow((ny - 0.52) / 0.28, 2));
      for (let x = 0; x < nw; x++) {
        const nx = x / nw;
        const nVal = fbmFog(nx, ny, t);
        const shaped = Math.pow(Math.max(0, (nVal - 0.34) / 0.58), 1.65);
        const alphaByte = Math.min(255, Math.floor(shaped * bandWeight * 175));
        const idx = (y * nw + x) * 4;
        data[idx]     = 176 + Math.floor(shaped * 24);
        data[idx + 1] = 184 + Math.floor(shaped * 20);
        data[idx + 2] = 172 + Math.floor(shaped * 14);
        data[idx + 3] = alphaByte;
      }
    }
    fogNoiseCtx.putImageData(fogNoiseImg, 0, 0);
  }
  introFogCtx.clearRect(0, 0, w, h);
  introFogCtx.save();
  introFogCtx.filter = "blur(10px)";
  introFogCtx.globalAlpha = 0.86;
  introFogCtx.drawImage(fogNoiseCanvas, 0, 0, w, h);
  introFogCtx.restore();
  introFogCtx.save();
  for (let i = 0; i < fogWisps.length; i++) {
    const sp = fogWisps[i];
    sp.x += sp.vx * dtSec;
    if (sp.x > 1.25) sp.x = -0.25;
    if (sp.x < -0.25) sp.x = 1.25;
    const cx = sp.x * w;
    const cy = (sp.y + Math.sin(t * 0.55 + sp.phase) * 0.025) * h;
    const radX = sp.rx * w;
    const radY = Math.max(24, sp.ry * h);
    const grad = introFogCtx.createRadialGradient(cx, cy, radY * 0.08, cx, cy, radX);
    const pulseAlpha = sp.alpha * (0.75 + 0.25 * Math.sin(t * 0.9 + sp.phase));
    grad.addColorStop(0, `rgba(${sp.tint}, ${pulseAlpha.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(${sp.tint}, ${(pulseAlpha * 0.42).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${sp.tint}, 0)`);
    introFogCtx.fillStyle = grad;
    introFogCtx.beginPath();
    introFogCtx.ellipse(cx, cy, radX, radY, Math.sin(t * 0.2 + sp.phase) * 0.06, 0, Math.PI * 2);
    introFogCtx.fill();
  }
  introFogCtx.restore();
  requestAnimationFrame(renderIntroFog);
}
requestAnimationFrame(renderIntroFog);
armAndLoadIntroBgm();
document.getElementById("btn-enter-house").addEventListener("click", () => {
  const introEl = document.getElementById("intro-screen");
  const preloaderEl = document.getElementById("preloader-screen");
  if (preloaderEl) preloaderEl.style.display = "none";
  if (introEl) introEl.classList.add("hidden");
  fadeOutIntroBgm();
  audioEngine.init();
  const sBtn = document.getElementById("btn-toggle-sound");
  if (sBtn) {
    sBtn.textContent = "ЗВУК: ВКЛ";
    sBtn.classList.add("active");
    sBtn.setAttribute("aria-pressed", "true");
  }
  if (tapeVideo) tapeVideo.muted = false;
  syncTapeVideo();
  resizeAll();
  unlockPsychoAudioElement();
  resetPsychoTimerForRoom(currentRoomIndex);
  setTimeout(() => { spawnShadowEntity(true); audioEngine.playWallScratching(); }, 600);
});
document.getElementById("btn-open-puzzle").addEventListener("click", openPuzzleModal);
document.getElementById("btn-close-puzzle").addEventListener("click", () => closeModalEl(document.getElementById("puzzle-modal")));
document.getElementById("btn-toggle-flashlight").addEventListener("click", (e) => {
  flashlightOn = !flashlightOn;
  e.target.textContent = `ФОНАРЬ [F]: ${flashlightOn ? "ВКЛ" : "ВЫКЛ"}`;
  e.target.classList.toggle("active", flashlightOn);
  e.target.setAttribute("aria-pressed", String(flashlightOn));
  saveProgress();
});
document.getElementById("btn-toggle-freemode").addEventListener("click", (e) => {
  freeMode = !freeMode;
  e.target.textContent = `РЕЖИМ: ${freeMode ? "СВОБОДНЫЙ" : "КВЕСТ"}`;
  e.target.classList.toggle("active", freeMode);
  e.target.setAttribute("aria-pressed", String(freeMode));
  updateRoomHUD();
  saveProgress();
});
document.getElementById("btn-toggle-sound").addEventListener("click", (e) => {
  const on = audioEngine.toggle();
  if (tapeVideo) tapeVideo.muted = !on;
  e.target.textContent = `ЗВУК: ${on ? "ВКЛ" : "ВЫКЛ"}`;
  e.target.classList.toggle("active", on);
  e.target.setAttribute("aria-pressed", String(on));
});
document.getElementById("btn-prev-room").addEventListener("click", () =>
  attemptRoomTransition(Math.max(0, currentRoomIndex - 1)));
document.getElementById("btn-next-room").addEventListener("click", () =>
  attemptRoomTransition((currentRoomIndex + 1) % ROOMS.length));
document.getElementById("btn-ending-loop").addEventListener("click", () => renderEndingModal("loop"));
document.getElementById("btn-ending-archive").addEventListener("click", () => renderEndingModal("archive"));
document.getElementById("btn-ending-break").addEventListener("click", () => renderEndingModal("break"));
document.getElementById("btn-close-final").addEventListener("click", () => closeModalEl(document.getElementById("final-modal")));
document.getElementById("btn-reset-progress").addEventListener("click", () => {
  resetProgress();
  ROOMS.forEach(r => { r.solved = false; r.solvedOnce = false; r.tapePlaying = false; r.tapeFinished = false; });
  unlockedEndings = [];
  selectedEndingId = "loop";
  panicEpisodesCount = 0;
  basementDescendedOnce = false;
  collectedItemIds = [];
  appliedItemIds = [];
  itemsCarouselStep = 0;
  itemsCarouselVirtualStep = 0;
  syncItemsHudBadge();
  currentRoomIndex = 0;
  freeMode = false;
  const fBtn = document.getElementById("btn-toggle-freemode");
  fBtn.textContent = "РЕЖИМ: КВЕСТ";
  fBtn.classList.remove("active");
  fBtn.setAttribute("aria-pressed", "false");
  if (tapeVideo) { tapeVideo.pause(); tapeVideo.currentTime = 0; if (tapeVideoWrap) tapeVideoWrap.classList.remove("playing"); }
  closeModalEl(document.getElementById("final-modal"));
  applyRoomTexture(0);
  updateRoomHUD();
  saveProgress();
});
function handleTabBlurAudio(hidden) {
  if (!audioEngine.ctx || !audioEngine.master) return;
  const now = audioEngine.ctx.currentTime;
  if (hidden) {
    audioEngine.master.gain.cancelScheduledValues(now);
    audioEngine.master.gain.setTargetAtTime(0.0001, now, 0.04);
    stopHallucinationHeartbeat();
    setTimeout(() => {
      if (document.hidden && audioEngine.ctx && audioEngine.ctx.state === "running") {
        audioEngine.ctx.suspend().catch(() => {});
      }
    }, 140);
  } else {
    const resumeAudio = () => {
      if (!audioEngine.ctx || !audioEngine.master) return;
      const t = audioEngine.ctx.currentTime;
      const targetGain = audioEngine.enabled ? (introProceduralMixActive ? 0.38 : 0.88) : 0.0001;
      audioEngine.master.gain.cancelScheduledValues(t);
      audioEngine.master.gain.setValueAtTime(0.0001, t);
      audioEngine.master.gain.setTargetAtTime(targetGain, t + 0.05, 0.12);
      if (hallucinationState.phase !== "idle") startHallucinationHeartbeat();
    };
    if (audioEngine.ctx.state === "suspended") {
      audioEngine.ctx.resume().then(resumeAudio).catch(() => {});
    } else {
      resumeAudio();
    }
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    saveProgress();
    handleTabBlurAudio(true);
    if (tapeVideo && !tapeVideo.paused) tapeVideo.pause();
    editor360ActiveObjects.forEach(o => { if (o.video && !o.video.paused) o.video.pause(); });
    if (chamberCutsceneVideo && !chamberCutsceneVideo.paused) chamberCutsceneVideo.pause();
    if (psychoBgm && !psychoBgm.paused) psychoBgm.pause();
    stopAllPanningWhispers();
  } else {
    handleTabBlurAudio(false);
    syncTapeVideo();
    if (psychoState.active && psychoBgm && psychoBgm.paused) { psychoBgm.play().catch(() => {}); }
    if (chamberCutscenePlaying && chamberCutsceneVideo && chamberCutsceneVideo.paused) {
      const p = chamberCutsceneVideo.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  }
});
window.addEventListener("pagehide", () => {
  saveProgress();
  audioEngine.destroy();
  if (entitySpawnTimeout) clearTimeout(entitySpawnTimeout);
});
glCanvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  document.getElementById("fatal-overlay").classList.add("visible");
});
glCanvas.addEventListener("webglcontextrestored", () => {
  document.getElementById("fatal-overlay").classList.remove("visible");
});
loadProgress();
resetPsychoTimerForRoom(currentRoomIndex);
tryAutoLoadImages();
applyRoomTexture(currentRoomIndex);
buildDepthNav();
updateRoomHUD();
ensureFlashlightSprite();
const fBtnInit = document.getElementById("btn-toggle-flashlight");
fBtnInit.textContent = `ФОНАРЬ [F]: ${flashlightOn ? "ВКЛ" : "ВЫКЛ"}`;
fBtnInit.classList.toggle("active", flashlightOn);
fBtnInit.setAttribute("aria-pressed", String(flashlightOn));
const fmBtnInit = document.getElementById("btn-toggle-freemode");
fmBtnInit.textContent = `РЕЖИМ: ${freeMode ? "СВОБОДНЫЙ" : "КВЕСТ"}`;
fmBtnInit.classList.toggle("active", freeMode);
fmBtnInit.setAttribute("aria-pressed", String(freeMode));
requestAnimationFrame(animate);
syncTapeVideo();
const BOOTS_FALLBACK_PNG = "data:image/png;base64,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";
function makeItemPlaceholderPng(labelText, tintHex) {
  const c = document.createElement("canvas");
  c.width = 360;
  c.height = 260;
  const g = c.getContext("2d");
  g.clearRect(0, 0, c.width, c.height);
  g.save();
  g.translate(180, 130);
  g.fillStyle = "rgba(18, 22, 18, 0.86)";
  g.strokeStyle = tintHex || "#8f9e8c";
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(-110, -54, 220, 108, 12);
  g.fill();
  g.stroke();
  g.fillStyle = "#d0cbc0";
  g.font = "bold 16px 'Courier New', monospace";
  g.textAlign = "center";
  g.fillText(labelText, 0, 6);
  g.restore();
  return c.toDataURL("image/png");
}
const ROOM_COLLECTIBLE_ITEMS = [
  {
    id: "boots",
    roomId: 0,
    x: 0.64,
    y: 0.78,
    shortLabel: "Мокрые тапочки",
    title: "Мокрые старые домашние тапки, размер 42",
    description: "Тяжёлые от сырости домашние тапки у порога. На выцветшей бирке отчётливо виден размер «42».",
    imageSrc: "boots.png",
    fallbackSrc: BOOTS_FALLBACK_PNG || makeItemPlaceholderPng("BOOTS.PNG", "#9c896e"),
    appliesToRoomId: 0,
    applyNote: "+42 Гц (поправка размера 42)"
  },
  {
    id: "wallpaper",
    roomId: 0,
    x: 0.24,
    y: 0.44,
    shortLabel: "Клок обоев",
    title: "Оторванный клок обоев со шкалой",
    description: "Обрывок сырых обоев у косяка с базовой отметкой шкалы настройки.",
    imageSrc: "wallpaper.png",
    fallbackSrc: makeItemPlaceholderPng("WALLPAPER.PNG", "#7a8c76"),
    appliesToRoomId: 0,
    applyNote: "400 Гц (базовый тон)"
  },
  {
    id: "key",
    roomId: 1,
    x: 0.68,
    y: 0.52,
    shortLabel: "Ржавый ключ",
    title: "Ржавый ключ со следами копоти",
    description: "Тяжёлый старый ключ, пригодный для запорных механизмов в глубине дома.",
    imageSrc: "key.png",
    fallbackSrc: makeItemPlaceholderPng("KEY.PNG", "#bd7d3b"),
    appliesToRoomId: 1,
    applyNote: "Ключ смотрителя"
  },
  {
    id: "note",
    roomId: 2,
    x: 0.52,
    y: 0.58,
    shortLabel: "Записка под тканью",
    title: "Пожелтевшая записка из-под простыни",
    description: "Намокший лист с пометками о распределении нагрузки.",
    imageSrc: "note.png",
    fallbackSrc: makeItemPlaceholderPng("NOTE.PNG", "#9c896e"),
    appliesToRoomId: 2,
    applyNote: "Метка баланса"
  },
  {
    id: "underwear",
    roomId: 3,
    x: 0.24,
    y: 0.64,
    shortLabel: "Свёрток белья",
    title: "Сырой свёрток белья у ширмы",
    description: "Ткань со следами бурых пятен и бирки.",
    imageSrc: "underwear.png",
    fallbackSrc: makeItemPlaceholderPng("UNDERWEAR.PNG", "#779c8e"),
    appliesToRoomId: 3,
    applyNote: "Улика операционной"
  },
  {
    id: "knife",
    roomId: 4,
    x: 0.64,
    y: 0.38,
    shortLabel: "Лезвие в бункере",
    title: "Потемневшее лезвие у кабелей",
    description: "Острый металлический предмет, оставленный у гермовентиля.",
    imageSrc: "knife.png",
    fallbackSrc: makeItemPlaceholderPng("KNIFE.PNG", "#c93b2b"),
    appliesToRoomId: 4,
    applyNote: "Улика бункера"
  },
  {
    id: "light",
    roomId: 6,
    x: 0.56,
    y: 0.74,
    shortLabel: "Фонарь / лампа",
    title: "Тусклый источник света в золе",
    description: "Прибор со слабой нитью накала, реагирующий на тепло и копоть.",
    imageSrc: "light.png",
    fallbackSrc: makeItemPlaceholderPng("LIGHT.PNG", "#c27838"),
    appliesToRoomId: 6,
    applyNote: "Источник света"
  },
  {
    id: "finger",
    roomId: 7,
    x: 0.74,
    y: 0.66,
    shortLabel: "Находка у стены",
    title: "Жуткая находка у кандалов",
    description: "Холодный фрагмент, найденный в сыром каземате.",
    imageSrc: "finger.png",
    fallbackSrc: makeItemPlaceholderPng("FINGER.PNG", "#8f3222"),
    appliesToRoomId: 7,
    applyNote: "Улика каземата"
  }
];
let collectedItemIds = [];
let appliedItemIds = [];
let inspectingItemObj = null;
let itemsCarouselStep = 0;
let itemsCarouselVirtualStep = 0;
function triggerItemHaptic(pattern = 20) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try { navigator.vibrate(pattern); } catch (e) {}
  }
}
function showItemToast(msg) {
  const el = document.getElementById("item-toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 2400);
}
function syncItemsHudBadge() {
  const badge = document.getElementById("items-hud-count");
  if (badge) badge.textContent = String(collectedItemIds.length);
}
function getNormalizedCarouselIdx(step, len) {
  if (len <= 0) return 0;
  return ((Math.round(step) % len) + len) % len;
}
function openItemInspectModal(item) {
  inspectingItemObj = item;
  const modal = document.getElementById("item-inspect-modal");
  const imgEl = document.getElementById("item-inspect-img");
  const tagEl = document.getElementById("item-inspect-tag");
  const titleEl = document.getElementById("item-inspect-title");
  const descEl = document.getElementById("item-inspect-desc");
  const takeBtn = document.getElementById("btn-item-inspect-take");
  if (!modal || !imgEl || !titleEl || !descEl || !takeBtn) return;
  imgEl.onerror = () => {
    if (item.fallbackSrc && imgEl.src !== item.fallbackSrc) {
      imgEl.src = item.fallbackSrc;
    }
  };
  imgEl.src = item.imageSrc;
  imgEl.alt = item.title;
  if (tagEl) tagEl.textContent = `ОСМОТР ПРЕДМЕТА // ${ROOMS[item.roomId] ? ROOMS[item.roomId].code : ""}`;
  titleEl.textContent = item.title;
  descEl.textContent = item.description;
  const alreadyCollected = collectedItemIds.includes(item.id);
  takeBtn.textContent = alreadyCollected ? "В ПРЕДМЕТАХ ✓" : "ЗАБРАТЬ В ПРЕДМЕТЫ";
  takeBtn.disabled = alreadyCollected;
  openModalEl(modal);
}
function takeInspectingItem() {
  if (!inspectingItemObj) return;
  const item = inspectingItemObj;
  if (!collectedItemIds.includes(item.id)) {
    collectedItemIds.push(item.id);
    itemsCarouselStep = collectedItemIds.length - 1;
    itemsCarouselVirtualStep = itemsCarouselStep;
    syncItemsHudBadge();
    saveProgress();
    triggerItemHaptic([20, 30, 40]);
    if (audioEngine.enabled) audioEngine.playTick();
    showItemToast(`ДОБАВЛЕНО В ПРЕДМЕТЫ: ${item.title}`);
  }
  const modal = document.getElementById("item-inspect-modal");
  if (modal) closeModalEl(modal);
  inspectingItemObj = null;
}
function render3DItemsCarousel() {
  syncItemsHudBadge();
  const content = document.getElementById("items-carousel-content");
  const counterEl = document.getElementById("items-carousel-counter");
  if (!content || !counterEl) return;
  const n = collectedItemIds.length;
  if (n === 0) {
    counterEl.textContent = "0 / 0";
    content.innerHTML = `<div style="margin-top:60px; padding:20px; background:var(--panel-bg); border:1px solid var(--border-dim); max-width:420px; text-align:center; font-size:12px; color:#9da69a;">
      Список предметов пуст. Осмотрите предметы в комнатах и заберите их.
    </div>`;
    return;
  }
  const frontIdx = getNormalizedCarouselIdx(itemsCarouselStep, n);
  counterEl.textContent = `${frontIdx + 1} / ${n}`;
  const frontItem = ROOM_COLLECTIBLE_ITEMS.find(x => x.id === collectedItemIds[frontIdx]) || ROOM_COLLECTIBLE_ITEMS[0];
  const isApplied = appliedItemIds.includes(frontItem.id);
  content.innerHTML = `
    <div class="items-3d-scene" id="items-3d-scene">
      <div class="items-3d-ring" id="items-3d-ring"></div>
    </div>
    <div class="items-carousel-footer">
      <div class="items-c3d-title" id="items-c3d-title">${frontItem.title}</div>
      <div class="items-c3d-desc" id="items-c3d-desc">${frontItem.description}</div>
      <div class="items-c3d-bar">
        <div class="items-c3d-nav">
          <button class="hud-btn" id="items-c3d-prev" ${n < 2 ? "disabled" : ""}>◀</button>
          <button class="hud-btn" id="items-c3d-next" ${n < 2 ? "disabled" : ""}>▶</button>
        </div>
        <div class="items-c3d-actions">
          <button class="hud-btn" id="items-c3d-inspect">ОСМОТРЕТЬ</button>
          <button class="btn btn-primary" id="items-c3d-apply">${isApplied ? "ПРИМЕНЕНО ✓" : "ПРИМЕНИТЬ"}</button>
        </div>
      </div>
    </div>
  `;
  const ring = document.getElementById("items-3d-ring");
  const sceneEl = document.getElementById("items-3d-scene");
  const stepDeg = 360 / n;
  const radiusZ = n === 1 ? 0 : (n === 2 ? 175 : Math.max(205, n * 66));
  let dragMoved = false;
  collectedItemIds.forEach((id, idx) => {
    const item = ROOM_COLLECTIBLE_ITEMS.find(x => x.id === id);
    if (!item) return;
    const card = document.createElement("div");
    card.className = "items-3d-card" + (idx === frontIdx ? " is-front" : "");
    card.style.transform = n === 1
      ? "translateZ(25px)"
      : `rotateY(${idx * stepDeg}deg) translateZ(${radiusZ}px)`;
    const img = document.createElement("img");
    img.src = item.imageSrc;
    img.alt = item.shortLabel;
    img.onerror = () => {
      if (item.fallbackSrc && img.src !== item.fallbackSrc) {
        img.src = item.fallbackSrc;
      }
    };
    const lbl = document.createElement("div");
    lbl.className = "items-3d-card-label";
    lbl.textContent = item.shortLabel;
    card.appendChild(img);
    card.appendChild(lbl);
    card.addEventListener("click", (e) => {
      if (dragMoved) return;
      e.stopPropagation();
      if (idx === getNormalizedCarouselIdx(itemsCarouselStep, n)) {
        triggerItemHaptic(18);
        openItemInspectModal(item);
      } else {
        const curMod = getNormalizedCarouselIdx(itemsCarouselStep, n);
        let diff = idx - curMod;
        if (diff > n / 2) diff -= n;
        if (diff < -n / 2) diff += n;
        rotateItemsCarouselBy(diff);
      }
    });
    ring.appendChild(card);
  });
  ring.style.transform = `rotateY(${(-itemsCarouselVirtualStep * stepDeg).toFixed(2)}deg)`;
  let isDragging = false;
  let startX = 0;
  let startVirtual = 0;
  let lastStepNotified = Math.round(itemsCarouselVirtualStep);
  const onDown = (clientX) => {
    if (n < 2) return;
    isDragging = true;
    dragMoved = false;
    startX = clientX;
    startVirtual = itemsCarouselVirtualStep;
    ring.classList.add("dragging");
  };
  const onMove = (clientX) => {
    if (!isDragging || n < 2) return;
    const dx = clientX - startX;
    if (Math.abs(dx) > 6) dragMoved = true;
    itemsCarouselVirtualStep = startVirtual - (dx / 135);
    ring.style.transform = `rotateY(${(-itemsCarouselVirtualStep * stepDeg).toFixed(2)}deg)`;
    const nearest = Math.round(itemsCarouselVirtualStep);
    if (nearest !== lastStepNotified) {
      lastStepNotified = nearest;
      triggerItemHaptic(22);
      if (audioEngine.enabled) audioEngine.playTick();
      const idxNow = getNormalizedCarouselIdx(nearest, n);
      ring.querySelectorAll(".items-3d-card").forEach((c, i) => c.classList.toggle("is-front", i === idxNow));
      const curObj = ROOM_COLLECTIBLE_ITEMS.find(x => x.id === collectedItemIds[idxNow]);
      if (curObj) {
        const tEl = document.getElementById("items-c3d-title");
        const dEl = document.getElementById("items-c3d-desc");
        if (tEl) tEl.textContent = curObj.title;
        if (dEl) dEl.textContent = curObj.description;
      }
      counterEl.textContent = `${idxNow + 1} / ${n}`;
    }
  };
  const onUp = () => {
    if (!isDragging) return;
    isDragging = false;
    ring.classList.remove("dragging");
    const snapped = Math.round(itemsCarouselVirtualStep);
    const changed = snapped !== itemsCarouselStep;
    itemsCarouselStep = snapped;
    itemsCarouselVirtualStep = snapped;
    if (changed) {
      triggerItemHaptic(24);
      if (audioEngine.enabled) audioEngine.playTick();
    }
    render3DItemsCarousel();
  };
  sceneEl.addEventListener("pointerdown", (e) => onDown(e.clientX));
  window.addEventListener("pointermove", (e) => onMove(e.clientX), { passive: true });
  window.addEventListener("pointerup", onUp);
  sceneEl.addEventListener("wheel", (e) => {
    if (n < 2) return;
    e.preventDefault();
    const dir = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1;
    rotateItemsCarouselBy(dir);
  }, { passive: false });
  document.getElementById("items-c3d-prev").addEventListener("click", () => rotateItemsCarouselBy(-1));
  document.getElementById("items-c3d-next").addEventListener("click", () => rotateItemsCarouselBy(1));
  document.getElementById("items-c3d-inspect").addEventListener("click", () => {
    triggerItemHaptic(18);
    openItemInspectModal(frontItem);
  });
  document.getElementById("items-c3d-apply").addEventListener("click", () => {
    triggerItemHaptic([20, 30, 35]);
    applyItemFromCarousel(frontItem);
  });
}
function rotateItemsCarouselBy(delta) {
  const n = collectedItemIds.length;
  if (n < 2) return;
  itemsCarouselStep += delta;
  itemsCarouselVirtualStep = itemsCarouselStep;
  triggerItemHaptic(22);
  if (audioEngine.enabled) audioEngine.playTick();
  render3DItemsCarousel();
}
function toggleItemsCarousel(forceOpen = null) {
  const overlay = document.getElementById("items-carousel-overlay");
  const btn = document.getElementById("btn-toggle-items");
  if (!overlay) return;
  const nextState = forceOpen !== null ? forceOpen : !overlay.classList.contains("open");
  overlay.classList.toggle("open", nextState);
  if (btn) {
    btn.classList.toggle("active", nextState);
    btn.setAttribute("aria-pressed", String(nextState));
  }
  if (nextState) {
    triggerItemHaptic(18);
    render3DItemsCarousel();
  }
}
function applyItemFromCarousel(item) {
  toggleItemsCarousel(false);
  const activeRoom = ROOMS[currentRoomIndex];
  const compatible = item.appliesToRoomId === currentRoomIndex;
  if (compatible && !appliedItemIds.includes(item.id)) {
    appliedItemIds.push(item.id);
    saveProgress();
  }
  openPuzzleModal();
  const fb = document.getElementById("modal-feedback");
  const slotLbl = document.getElementById("puzzle-applied-slot-value");
  if (!compatible) {
    if (fb) fb.textContent = `Предмет «${item.shortLabel}» здесь не подходит.`;
    showItemToast("Не подходит для этого механизма");
    return;
  }
  if (activeRoom && activeRoom.id === 0 && activeRoom.puzzleType === "frequency") {
    const sl = document.getElementById("freq-sl");
    const rd = document.getElementById("freq-rd");
    const hasBoots = appliedItemIds.includes("boots");
    const hasWall = appliedItemIds.includes("wallpaper");
    if (hasBoots && hasWall && sl && rd) {
      sl.value = String(activeRoom.targetFreq);
      rd.textContent = `${activeRoom.targetFreq} Гц`;
    }
  }
  if (slotLbl) {
    const roomApplied = appliedItemIds
      .map(id => ROOM_COLLECTIBLE_ITEMS.find(x => x.id === id && x.appliesToRoomId === currentRoomIndex))
      .filter(Boolean);
    slotLbl.textContent = roomApplied.length > 0
      ? roomApplied.map(x => `${x.shortLabel} (${x.applyNote})`).join(" + ")
      : "НЕ ВЫБРАН";
  }
  if (fb) fb.textContent = `Применено: ${item.title} (${item.applyNote}).`;
  showItemToast(`ПРИМЕНЕНО: ${item.shortLabel}`);
}
const roomItemDomMap = new Map();
function syncRoomPngItemsOverlay(w, h, room, inGame) {
  const layer = document.getElementById("room-items-layer");
  if (!layer) return;
  if (!inGame || !room) {
    layer.style.display = "none";
    return;
  }
  layer.style.display = "block";
  const roomItems = ROOM_COLLECTIBLE_ITEMS.filter(it => it.roomId === room.id);
  const activeIds = new Set(roomItems.map(it => it.id));
  for (const [id, entry] of roomItemDomMap.entries()) {
    if (!activeIds.has(id)) {
      entry.el.remove();
      roomItemDomMap.delete(id);
    }
  }
  const beamRad = (flashlightSpriteRad || Math.min(w, h) * FLASHLIGHT_RATIO) * 0.92;
  roomItems.forEach(item => {
    let entry = roomItemDomMap.get(item.id);
    if (!entry) {
      const el = document.createElement("div");
      el.className = "room-png-item";
      const img = document.createElement("img");
      img.src = item.imageSrc;
      img.alt = item.shortLabel;
      img.onerror = () => {
        if (item.fallbackSrc && img.src !== item.fallbackSrc) {
          img.src = item.fallbackSrc;
        }
      };
      const lbl = document.createElement("span");
      lbl.className = "room-png-label";
      lbl.textContent = item.shortLabel;
      el.appendChild(img);
      el.appendChild(lbl);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerItemHaptic(16);
        openItemInspectModal(item);
      });
      layer.appendChild(el);
      entry = { el, img, lbl };
      roomItemDomMap.set(item.id, entry);
    }
    const pos = projectRoomNormToScreen(item.x, item.y, w, h);
    if (pos.x < -500 || pos.y < -500 || pos.x > w + 500 || pos.y > h + 500) {
      entry.el.style.visibility = "hidden";
      return;
    }
    entry.el.style.visibility = "visible";
    entry.el.style.left = `${pos.x.toFixed(1)}px`;
    entry.el.style.top = `${pos.y.toFixed(1)}px`;
    const isCollected = collectedItemIds.includes(item.id);
    entry.el.classList.toggle("collected", isCollected);
    entry.lbl.textContent = isCollected ? `${item.shortLabel} ✓` : item.shortLabel;
    const lit = flashlightOn && Math.hypot(pointer.x - pos.x, pointer.y - pos.y) < beamRad;
    entry.el.classList.toggle("lit", lit);
  });
}
function initItemsSystemListeners() {
  const toggleBtn = document.getElementById("btn-toggle-items");
  const closeCarBtn = document.getElementById("btn-close-items-carousel");
  const carOverlay = document.getElementById("items-carousel-overlay");
  const inspectCloseBtn = document.getElementById("btn-item-inspect-close");
  const inspectTakeBtn = document.getElementById("btn-item-inspect-take");
  const inspectModal = document.getElementById("item-inspect-modal");
  if (toggleBtn) toggleBtn.addEventListener("click", () => toggleItemsCarousel());
  if (closeCarBtn) closeCarBtn.addEventListener("click", () => toggleItemsCarousel(false));
  if (carOverlay) {
    carOverlay.addEventListener("click", (e) => {
      if (e.target === carOverlay) toggleItemsCarousel(false);
    });
  }
  if (inspectCloseBtn && inspectModal) {
    inspectCloseBtn.addEventListener("click", () => closeModalEl(inspectModal));
  }
  if (inspectModal) {
    inspectModal.addEventListener("click", (e) => {
      if (e.target === inspectModal) closeModalEl(inspectModal);
    });
  }
  if (inspectTakeBtn) {
    inspectTakeBtn.addEventListener("click", takeInspectingItem);
  }
}
initItemsSystemListeners();
syncItemsHudBadge();
(function() {
  document.addEventListener("contextmenu", function(e) {
    if (e.target && e.target.closest && e.target.closest("img, video, audio, canvas, #gl-canvas, #fx-canvas, #room-items-layer")) {
      e.preventDefault();
    }
  }, { capture: true });
  document.addEventListener("dragstart", function(e) {
    if (e.target && e.target.closest && e.target.closest("img, video, audio, a")) {
      e.preventDefault();
    }
  }, { capture: true });
  function lockMediaElements() {
    document.querySelectorAll("video, audio").forEach(function(el) {
      el.setAttribute("controlsList", "nodownload noplaybackrate noremoteplayback");
      el.setAttribute("disablePictureInPicture", "true");
      if ("disableRemotePlayback" in el) {
        el.disableRemotePlayback = true;
      }
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", lockMediaElements);
  } else {
    lockMediaElements();
  }
  setInterval(lockMediaElements, 2000);
})();
