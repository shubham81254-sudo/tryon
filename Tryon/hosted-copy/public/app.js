  import { initCollections } from './collections.js';
  const $ = (id) => document.getElementById(id);
  const show = (el, on) => el.classList.toggle("hidden", !on);

  const drop = $("drop"), fileInput = $("file"), promptEl = $("prompt"), enhanceEl = $("enhance");
  const promptBlock = $("promptBlock"), enhanceLabel = $("enhanceLabel");
  const liveControls = $("liveControls"), photoControls = $("photoControls");
  const startBtn = $("start"), applyBtn = $("apply"), stopBtn = $("stop");
  const pTry = $("pTry"), pStart = $("pStart"), pShot = $("pShot"), pUpload = $("pUpload"), pStop = $("pStop");
  const personFile = $("personFile"), personWrap = $("personWrap"), personThumb = $("personThumb");
  const selfieBtn = $("selfie"), selfieBtn2 = $("selfie2"), fullBtn = $("full"), timerSel = $("timer");
  const localVideo = $("local"), remoteVideo = $("remote"), resultImg = $("resultImg"), stage = $("stage");
  const placeholder = $("placeholder"), busy = $("busy"), busyText = $("busyText");
  const statusEl = $("status"), countEl = $("count"), flashEl = $("flash"), toastEl = $("toast"), shotsEl = $("shots");

  let config = { mode: "live", usesPrompt: true, label: "", needsCode: false };
  let accessCode = "";
  let garmentFile = null;
  let personData = null;       // photo mode: your photo as a data URI
  let realtimeClient = null;   // live mode
  let stream = null;
  let starting = false;
  let counting = false;
  let working = false;
  let replacementKey = "";
  let sessionGeneration = 0;
  let mirrorSdkPromise;
  function loadMirrorSdk() {
    if (!mirrorSdkPromise) mirrorSdkPromise = import("https://api.ikawn.com/sdk/mirror.js").then(async (sdk) => {
      await sdk.prepareMirrorRuntime();
      return sdk;
    });
    return mirrorSdkPromise;
  }
  let playbackMonitor = null;
  const viewer = $("resultViewer");
  const health = $("playbackHealth");
  const reconnect = $("reconnect");
  const filters = [
    {name:"Original", value:"none"},
    {name:"Warm", value:"sepia(.16) saturate(1.08)"},
    {name:"Cool", value:"saturate(.92) hue-rotate(12deg)"},
    {name:"Mono", value:"grayscale(1)"},
    {name:"Soft", value:"contrast(.92) saturate(.88) brightness(1.04)"},
  ];
  let filterIndex = 0;
  let filterAnimation;
  let filterSnapshot;
  function cameraActive(on) {
    document.body.classList.toggle("camera-active", on);
    document.dispatchEvent(new Event("tryon-camera-state"));
  }
  function cameraConstraints(model = {}) {
    // SDK model fields may be numbers or browser-style constraint objects.
    // Never nest one of those objects inside ideal/max: browsers require finite numbers.
    const positiveNumber = (value, fallback, cap) => {
      const candidates = value && typeof value === 'object'
        ? [value.ideal, value.exact, value.max, value.min] : [value];
      for (const candidate of candidates) {
        if (typeof candidate !== 'number' && typeof candidate !== 'string') continue;
        const number = Number(candidate);
        if (Number.isFinite(number) && number > 0) return Math.min(cap, number);
      }
      return fallback;
    };
    const fps = positiveNumber(model.fps, 30, 30);
    return {
      audio:false,
      video:{
        facingMode:'user',
        frameRate:{ideal:fps,max:fps},
        width:{ideal:positiveNumber(model.width,1280,4096)},
        height:{ideal:positiveNumber(model.height,720,4096)},
      },
    };
  }
  $("filterNext").addEventListener("click", () => {
    filterSnapshot?.remove();
    const source = !resultImg.classList.contains('hidden') ? resultImg : remoteVideo;
    const width = source.videoWidth || source.naturalWidth;
    const height = source.videoHeight || source.naturalHeight;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion && width && height) {
      const snapshot = document.createElement('canvas');
      snapshot.width = width; snapshot.height = height;
      snapshot.className = 'filter-snapshot';
      const context = snapshot.getContext('2d');
      context.filter = filters[filterIndex].value;
      context.drawImage(source,0,0,width,height);
      stage.append(snapshot);
      filterSnapshot = snapshot;
      snapshot.animate([{clipPath:'inset(0 0 0 0)'},{clipPath:'inset(0 0 0 100%)'}],{duration:360,easing:'ease-out',fill:'forwards'}).finished.finally(() => snapshot.remove());
    }
    filterIndex = (filterIndex + 1) % filters.length;
    const filter = filters[filterIndex];
    [localVideo,remoteVideo,resultImg].forEach(el => el.style.filter = filter.value);
    $("filterName").textContent = filter.name;
    filterAnimation?.cancel();
    if (!reducedMotion) {
      filterAnimation = $("filterName").animate([
        {transform:'translateX(-20px)',opacity:0}, {transform:'translateX(0)',opacity:1}
      ], {duration:300,easing:'ease-out'});
    }
  });
  function stopPlaybackMonitor() { clearInterval(playbackMonitor); playbackMonitor = null; }
  function monitorPlayback() {
    stopPlaybackMonitor();
    let lastProgress = performance.now();
    let previous = -1;
    let attemptedResume = false;
    health.textContent = "Waiting for the first result frame…";
    playbackMonitor = setInterval(() => {
      if (!realtimeClient) return;
      if (document.hidden) { lastProgress = performance.now(); return; }
      const progress = remoteVideo.getVideoPlaybackQuality?.().totalVideoFrames ?? remoteVideo.currentTime;
      if (progress > previous && remoteVideo.readyState >= 2) {
        previous = progress; lastProgress = performance.now(); attemptedResume = false;
        health.textContent = "Live · " + remoteVideo.videoWidth + " × " + remoteVideo.videoHeight;
        show(reconnect, false);
      } else if (performance.now() - lastProgress > 6000) {
        health.textContent = "The result is delayed. Check your connection or reconnect the mirror.";
        show(reconnect, true);
        if (!attemptedResume) { attemptedResume = true; remoteVideo.play().catch(() => {}); }
      }
    }, 2000);
  }
  reconnect.addEventListener("click", () => { closeSession(); startBtn.click(); });

  function changeKey(useHosted) {
    if (starting || realtimeClient) {
      $("keyStatus").textContent = "Stop the mirror before changing keys.";
      return;
    }
    const value = $("apiKey").value.trim();
    if (!useHosted && (!value || value.length > 2048 || /[\r\n]/.test(value))) {
      $("keyStatus").textContent = "Paste a valid iKawn API key first.";
      return;
    }
    replacementKey = useHosted ? "" : value;
    $("apiKey").value = "";
    $("keyStatus").textContent = useHosted
      ? "Using the hosted key, if configured."
      : "Key ready for this tab. Press Start mirror to connect.";
  }
  $("useKey").addEventListener("click", () => changeKey(false));
  $("clearKey").addEventListener("click", () => changeKey(true));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isLive = () => config.mode === "live";

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg;
    statusEl.className = isError ? "error" : "";
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    setTimeout(() => toastEl.classList.remove("on"), 2200);
  }

  // ---------- Access code (only when the owner set ACCESS_CODE) ----------
  try { accessCode = sessionStorage.getItem("tryonCode") || ""; } catch {}

  function askCode() {
    const c = window.prompt("Enter the access code to use this tool:");
    if (!c || !c.trim()) return false;
    accessCode = c.trim();
    try { sessionStorage.setItem("tryonCode", accessCode); } catch {}
    return true;
  }

  async function authedFetch(url, options = {}, canRetry = true) {
    if (config.needsCode && !accessCode) askCode();
    const res = await fetch(url, { ...options, headers: { ...(options.headers || {}), "x-access-code": accessCode } });
    if (res.status === 401 && config.needsCode && canRetry) {
      accessCode = "";
      try { sessionStorage.removeItem("tryonCode"); } catch {}
      if (askCode()) return authedFetch(url, options, false);
    }
    return res;
  }

  // ---------- Setup for the chosen provider ----------
  async function loadConfig() {
    try {
      const res = await fetch("/api/config");
      config = await res.json();
    } catch {
      setStatus("Cannot reach the local server. Is 'npm start' running?", true);
    }
    const live = isLive();
    show(liveControls, live);
    show(photoControls, !live);
    show(selfieBtn, live);
    show(selfieBtn2, live);
    show(promptBlock, config.usesPrompt);
    show(enhanceLabel, live);
    $("controlsTitle").textContent = live ? "2. Mirror" : "2. You";
    $("tagline").textContent = live ? "Pick a garment, start the mirror, see it on you live." : "Add a garment, add your photo, press Try it on.";
    $("tips").textContent = live
      ? "For a clearer result: stand about one meter from the camera, face a bright light, use a plain background, and use a clean garment photo."
      : "For the best result: face the camera in good light, show your upper body, and use a clean garment photo with a plain background.";
    if (config.label) { $("provider").textContent = config.label; show($("provider"), true); }
    if (!live) setStatus("Add a garment, then take or upload your photo and press Try it on.");
  }

  // ---------- Garment picking ----------
  function showGarment(file) {
    garmentFile = file;
    drop.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="Selected garment" />`;
  }

  drop.addEventListener("click", () => fileInput.click());
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener("change", () => fileInput.files[0] && showGarment(fileInput.files[0]));

  window.addEventListener("dragenter", (event) => {
    event.preventDefault();
    drop.classList.add("over");
  }, true);
  // Capture before the browser's default handler, which otherwise navigates to the dropped file.
  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }, true);
  window.addEventListener("dragleave", (event) => {
    if (!event.relatedTarget) drop.classList.remove("over");
  }, true);
  window.addEventListener("drop", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    drop.classList.remove("over");
    const transfer = event.dataTransfer;
    if (!transfer) return;
    const file = [...(transfer.files || [])].find((item) => item.type.startsWith("image/"));
    if (file?.type.startsWith("image/")) return showGarment(file);
    const url = (transfer.getData("text/uri-list") || "").split(/\r?\n/).find((line) => line && !line.startsWith("#"));
    if (!url) return setStatus("Choose an image file (JPG, PNG, or WebP) to try on.", true);
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error("Unsupported image link.");
      const response = await fetch(parsed.href);
      if (!response.ok) throw new Error("Image download failed.");
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error("That link is not an image.");
      showGarment(new File([blob], "garment-image", { type: blob.type }));
    } catch {
      setStatus("This site blocks direct image drops. Save the image first, then drop the file here.", true);
    }
  }, true);

  window.addEventListener("paste", async (event) => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const file = [...(clipboard.files || [])].find((item) => item.type.startsWith("image/"))
      || [...(clipboard.items || [])].filter((item) => item.type.startsWith("image/")).map((item) => item.getAsFile()).find(Boolean);
    if (file) {
      event.preventDefault();
      return showGarment(file);
    }
    const html = clipboard.getData("text/html");
    const imageSource = html ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.src : "";
    const text = clipboard.getData("text/uri-list") || clipboard.getData("text/plain");
    const url = imageSource || text.trim();
    if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) return;
    event.preventDefault();
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Image download failed.");
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error("Clipboard content is not an image.");
      showGarment(new File([blob], "pasted-image", { type: blob.type }));
    } catch {
      setStatus("That copied image cannot be read here. Save it, then drop the image file into the page.", true);
    }
  });

  // ---------- Full screen ----------
  const ICON_EXPAND = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>`;
  const ICON_SHRINK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>`;
  const nativeFullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsElement = () => nativeFullscreen() || viewer.classList.contains('expanded-view');

  function updateFullBtn() {
    fullBtn.innerHTML = fsElement() ? `${ICON_SHRINK} Exit full screen` : `${ICON_EXPAND} Full screen`;
  }

  async function toggleFullscreen() {
    if (viewer.classList.contains('expanded-view')) {
      viewer.classList.remove('expanded-view');
      document.body.classList.remove('result-expanded');
      updateFullBtn();
      return;
    }
    try {
      if (nativeFullscreen()) {
        await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } else {
        const req = viewer.requestFullscreen || viewer.webkitRequestFullscreen;
        if (!req) throw new Error('Native fullscreen unavailable');
        await req.call(viewer);
      }
    } catch {
      viewer.classList.add('expanded-view');
      document.body.classList.add('result-expanded');
      updateFullBtn();
    }
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && viewer.classList.contains('expanded-view')) toggleFullscreen();
  });

  fullBtn.addEventListener("click", toggleFullscreen);
  remoteVideo.addEventListener("dblclick", toggleFullscreen);
  resultImg.addEventListener("dblclick", toggleFullscreen);
  document.addEventListener("fullscreenchange", updateFullBtn);
  document.addEventListener("webkitfullscreenchange", updateFullBtn);
  updateFullBtn();

  // Make the result panel match the real picture shape, so nothing is cropped.
  function fitStage(w, h) {
    if (w && h) stage.style.setProperty("--ar", `${w} / ${h}`);
  }
  remoteVideo.addEventListener("loadedmetadata", () => { fitStage(remoteVideo.videoWidth, remoteVideo.videoHeight); show(placeholder, false); });
  remoteVideo.addEventListener("resize", () => fitStage(remoteVideo.videoWidth, remoteVideo.videoHeight));
  resultImg.addEventListener("load", () => fitStage(resultImg.naturalWidth, resultImg.naturalHeight));

  // ---------- Gallery ----------
  function addShot(blob) {
    shotsEl.querySelector(".empty")?.remove();
    const url = URL.createObjectURL(blob);
    const ext = blob.type.includes("jpeg") ? "jpg" : blob.type.includes("webp") ? "webp" : "png";
    const name = `tryon-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`;

    const fig = document.createElement("figure");
    fig.className = "shot";
    fig.innerHTML = `
      <a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="Try-on photo" /></a>
      <div class="acts">
        <a href="${url}" download="${name}">Save</a>
        <button type="button">Delete</button>
      </div>`;
    fig.querySelector("button").addEventListener("click", () => {
      URL.revokeObjectURL(url);
      fig.remove();
      if (!shotsEl.children.length) shotsEl.innerHTML = `<span class="empty">No photos yet.</span>`;
    });
    shotsEl.prepend(fig);
  }

  // ---------- Timer helpers ----------
  async function countdown(generation = sessionGeneration) {
    for (let s = Number(timerSel.value); s > 0; s--) {
      if (generation !== sessionGeneration) return false;
      countEl.textContent = s;
      await sleep(1000);
      if (generation !== sessionGeneration) return false;
    }
    countEl.textContent = "";
    return true;
  }

  function flash() {
    flashEl.classList.add("on");
    requestAnimationFrame(() => requestAnimationFrame(() => flashEl.classList.remove("on")));
  }

  // ---------- Picture helpers ----------
  // Shrinks big pictures and converts them to JPEG so every service accepts them.
  function toJpegDataUri(source, maxSide = 1280, quality = 0.92, filter = "none") {
    const w0 = source.videoWidth || source.naturalWidth || source.width;
    const h0 = source.videoHeight || source.naturalHeight || source.height;
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w0 * scale);
    canvas.height = Math.round(h0 * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.filter = filter;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  }

  async function fileToJpegDataUri(file) {
    const bitmap = await createImageBitmap(file);
    try { return toJpegDataUri(bitmap); } finally { bitmap.close?.(); }
  }

  function setBusy(on, text) {
    show(busy, on);
    if (text) busyText.textContent = text;
  }

  function showResultImage(uri) {
    resultImg.src = uri;
    show(resultImg, true);
    show(remoteVideo, false);
    show(placeholder, false);
  }

  // =====================================================
  //  LIVE MODE (iKawn)
  // =====================================================
  async function applyGarment() {
    if (!realtimeClient) return;
    const generation = sessionGeneration;
    const prompt = promptEl.value.trim();
    if (!garmentFile && !prompt) return setStatus("Add a garment image or a description first.", true);

    const state = {};
    if (prompt) state.prompt = prompt;
    if (garmentFile) state.referenceImage = garmentFile;
    await realtimeClient.set(state);
    if (generation !== sessionGeneration) return;
    setStatus("Garment applied.");
  }

  function stopCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    localVideo.srcObject = null;
    cameraActive(false);
  }

  function closeSession() {
    sessionGeneration++;
    stopPlaybackMonitor();
    try { realtimeClient?.disconnect(); } catch {}
    realtimeClient = null;
    stopCamera();
    remoteVideo.srcObject = null;
    health.textContent = "Mirror stopped.";
    show(reconnect, false);
    show(placeholder, true);
    countEl.textContent = "";
    counting = false;
    startBtn.disabled = false;
    applyBtn.disabled = stopBtn.disabled = selfieBtn.disabled = selfieBtn2.disabled = true;
  }

  window.addEventListener("beforeunload", () => {
    try { realtimeClient?.disconnect(); } catch {}
  });

  startBtn.addEventListener("click", async () => {
    if (starting) return;
    starting = true;
    const generation = ++sessionGeneration;
    cameraActive(true);
    startBtn.disabled = true;
    stopBtn.disabled = false;
    setStatus("Starting camera...");
    try {
      const { createMirrorClient } = await loadMirrorSdk();
      if (generation !== sessionGeneration) return;
      const camera = await navigator.mediaDevices.getUserMedia(cameraConstraints({width:640,height:480,fps:30}));
      if (generation !== sessionGeneration) { camera.getTracks().forEach(t => t.stop()); return; }
      stream = camera;
      stream.getVideoTracks().forEach(track => { if ('contentHint' in track) track.contentHint = 'motion'; });
      localVideo.srcObject = stream;
      localVideo.play().catch(() => {});

      setStatus("Connecting to the try-on model...");
      const requestKey = crypto.randomUUID();
      const mirror = createMirrorClient({
        sessionProvider: async ({ capability, queue }) => {
          const res = await authedFetch("/api/session", {
            method:"POST",
            headers:{"Content-Type":"application/json","Idempotency-Key":requestKey,...(replacementKey ? {"x-ikawn-api-key":replacementKey} : {})},
            body:JSON.stringify({capability,queue}),
            cache:"no-store",
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || "Could not start a live try-on session.");
          return data;
        },
        onError: (err) => {
          if (generation === sessionGeneration) setStatus("Live try-on: " + String(err?.message || err), true);
        },
      });
      const connection = await mirror.connect(stream, {
        capability:"tryon",
        referenceImage:garmentFile || undefined,
        onRemoteStream: (edited) => {
          if (generation !== sessionGeneration) return;
          show(resultImg, false);
          show(remoteVideo, true);
          remoteVideo.srcObject = edited;
          remoteVideo.play?.().catch(() => {});
        },
      });
      if (generation !== sessionGeneration) { connection.disconnect(); return; }
      realtimeClient = { set: (update) => connection.set(update), disconnect: () => connection.disconnect() };
      monitorPlayback();

      applyBtn.disabled = stopBtn.disabled = selfieBtn.disabled = selfieBtn2.disabled = false;
      setStatus("Connected. Pick a garment and press Apply.");
      if (garmentFile || promptEl.value.trim()) await applyGarment();
    } catch (err) {
      if (generation !== sessionGeneration) return;
      console.error(err);
      closeSession();
      setStatus(
        "Could not connect: " + String(err.message || err),
        true
      );
    } finally {
      starting = false;
    }
  });

  applyBtn.addEventListener("click", () =>
    applyGarment().catch((e) => setStatus(String(e.message || e), true))
  );

  stopBtn.addEventListener("click", () => {
    closeSession();
    setStatus("Stopped.");
  });

  // Live selfie: takes a picture of the try-on result
  async function takeSelfie() {
    if (!realtimeClient) return setStatus("Start the mirror first.", true);
    if (counting) return;
    counting = true;
    selfieBtn.disabled = selfieBtn2.disabled = true;

    if (!await countdown()) return;
    if (!realtimeClient) return;
    if (!remoteVideo.videoWidth) {
      setStatus("No try-on video yet. Wait a moment and try again.", true);
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = remoteVideo.videoWidth;     // full size of the video, no shrinking
      canvas.height = remoteVideo.videoHeight;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.filter = filters[filterIndex].value;
      ctx.drawImage(remoteVideo, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) return setStatus("Could not save the photo.", true);
        addShot(blob);
        toast("Photo saved to the gallery");
      }, "image/png");
      flash();
    }

    counting = false;
    if (realtimeClient) selfieBtn.disabled = selfieBtn2.disabled = false;
  }
  selfieBtn.addEventListener("click", takeSelfie);
  selfieBtn2.addEventListener("click", takeSelfie);

  // =====================================================
  //  PHOTO MODE (fal or custom API)
  // =====================================================
  function setPerson(uri) {
    personData = uri;
    personThumb.src = uri;
    show(personWrap, true);
  }

  pStart.addEventListener("click", async () => {
    pStart.disabled = true;
    cameraActive(true);
    setStatus("Starting camera...");
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      localVideo.srcObject = stream;
      pShot.disabled = pStop.disabled = false;
      setStatus("Camera on. Press Take my photo, or upload a photo.");
    } catch (err) {
      cameraActive(false);
      pStart.disabled = false;
      setStatus("Could not start the camera: " + String(err.message || err), true);
    }
  });

  pShot.addEventListener("click", async () => {
    if (counting || !stream) return;
    counting = true;
    pShot.disabled = true;
    if (!await countdown()) return;
    if (!stream) { counting = false; return; }
    if (localVideo.videoWidth) {
      setPerson(toJpegDataUri(localVideo,1280,.92,filters[filterIndex].value));
      flash();
      setStatus("Photo taken. Add a garment and press Try it on.");
    } else {
      setStatus("The camera is not ready yet. Try again.", true);
    }
    counting = false;
    pShot.disabled = !stream;
  });

  pUpload.addEventListener("click", () => personFile.click());
  personFile.addEventListener("change", async () => {
    const file = personFile.files[0];
    if (!file) return;
    try {
      setPerson(await fileToJpegDataUri(file));
      setStatus("Photo added. Add a garment and press Try it on.");
    } catch {
      setStatus("That photo could not be opened. Try a JPG or PNG.", true);
    }
    personFile.value = "";
  });

  pStop.addEventListener("click", () => {
    sessionGeneration++;
    counting = false;
    countEl.textContent = "";
    stopCamera();
    pStart.disabled = false;
    pShot.disabled = pStop.disabled = true;
    setStatus("Camera stopped.");
  });

  pTry.addEventListener("click", async () => {
    if (working) return;
    if (!personData) return setStatus("Take your photo or upload one first.", true);
    if (!garmentFile) return setStatus("Add a garment image first.", true);

    working = true;
    pTry.disabled = true;
    setBusy(true, "Creating your try-on. This can take up to a minute...");
    setStatus("Creating your try-on...");
    try {
      const garment = await fileToJpegDataUri(garmentFile);
      const res = await authedFetch("/api/tryon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person: personData, garment, prompt: promptEl.value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);

      showResultImage(data.image);
      addShot(await (await fetch(data.image)).blob());
      toast("Photo saved to the gallery");
      setStatus("Done. Your picture is in the gallery below.");
    } catch (err) {
      console.error(err);
      setStatus("Try-on failed: " + String(err.message || err), true);
    } finally {
      working = false;
      pTry.disabled = false;
      setBusy(false);
    }
  });

  loadConfig();
  initCollections({ getGarment: () => ({ file: garmentFile, prompt: promptEl.value.trim() }), useGarment: (file, prompt) => { showGarment(file); promptEl.value = prompt; setStatus('Wardrobe item selected. Press Apply garment when the mirror is connected.'); } });
