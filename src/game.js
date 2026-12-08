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
  window.addEventListener('pagehide', (ev) => {
    if (ev && ev.persisted) return;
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
    id: 0, code: "СЕКТОР 01 // TAPEROOM", fileName: "assets/images/Taperoom.jpg",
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
    id: 1, code: "СЕКТОР 02 // GALLERY", fileName: "assets/images/Gallery.jpg",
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
    id: 2, code: "СЕКТОР 03 // ATTIC", fileName: "assets/images/attic.jpg",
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
    id: 3, code: "СЕКТОР 04 // SURGERYROOM", fileName: "assets/images/Surgeryroom.jpg",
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
    id: 4, code: "СЕКТОР 05 // BUNKER", fileName: "assets/images/Bunker.jpg",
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
    id: 5, code: "СЕКРЕТ 01 // ARCHIVE", fileName: "assets/images/Archive_secret1.jpg",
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
    id: 6, code: "СЕКРЕТ 02 // FURNACE", fileName: "assets/images/Furnace_secret1.jpg",
    hallucinationFileName: "assets/images/Furnace_secret2.jpg",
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
    id: 7, code: "СЕКРЕТ 03 // GORECHAMBER", fileName: "assets/images/Gorechamber_secret1.jpg",
    hallucinationFileName: "assets/images/Gorechamber_secret2.jpg",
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
    id: 8, code: "СЕКРЕТ 04 // MIRROROOM", fileName: "assets/images/Mirroroom_secret1.jpg",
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
    id: 9, code: "СЕКТОР 10 // 360° АНОМАЛИЯ", fileName: "assets/images/1000405137.jpg",
    fallbackFileName: "assets/images/1000405137.jpg",
    is360EditorRoom: true,
    startCamera: { lon: 145, lat: 5 },
    editorInteractives: [
      {
        id: "sparks_panel",
        type: "video",
        src: "assets/video/1000405140.mp4",
        fallbackSrc: "assets/video/1000405140.mp4",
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
    if (introEl) { introEl.classList.remove("hidden"); if (typeof startIntroFogLoop === "function") startIntroFogLoop(); }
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
    ["assets/images/title.jpg", "assets/images/Taperoom.jpg"].forEach(src => {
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
      if (introEl) { introEl.classList.remove("hidden"); if (typeof startIntroFogLoop === "function") startIntroFogLoop(); }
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
const physicalLensMat = new THREE.MeshStandardMaterial({
  color: 0x8fa899,
  roughness: 0.22,
  metalness: 0.1,
  bumpMap: refractionBumpTex,
  bumpScale: 0.035,
  transparent: true,
  opacity: 0.22
});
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
  files: ["assets/audio/whispers1.ogg", "assets/audio/whispers2.ogg", "assets/audio/whispers3.ogg"],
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
    (window.fetchDecryptedArrayBuffer ? window.fetchDecryptedArrayBuffer("assets/audio/poem.ogg").then(b => ({ ok: true, arrayBuffer: () => Promise.resolve(b) })) : fetch("assets/audio/poem.ogg"))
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
  if (IS_DEBUG_MODE && (k === "p" || k === "з")) { startPsychoMode(); }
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
      audioEngine.enabled ? 0.88 : 0.0001,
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
let introFogRafId = null;
function startIntroFogLoop() {
  if (introFogRafId !== null) return;
  lastFogTime = performance.now();
  introFogRafId = requestAnimationFrame(renderIntroFog);
}
function renderIntroFog(now) {
  introFogRafId = null;
  const introEl = document.getElementById("intro-screen");
  if (!introEl || introEl.classList.contains("hidden") || !introFogCanvas || !introFogCtx) {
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
  introFogRafId = requestAnimationFrame(renderIntroFog);
}
startIntroFogLoop();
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
  visitedRoomsHistory.clear();
  visitedRoomsHistory.add(0);
  Object.keys(mandelaRoomMutations).forEach(k => delete mandelaRoomMutations[k]);
  Object.keys(roomTickFlags).forEach(k => delete roomTickFlags[k]);
  stopHallucinationHeartbeat();
  hallucinationState.roomIdx = -1;
  hallucinationState.phase = "idle";
  hallucinationState.nextTriggerAt = 0;
  hallucinationState.flashAlpha = 0;
  hallucinationState.swappedToAlt = false;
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
const BOOTS_FALLBACK_PNG = "assets/images/boots_fallback.png";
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
