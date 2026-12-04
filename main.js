
// main.js
(() => {
  "use strict";

  // ===========================================================
  // CONFIGURATION
  // ===========================================================

  const KARAOKE_ORIGIN = "https://karaoke.hongkoala.com";
  const MESSAGE_TYPE_TRACK_CHANGE = "karaoke-track-change";
  const MESSAGE_TYPE_PLAYBACK_STATE = "karaoke-playback-state";

  const DB_NAME = "offline_playlist_player";
  const LAST_STATE_KEY = "offline_player_last_state";
  const DB_VERSION = 1;

  const STORES = {
    playlists: "playlists",
    tracks: "tracks"
  };

  const BASE64_CHUNK_SIZE = 256 * 1024;

  const LEGACY_AUDIO_FIELDS = [
    "blob",
    "data",
    "base64",
    "audioBase64"
  ];

  // ===========================================================
  // DOM REFERENCES
  // ===========================================================

  const $ = sel => document.querySelector(sel);

  const playlistListEl = $("#playlistList");
  const trackListEl = $("#trackList");
  const emptyStateEl = $("#emptyState");
  const btnNewPlaylist = $("#btnNewPlaylist");
  const fileInput = $("#fileInput");
  const importPlaylistInput = $("#importPlaylistInput");
  const btnPlay = $("#btnPlay");
  const btnPrev = $("#btnPrev");
  const btnNext = $("#btnNext");
  const btnShuffle = $("#btnShuffle");
  const activePlaylistBadge = $("#activePlaylistBadge");
  const nowPlayingEl = $("#nowPlaying");
  const storageInfoEl = $("#storageInfo");
  const seekBar = $("#seekBar");
  const timeDisplay = $("#timeDisplay");
  const mediaEl = $("#mediaEl");

  const overlay = $("#karaokeOverlay");
  const openBtn = $("#openKaraokeBtn");
  const closeBtn = $("#closeKaraokeBtn");

  // ===========================================================
  // APPLICATION STATE
  // ===========================================================

  let db = null;

  let playlists = [];
  let activePlaylistId = null;
  let currentIndex = -1;
  let currentObjectUrl = null;
  let isShuffleActive = false;
  let isReorderingTrack = false;
  let isSeeking = false;
  let wakeLock = null;

  let startupReady = false;
  let storageBusy = true;
  let storageDialog = null;

  // ===========================================================
  // SCREEN WAKE LOCK
  // ===========================================================

  async function acquireWakeLock() {
    if (!("wakeLock" in navigator)) return;

    try {
      wakeLock = await navigator.wakeLock.request("screen");

      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });

    } catch {
      // Denied or OS-restricted.
    }
  }

  async function releaseWakeLock() {
    try {
      if (wakeLock) await wakeLock.release();
    } finally {
      wakeLock = null;
    }
  }

  document.addEventListener("visibilitychange", async () => {
    if (!startupReady) return;

    if (document.visibilityState === "hidden") {
      saveLastPlaybackState();
      return;
    }

    if (
      document.visibilityState === "visible" &&
      !mediaEl.paused
    ) {
      await acquireWakeLock();
    }
  });

  // ===========================================================
  // MEDIA SESSION API
  // Bluetooth, Android notifications, lock-screen and car controls
  // ===========================================================

  function setupMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;

    const register = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(
          action,
          handler
        );
      } catch {
        // Action not supported on this platform.
      }
    };

    register("play", async () => {
      if (!startupReady || storageBusy) return;

      await mediaEl.play();
      await acquireWakeLock();

      navigator.mediaSession.playbackState = "playing";
    });

    register("pause", async () => {
      if (!startupReady) return;

      mediaEl.pause();
      await releaseWakeLock();

      navigator.mediaSession.playbackState = "paused";
    });

    register("previoustrack", () => {
      if (!startupReady || storageBusy) return;
      return prevTrack();
    });

    register("nexttrack", () => {
      if (!startupReady || storageBusy) return;
      return nextTrack();
    });

    register("seekto", details => {
      if (!startupReady || storageBusy) return;

      if (details.seekTime !== undefined) {
        mediaEl.currentTime = details.seekTime;
      }
    });

    register("seekforward", details => {
      if (!startupReady || storageBusy) return;

      mediaEl.currentTime = Math.min(
        mediaEl.duration,
        mediaEl.currentTime + (details.seekOffset ?? 10)
      );
    });

    register("seekbackward", details => {
      if (!startupReady || storageBusy) return;

      mediaEl.currentTime = Math.max(
        0,
        mediaEl.currentTime - (details.seekOffset ?? 10)
      );
    });
  }

  function setMediaSessionMetadata(track) {
    if (!("mediaSession" in navigator)) return;
    if (typeof MediaMetadata === "undefined") return;

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title ?? "Untitled",
      artist: "Shenyin",
      album: getActivePlaylist()?.name ?? ""
    });
  }

  mediaEl.addEventListener("play", () => {
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "playing";
    }

    emitPlaybackState();
  });

  mediaEl.addEventListener("pause", () => {
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "paused";
    }

    emitPlaybackState();
  });

  // ===========================================================
  // KARAOKE
  // ===========================================================

  openBtn.addEventListener("click", () => {
    if (!startupReady || storageBusy) return;

    overlay.classList.remove("hidden");

    setTimeout(() => {
      emitCurrentTrack("karaoke-open");
    }, 300);
  });

  closeBtn.addEventListener("click", () => {
    overlay.classList.add("hidden");
  });

  function getKaraokeFrameWindow() {
    const frame = document.getElementById("karaokeFrame");

    return frame?.contentWindow || null;
  }

  function emitToKaraoke(type, payload = {}) {
    const target = getKaraokeFrameWindow();

    if (!target) return;

    target.postMessage(
      {
        type,
        payload,
        sourceApp: "shenyin",
        emittedAt: Date.now()
      },
      KARAOKE_ORIGIN
    );
  }

  function emitCurrentTrack(reason = "update") {
    const p = getActivePlaylist();

    if (
      !p ||
      currentIndex < 0 ||
      currentIndex >= p.trackIds.length
    ) {
      return;
    }

    const trackId = p.trackIds[currentIndex];

    emitToKaraoke(MESSAGE_TYPE_TRACK_CHANGE, {
      trackId,

      title:
        nowPlayingEl.textContent?.replace(
          /^Playing:\s*/,
          ""
        ) || "Untitled",

      duration: Number.isFinite(mediaEl.duration)
        ? Math.round(mediaEl.duration)
        : 0,

      currentTime: Number.isFinite(mediaEl.currentTime)
        ? Math.round(mediaEl.currentTime)
        : 0,

      state: mediaEl.paused
        ? "paused"
        : "playing",

      reason
    });
  }

  function emitPlaybackState() {
    const p = getActivePlaylist();

    const trackId =
      p &&
      currentIndex >= 0 &&
      currentIndex < p.trackIds.length
        ? p.trackIds[currentIndex]
        : null;

    emitToKaraoke(MESSAGE_TYPE_PLAYBACK_STATE, {
      trackId,

      currentTime: Number.isFinite(mediaEl.currentTime)
        ? Math.round(mediaEl.currentTime)
        : 0,

      duration: Number.isFinite(mediaEl.duration)
        ? Math.round(mediaEl.duration)
        : 0,

      state: mediaEl.paused
        ? "paused"
        : "playing"
    });
  }

  // ===========================================================
  // INDEXEDDB
  //
  // Existing database name, version and stores preserved.
  // ===========================================================

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const d = req.result;

        if (!d.objectStoreNames.contains(STORES.playlists)) {
          d.createObjectStore(
            STORES.playlists,
            { keyPath: "id" }
          );
        }

        if (!d.objectStoreNames.contains(STORES.tracks)) {
          d.createObjectStore(
            STORES.tracks,
            { keyPath: "id" }
          );
        }
      };

      req.onsuccess = () => resolve(req.result);

      req.onerror = () => reject(req.error);

      req.onblocked = () => {
        updateStorageProgress(
          "Database blocked. Close other Shenyin tabs or windows."
        );
      };
    });
  }

  function tx(storeName, mode = "readonly") {
    if (!db) throw new Error("DB not ready");

    return db
      .transaction(storeName, mode)
      .objectStore(storeName);
  }

  function idbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const r = tx(storeName).get(key);

      r.onsuccess = () => {
        resolve(r.result ?? null);
      };

      r.onerror = () => reject(r.error);
    });
  }

  function idbGetAll(storeName) {
    return new Promise((resolve, reject) => {
      const r = tx(storeName).getAll();

      r.onsuccess = () => {
        resolve(r.result ?? []);
      };

      r.onerror = () => reject(r.error);
    });
  }

  function idbGetAllKeys(storeName) {
    return new Promise((resolve, reject) => {
      const r = tx(storeName).getAllKeys();

      r.onsuccess = () => {
        resolve(r.result ?? []);
      };

      r.onerror = () => reject(r.error);
    });
  }

  // Resolve only when the entire transaction commits.

  function atomicStorageWrite(storeNames, operation) {
    return new Promise((resolve, reject) => {
      let transaction;

      try {
        transaction = db.transaction(
          storeNames,
          "readwrite"
        );
      } catch (error) {
        reject(error);
        return;
      }

      let failure = null;

      function abort(error) {
        if (!failure) failure = error;

        try {
          transaction.abort();
        } catch {
          // Transaction may already be aborting.
        }
      }

      transaction.oncomplete = () => {
        resolve(true);
      };

      transaction.onerror = event => {
        if (!failure) {
          failure =
            event.target?.error ||
            transaction.error ||
            new Error("IndexedDB write failed.");
        }
      };

      transaction.onabort = () => {
        reject(
          failure ||
          transaction.error ||
          new Error("IndexedDB transaction aborted.")
        );
      };

      try {
        operation(transaction, abort);
      } catch (error) {
        abort(error);
      }
    });
  }

  function idbPut(storeName, value) {
    return atomicStorageWrite(
      [storeName],
      transaction => {
        transaction
          .objectStore(storeName)
          .put(value);
      }
    );
  }

  function idbDelete(storeName, key) {
    return atomicStorageWrite(
      [storeName],
      transaction => {
        transaction
          .objectStore(storeName)
          .delete(key);
      }
    );
  }

  // ===========================================================
  // UTILITIES
  // ===========================================================

  function uid(prefix = "id") {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function bytesToHuman(bytes) {
    if (!Number.isFinite(bytes)) return "—";

    const units = ["B", "KB", "MB", "GB", "TB"];

    let i = 0;
    let v = bytes;

    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }

    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function yieldToUI() {
    return new Promise(resolve => {
      setTimeout(resolve, 0);
    });
  }

  function storageErrorMessage(error) {
    if (error?.name === "QuotaExceededError") {
      return (
        "Storage quota exceeded. " +
        "Free some device storage and retry."
      );
    }

    return error?.message || String(error);
  }

  function isMediaFile(file) {
    const mime = file.type || "";

    if (
      mime.startsWith("audio/") ||
      mime.startsWith("video/")
    ) {
      return true;
    }

    return /\.(mp3|mp4|m4a|m4v|ogg|ogv|wav|flac|aac|webm|opus|mov|avi|mkv|3gp)$/i
      .test(file.name);
  }

  function setEmptyState(visible) {
    emptyStateEl.style.display = visible
      ? "block"
      : "none";
  }

  function setControlsEnabled(enabled) {
    btnPlay.disabled = !enabled;
    btnPrev.disabled = !enabled;
    btnNext.disabled = !enabled;
    btnShuffle.disabled = !enabled;

    fileInput.disabled = !activePlaylistId;

    // NEW: Language shuffle requires at least two tracks.

    btnShuffleByLanguage.disabled =
      !enabled ||
      (getActivePlaylist()?.trackIds.length ?? 0) < 2;
  }

  function getActivePlaylist() {
    return playlists.find(
      p => p.id === activePlaylistId
    ) ?? null;
  }

  async function refreshStorageInfo() {
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();

        storageInfoEl.textContent =
          `Storage: ${bytesToHuman(est.usage ?? NaN)} / ` +
          `${bytesToHuman(est.quota ?? NaN)}`;

      } else {
        storageInfoEl.textContent =
          "Storage: estimate unavailable";
      }

    } catch {
      storageInfoEl.textContent =
        "Storage: estimate unavailable";
    }
  }

  // ===========================================================
  // PROGRESS DIALOG
  //
  // Used for:
  // - Startup migration
  // - Media imports
  // - Language shuffle
  //
  // Generated entirely from JavaScript.
  // ===========================================================

  function openStorageProgress(title) {
    storageBusy = true;

    const dialog = document.createElement("dialog");

    dialog.className = "panel";

    Object.assign(dialog.style, {
      position: "fixed",
      margin: "auto",
      width: "calc(100% - 32px)",
      maxWidth: "440px",
      maxHeight: "85vh",
      overflowY: "auto",
      background: "var(--bg)",
      color: "var(--text)",
      border: "1px solid var(--stroke)",
      borderRadius: "var(--radius)",
      padding: "20px",
      boxShadow: "var(--shadow)"
    });

    const heading = document.createElement("h2");

    heading.textContent = title;

    Object.assign(heading.style, {
      fontSize: "16px",
      margin: "0 0 16px"
    });

    const status = document.createElement("div");

    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.textContent = "Preparing…";

    Object.assign(status.style, {
      fontSize: "13px",
      marginBottom: "12px",
      overflowWrap: "anywhere",
      whiteSpace: "pre-line",
      lineHeight: "1.5"
    });

    const progress = document.createElement("progress");

    progress.max = 100;
    progress.value = 0;

    progress.setAttribute(
      "aria-label",
      "Operation progress"
    );

    Object.assign(progress.style, {
      width: "100%",
      height: "14px",
      accentColor: "var(--primary)",
      marginBottom: "8px"
    });

    const percentage = document.createElement("div");

    percentage.className = "mini";
    percentage.textContent = "0%";

    Object.assign(percentage.style, {
      textAlign: "right",
      fontFamily: "var(--mono)"
    });

    const details = document.createElement("div");

    Object.assign(details.style, {
      fontSize: "12px",
      lineHeight: "1.6",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      maxHeight: "35vh",
      overflowY: "auto",
      marginTop: "14px"
    });

    const button = document.createElement("button");

    button.className = "btn btn--primary";
    button.textContent = "Done";
    button.type = "button";
    button.hidden = true;

    Object.assign(button.style, {
      width: "100%",
      minHeight: "44px",
      marginTop: "16px"
    });

    dialog.addEventListener("cancel", event => {
      event.preventDefault();
    });

    dialog.append(
      heading,
      status,
      progress,
      percentage,
      details,
      button
    );

    document.body.appendChild(dialog);

    storageDialog = {
      dialog,
      heading,
      status,
      progress,
      percentage,
      details,
      button,
      lastPercent: 0
    };

    dialog.showModal();
  }

  function updateStorageProgress(
    message,
    completed,
    total
  ) {
    if (!storageDialog) return;

    storageDialog.status.textContent = message;

    if (
      Number.isFinite(completed) &&
      Number.isFinite(total) &&
      total > 0
    ) {
      const percent = clamp(
        completed / total * 100,
        0,
        100
      );

      storageDialog.lastPercent = Math.max(
        storageDialog.lastPercent,
        percent
      );

      storageDialog.progress.value =
        storageDialog.lastPercent;

      storageDialog.percentage.textContent =
        `${Math.floor(storageDialog.lastPercent)}%`;

    } else {
      storageDialog.progress.removeAttribute("value");

      storageDialog.percentage.textContent =
        "Processing…";
    }
  }

  function closeStorageProgress() {
    if (storageDialog) {
      storageDialog.dialog.close();
      storageDialog.dialog.remove();

      storageDialog = null;
    }

    storageBusy = false;
  }

  function finishStorageProgress({
    title,
    message,
    details = "",
    failed = false,
    startupFailure = false
  }) {
    if (!storageDialog) return;

    const ui = storageDialog;

    ui.heading.textContent = title;
    ui.status.textContent = message;
    ui.details.textContent = details;

    ui.status.style.color = failed
      ? "var(--danger)"
      : "var(--text)";

    ui.progress.style.accentColor = failed
      ? "var(--danger)"
      : "#22c55e";

    if (!failed) {
      ui.progress.value = 100;
      ui.percentage.textContent = "100%";

    } else {
      ui.progress.value = ui.lastPercent;
      ui.percentage.textContent = "Errors detected";
    }

    ui.button.hidden = false;

    if (startupFailure) {
      ui.button.textContent = "Retry startup";

      ui.button.onclick = () => {
        window.location.reload();
      };

    } else {
      ui.button.textContent = "Done";
      ui.button.onclick = closeStorageProgress;
    }
  }

  // ===========================================================
  // BLOB -> BASE64
  //
  // Original JSON export format preserved.
  // ===========================================================

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        resolve(reader.result.split(",")[1]);
      };

      reader.onerror = () => {
        reject(reader.error);
      };

      reader.onabort = () => {
        reject(new Error("Base64 encoding interrupted."));
      };

      reader.readAsDataURL(blob);
    });
  }

  // ===========================================================
  // BASE64 -> BLOB
  //
  // Binary storage without audio transcoding.
  // 256 KiB decoding chunks.
  // Supports raw Base64 and Base64 data URLs.
  // ===========================================================

  async function base64ToBlob(
    input,
    mime,
    onProgress = null
  ) {
    if (typeof input !== "string") {
      throw new Error(
        "Audio payload is not a Base64 string."
      );
    }

    let encoded = input;

    let contentType = typeof mime === "string"
      ? mime
      : "";

    if (/^data:/i.test(encoded)) {
      const comma = encoded.indexOf(",");

      if (comma === -1) {
        throw new Error("Invalid media data URL.");
      }

      const header = encoded.slice(5, comma);

      if (!/;base64$/i.test(header)) {
        throw new Error(
          "Media data URL is not Base64 encoded."
        );
      }

      const embeddedMime = header.split(";")[0];

      contentType =
        contentType ||
        embeddedMime ||
        "application/octet-stream";

      encoded = encoded.slice(comma + 1);
    }

    if (/[\t\n\f\r ]/.test(encoded)) {
      encoded = encoded.replace(
        /[\t\n\f\r ]/g,
        ""
      );
    }

    if (encoded.length === 0) {
      throw new Error("Empty audio/video payload.");
    }

    if (encoded.length % 4 === 1) {
      throw new Error("Invalid Base64 payload length.");
    }

    const parts = [];
    const total = encoded.length;

    for (
      let offset = 0;
      offset < total;
      offset += BASE64_CHUNK_SIZE
    ) {
      const end = Math.min(
        offset + BASE64_CHUNK_SIZE,
        total
      );

      const chunk = encoded.slice(offset, end);

      if (
        end < total &&
        chunk.includes("=")
      ) {
        throw new Error("Invalid Base64 padding.");
      }

      let bytes;

      try {
        const binary = atob(chunk);

        bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }

      } catch {
        throw new Error(
          "Invalid or corrupted Base64 media."
        );
      }

      parts.push(bytes);

      // Yield after approximately 1 MiB of Base64 input.

      if (
        end === total ||
        end % (BASE64_CHUNK_SIZE * 4) === 0
      ) {
        if (onProgress) {
          onProgress(end, total);
        }

        await yieldToUI();
      }
    }

    return new Blob(parts, {
      type:
        contentType ||
        "application/octet-stream"
    });
  }

  // ===========================================================
  // LEGACY STORAGE MIGRATION HELPERS
  // ===========================================================

  function getLegacyMediaSources(track) {
    return LEGACY_AUDIO_FIELDS
      .filter(field => {
        return typeof track[field] === "string";
      })
      .map(field => ({
        field,
        value: track[field]
      }));
  }

  function isBinaryBuffer(value) {
    return (
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    );
  }

  // Verify binary equivalence before deleting redundant
  // legacy Base64 fields.

  async function blobsHaveSameBytes(first, second) {
    if (first.size !== second.size) {
      return false;
    }

    const chunkSize = 1024 * 1024;

    for (
      let offset = 0;
      offset < first.size;
      offset += chunkSize
    ) {
      const end = Math.min(
        offset + chunkSize,
        first.size
      );

      const [firstBuffer, secondBuffer] =
        await Promise.all([
          first.slice(offset, end).arrayBuffer(),
          second.slice(offset, end).arrayBuffer()
        ]);

      const a = new Uint8Array(firstBuffer);
      const b = new Uint8Array(secondBuffer);

      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
          return false;
        }
      }
    }

    return true;
  }

  // ===========================================================
  // COMMIT MIGRATED TRACK
  // ===========================================================

  function commitMigratedTrack(
    original,
    convertedBlob
  ) {
    return atomicStorageWrite(
      [STORES.tracks],

      (transaction, abort) => {
        const store =
          transaction.objectStore(STORES.tracks);

        const request = store.get(original.id);

        request.onsuccess = () => {
          try {
            const latest = request.result;

            // Do not recreate a deleted track.

            if (!latest) return;

            const originalSources =
              getLegacyMediaSources(original);

            const latestSources =
              getLegacyMediaSources(latest);

            // Another instance may have migrated it.

            if (
              latest.blob instanceof Blob &&
              latestSources.length === 0
            ) {
              return;
            }

            const sourcesUnchanged =
              originalSources.length ===
                latestSources.length &&

              originalSources.every((source, index) => {
                return (
                  source.field ===
                    latestSources[index].field &&

                  source.value ===
                    latestSources[index].value
                );
              });

            if (!sourcesUnchanged) {
              throw new Error(
                "Track changed during migration. Retry startup."
              );
            }

            if (original.blob instanceof Blob) {
              if (
                !(latest.blob instanceof Blob) ||
                latest.blob.size !== original.blob.size ||
                latest.blob.type !== original.blob.type
              ) {
                throw new Error(
                  "Binary media changed during migration."
                );
              }

            } else if (isBinaryBuffer(original.blob)) {
              if (
                !isBinaryBuffer(latest.blob) ||
                latest.blob.byteLength !==
                  original.blob.byteLength
              ) {
                throw new Error(
                  "Binary media changed during migration."
                );
              }

            } else if (latest.blob !== original.blob) {
              throw new Error(
                "Legacy media changed during migration."
              );
            }

            const updated = {
              ...latest,

              blob: convertedBlob,

              mime:
                latest.mime ||
                convertedBlob.type ||
                "application/octet-stream"
            };

            // Delete only verified legacy fields.

            for (const source of latestSources) {
              if (source.field !== "blob") {
                delete updated[source.field];
              }
            }

            store.put(updated);

          } catch (error) {
            abort(error);
          }
        };
      }
    );
  }

  // ===========================================================
  // STARTUP MIGRATION
  //
  // Existing Blob records are left unchanged.
  // One transaction per migrated track.
  // ===========================================================

  async function migrateLegacyAudioStorage() {
    updateStorageProgress(
      "Checking existing media storage…"
    );

    const keys = await idbGetAllKeys(STORES.tracks);
    const total = keys.length;

    let migrated = 0;
    let alreadyBinary = 0;

    for (let index = 0; index < total; index++) {
      const track = await idbGet(
        STORES.tracks,
        keys[index]
      );

      if (!track) continue;

      const title =
        track.title || `Track ${index + 1}`;

      updateStorageProgress(
        `Checking track ${index + 1}/${total}: ${title}`,
        index,
        total
      );

      try {
        const legacySources =
          getLegacyMediaSources(track);

        // Skip tracks already stored as Blob.

        if (
          track.blob instanceof Blob &&
          legacySources.length === 0
        ) {
          alreadyBinary++;

          updateStorageProgress(
            `Checked ${index + 1}/${total} track(s)`,
            index + 1,
            total
          );

          continue;
        }

        let convertedBlob = null;

        const mime =
          track.mime ||

          (
            track.blob instanceof Blob
              ? track.blob.type
              : ""
          ) ||

          (
            typeof track.type === "string"
              ? track.type
              : ""
          );

        if (track.blob instanceof Blob) {
          convertedBlob = track.blob;

        } else if (isBinaryBuffer(track.blob)) {
          convertedBlob = new Blob(
            [track.blob],
            {
              type:
                mime ||
                "application/octet-stream"
            }
          );

        } else if (
          track.blob != null &&
          typeof track.blob !== "string"
        ) {
          throw new Error(
            "Unsupported legacy binary representation."
          );
        }

        // Decode all recognised Base64 fields.

        for (
          let sourceIndex = 0;
          sourceIndex < legacySources.length;
          sourceIndex++
        ) {
          const source = legacySources[sourceIndex];

          const decoded = await base64ToBlob(
            source.value,
            mime,

            (completed, length) => {
              const fraction =
                (
                  sourceIndex +
                  completed / length
                ) / legacySources.length;

              updateStorageProgress(
                `Migrating ${index + 1}/${total}: ${title}`,
                index + fraction * 0.9,
                total
              );
            }
          );

          if (!convertedBlob) {
            convertedBlob = decoded;

          } else {
            const identical =
              await blobsHaveSameBytes(
                convertedBlob,
                decoded
              );

            if (!identical) {
              throw new Error(
                "Conflicting media representations. " +
                "Original record has been preserved."
              );
            }
          }
        }

        if (!(convertedBlob instanceof Blob)) {
          throw new Error(
            "No recognised audio/video payload was found."
          );
        }

        updateStorageProgress(
          `Saving migrated track ${index + 1}/${total}: ${title}`,
          index + 0.95,
          total
        );

        await commitMigratedTrack(
          track,
          convertedBlob
        );

        migrated++;

        updateStorageProgress(
          `Migrated track ${index + 1}/${total}`,
          index + 1,
          total
        );

        await yieldToUI();

      } catch (error) {
        throw new Error(
          `Track "${title}" (${track.id}): ` +
          storageErrorMessage(error)
        );
      }
    }

    console.info(
      "[Shenyin] Storage migration complete",
      {
        total,
        migrated,
        alreadyBinary
      }
    );

    updateStorageProgress(
      `Storage check complete. ${migrated} track(s) migrated.`,
      1,
      1
    );

    return {
      total,
      migrated,
      alreadyBinary
    };
  }

  // ===========================================================
  // READ JSON FILE WITH PROGRESS
  // ===========================================================

  function readImportFile(file, report) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onprogress = event => {
        if (event.lengthComputable && event.total > 0) {
          report(
            event.loaded / event.total * 0.20,

            `Reading ${file.name}\n` +
            `${bytesToHuman(event.loaded)} / ` +
            `${bytesToHuman(event.total)}`
          );

        } else {
          report(
            0,
            `Reading ${file.name}…`
          );
        }
      };

      reader.onload = () => {
        resolve(reader.result);
      };

      reader.onerror = () => {
        reject(
          reader.error ||
          new Error("Could not read the file.")
        );
      };

      reader.onabort = () => {
        reject(
          new Error("File reading was interrupted.")
        );
      };

      reader.readAsText(file);
    });
  }

  // ===========================================================
  // PREPARE JSON IMPORT
  //
  // Original JSON version 1 format.
  //
  // Progress allocation per file:
  //  0% - 20% : file reading
  // 20% - 25% : JSON parsing
  // 25% - 80% : Base64 conversion
  // 80% - 99% : database writing
  // 100%      : transaction committed
  // ===========================================================

  async function prepareJSONImport(
    file,
    mode,
    report
  ) {
    report(
      0,
      `Reading ${file.name}…`
    );

    let text = await readImportFile(
      file,
      report
    );

    report(
      0.20,
      "Parsing JSON…"
    );

    await yieldToUI();

    let data;

    try {
      data = JSON.parse(text);

    } catch (error) {
      throw new Error(
        `Invalid JSON: ${error.message}`
      );

    } finally {
      text = null;
    }

    if (
      !data ||
      data.version !== 1 ||
      !Array.isArray(data.tracks)
    ) {
      throw new Error(
        "Invalid playlist format. Expected JSON version 1."
      );
    }

    if (
      mode === "new" &&
      (
        !data.playlist ||
        typeof data.playlist !== "object"
      )
    ) {
      throw new Error(
        "Playlist metadata is missing."
      );
    }

    const playlistName =
      typeof data.playlist?.name === "string"
        ? data.playlist.name || "Imported Playlist"
        : "Imported Playlist";

    const total = data.tracks.length;
    const records = [];

    report(
      0.25,
      `JSON validated. ${total} track(s) detected.`
    );

    await yieldToUI();

    for (let index = 0; index < total; index++) {
      const track = data.tracks[index];

      if (
        !track ||
        typeof track.data !== "string"
      ) {
        throw new Error(
          `Track ${index + 1}/${total}: missing media data.`
        );
      }

      const title =
        typeof track.title === "string" &&
        track.title

          ? track.title
          : "Untitled";

      report(
        0.25 + 0.55 * (index / total),

        `Converting track ${index + 1}/${total}: ${title}`
      );

      let blob;

      try {
        blob = await base64ToBlob(
          track.data,
          track.mime,

          (completed, length) => {
            const fraction =
              (index + completed / length) /
              total;

            report(
              0.25 + 0.55 * fraction,

              `Converting track ${index + 1}/${total}: ${title}\n` +
              `${Math.floor(completed / length * 100)}% of current track`
            );
          }
        );

      } catch (error) {
        throw new Error(
          `Track ${index + 1}/${total} "${title}": ` +
          storageErrorMessage(error)
        );
      }

      records.push({
        id: uid("tr"),

        title,

        blob,

        mime:
          (
            typeof track.mime === "string"
              ? track.mime
              : ""
          ) ||

          blob.type ||
          "application/octet-stream",

        createdAt: Date.now(),
        updatedAt: Date.now()
      });

      // Release processed Base64 references.

      data.tracks[index] = null;

      report(
        0.25 + 0.55 * ((index + 1) / total),

        `Converted ${index + 1}/${total} track(s)`
      );

      await yieldToUI();
    }

    data = null;

    report(
      0.80,
      `${records.length} track(s) ready for storage.`
    );

    return {
      playlistName,
      records
    };
  }

  // ===========================================================
  // PREPARE DIRECT AUDIO / VIDEO IMPORT
  // ===========================================================

  function prepareMediaImport(file) {
    const baseName =
      (file.name || "Untitled")
        .replace(/\.[^/.]+$/, "");

    return [{
      id: uid("tr"),

      title: baseName || "Untitled",

      blob: file,

      mime:
        file.type ||
        "application/octet-stream",

      createdAt: Date.now(),
      updatedAt: Date.now()
    }];
  }

  // ===========================================================
  // ATOMIC IMPORT
  //
  // Track records and playlist record are committed
  // in the same IndexedDB transaction.
  // ===========================================================

  async function commitImportedTracks({
    records,
    targetPlaylistId = null,
    playlistName = "Imported Playlist",
    report
  }) {
    const isNewPlaylist =
      targetPlaylistId === null;

    const playlistId = isNewPlaylist
      ? uid("pl")
      : targetPlaylistId;

    const total = records.length;

    report(
      0.80,
      "Preparing database transaction…"
    );

    await yieldToUI();

    await atomicStorageWrite(
      [STORES.tracks, STORES.playlists],

      (transaction, abort) => {
        const trackStore =
          transaction.objectStore(STORES.tracks);

        const playlistStore =
          transaction.objectStore(STORES.playlists);

        let playlist;
        let index = 0;

        function writeNextTrack() {
          try {
            if (index >= total) {
              const updatedPlaylist = {
                ...playlist,

                trackIds: [
                  ...playlist.trackIds,

                  ...records.map(
                    record => record.id
                  )
                ],

                updatedAt: Date.now()
              };

              report(
                0.99,
                "Committing playlist to storage…"
              );

              const request = isNewPlaylist
                ? playlistStore.add(updatedPlaylist)
                : playlistStore.put(updatedPlaylist);

              request.onerror = () => {
                abort(
                  new Error(
                    "Playlist write failed: " +
                    storageErrorMessage(request.error)
                  )
                );
              };

              return;
            }

            const record = records[index];

            report(
              0.80 + 0.18 * (index / total),

              `Writing track ${index + 1}/${total}: ${record.title}`
            );

            // add() prevents replacing existing records.

            const request = trackStore.add(record);

            request.onerror = () => {
              abort(
                new Error(
                  `Track "${record.title}": ` +
                  storageErrorMessage(request.error)
                )
              );
            };

            request.onsuccess = () => {
              index++;

              report(
                0.80 + 0.18 * (index / total),

                `Staged ${index}/${total} track(s)`
              );

              // Remain inside IndexedDB callbacks.

              writeNextTrack();
            };

          } catch (error) {
            abort(error);
          }
        }

        if (isNewPlaylist) {
          playlist = {
            id: playlistId,

            name: playlistName,

            trackIds: [],

            createdAt: Date.now(),
            updatedAt: Date.now()
          };

          writeNextTrack();

        } else {
          const request =
            playlistStore.get(playlistId);

          request.onsuccess = () => {
            try {
              playlist = request.result;

              if (!playlist) {
                throw new Error(
                  "The destination playlist no longer exists."
                );
              }

              if (!Array.isArray(playlist.trackIds)) {
                throw new Error(
                  "Invalid destination playlist."
                );
              }

              writeNextTrack();

            } catch (error) {
              abort(error);
            }
          };
        }
      }
    );

    report(
      1,
      "Database commit complete."
    );

    return playlistId;
  }

  // ===========================================================
  // SEQUENTIAL IMPORT CONTROLLER
  // ===========================================================

  async function runStorageImports(
    files,
    mode = "append"
  ) {
    if (!startupReady || storageBusy) return;
    if (!files.length) return;

    const destinationPlaylistId =
      activePlaylistId;

    openStorageProgress("Importing media");

    const successes = [];
    const failures = [];
    const skipped = [];

    let importedTracks = 0;
    let newPlaylistId = null;

    await yieldToUI();

    try {
      if (
        mode === "append" &&
        !destinationPlaylistId
      ) {
        throw new Error(
          "Select or create a playlist before importing media."
        );
      }

      const jsonFiles = [];
      const mediaFiles = [];

      for (const file of files) {
        if (
          mode === "new" ||
          /\.json$/i.test(file.name)
        ) {
          jsonFiles.push(file);

        } else if (isMediaFile(file)) {
          mediaFiles.push(file);

        } else {
          skipped.push(file.name);
        }
      }

      const queue = [
        ...jsonFiles.map(file => ({
          file,
          type: "json"
        })),

        ...mediaFiles.map(file => ({
          file,
          type: "media"
        }))
      ];

      const totalFiles = queue.length;

      for (
        let fileIndex = 0;
        fileIndex < totalFiles;
        fileIndex++
      ) {
        const item = queue[fileIndex];
        const file = item.file;

        const label =
          `File ${fileIndex + 1}/${totalFiles}: ${file.name}`;

        const report = (fraction, message) => {
          const globalFraction =
            (
              fileIndex +
              clamp(fraction, 0, 1)
            ) / totalFiles;

          updateStorageProgress(
            `${label}\n${message}`,
            globalFraction * 95,
            100
          );
        };

        try {
          let records;
          let playlistName = "Imported Playlist";

          if (item.type === "json") {
            const prepared =
              await prepareJSONImport(
                file,
                mode,
                report
              );

            records = prepared.records;

            playlistName =
              prepared.playlistName;

          } else {
            report(
              0.25,
              "Preparing binary media…"
            );

            await yieldToUI();

            records = prepareMediaImport(file);
          }

          const committedPlaylistId =
            await commitImportedTracks({
              records,

              targetPlaylistId:
                mode === "new"
                  ? null
                  : destinationPlaylistId,

              playlistName,

              report
            });

          importedTracks += records.length;

          successes.push(
            `${file.name}: ${records.length} track(s) imported.`
          );

          if (mode === "new") {
            newPlaylistId =
              committedPlaylistId;
          }

          records.length = 0;

          report(
            1,
            "Import committed successfully."
          );

          await yieldToUI();

        } catch (error) {
          const message =
            storageErrorMessage(error);

          failures.push(
            `${file.name}: ${message}`
          );

          console.error(
            "[Shenyin] Import failed:",
            file.name,
            error
          );

          report(
            1,
            `Import failed: ${message}`
          );

          if (storageDialog) {
            storageDialog.details.textContent =
              failures.join("\n\n");
          }

          await yieldToUI();
        }
      }

      updateStorageProgress(
        "Refreshing playlists…",
        95,
        100
      );

      if (newPlaylistId) {
        try {
          await stopPlayback();

        } catch (error) {
          console.warn(
            "[Shenyin] Playback cleanup:",
            error
          );
        }

        activePlaylistId = newPlaylistId;
        currentIndex = -1;
      }

      try {
        await loadPlaylists();

        renderPlaylists();

        updateStorageProgress(
          "Refreshing tracks…",
          97,
          100
        );

        await renderTracks();

        updateStorageProgress(
          "Updating storage information…",
          99,
          100
        );

        await refreshStorageInfo();

        if (newPlaylistId) {
          saveLastPlaybackState();
        }

      } catch (error) {
        failures.push(
          "Interface refresh failed. " +
          "Previously committed imports remain saved. " +
          "Reload the application. " +
          storageErrorMessage(error)
        );
      }

    } catch (error) {
      failures.push(
        storageErrorMessage(error)
      );
    }

    const report = [
      `Imported tracks: ${importedTracks}`,
      `Successful files: ${successes.length}`,
      `Errors: ${failures.length}`,
      `Skipped files: ${skipped.length}`
    ];

    if (successes.length) {
      report.push(
        "",
        "IMPORTED",
        ...successes
      );
    }

    if (failures.length) {
      report.push(
        "",
        "ERRORS",
        ...failures
      );
    }

    if (skipped.length) {
      report.push(
        "",
        "SKIPPED — UNSUPPORTED FORMAT",
        ...skipped
      );
    }

    const hasErrors = failures.length > 0;

    const hasWarnings =
      hasErrors || skipped.length > 0;

    finishStorageProgress({
      title: hasWarnings
        ? "Import finished with warnings"
        : "Import complete",

      message:
        `${importedTracks} track(s) imported successfully.`,

      details: report.join("\n"),

      failed: hasErrors
    });
  }

  // ===========================================================
  // SEEK BAR AND TIME DISPLAY
  // ===========================================================

  function formatTime(s) {
    if (!isFinite(s) || isNaN(s)) {
      return "—";
    }

    const m = Math.floor(s / 60);

    const sec = String(
      Math.floor(s % 60)
    ).padStart(2, "0");

    return `${m}:${sec}`;
  }

  function updateSeekBar() {
    if (isSeeking) return;

    const dur = mediaEl.duration;
    const cur = mediaEl.currentTime;

    seekBar.value =
      isFinite(dur) && dur > 0
        ? (cur / dur) * 1000
        : 0;

    timeDisplay.textContent =
      isFinite(dur)

        ? `${formatTime(cur)} / ${formatTime(dur)}`

        : formatTime(cur);

    if (
      "mediaSession" in navigator &&
      isFinite(dur) &&
      dur > 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: mediaEl.playbackRate,
          position: cur
        });

      } catch {
        // Not supported on all platforms.
      }
    }
  }

  function resetSeekBar() {
    seekBar.value = 0;
    seekBar.disabled = true;
    timeDisplay.textContent = "—";
  }

  mediaEl.addEventListener(
    "loadedmetadata",
    () => {
      seekBar.disabled = false;
      updateSeekBar();
      emitCurrentTrack("metadata-loaded");
    }
  );

  mediaEl.addEventListener(
    "timeupdate",
    () => {
      updateSeekBar();
      saveLastPlaybackState();
    }
  );

  seekBar.addEventListener("input", () => {
    isSeeking = true;

    const preview =
      (seekBar.value / 1000) *
      mediaEl.duration;

    timeDisplay.textContent =
      `${formatTime(preview)} / ` +
      `${formatTime(mediaEl.duration)}`;
  });

  seekBar.addEventListener("change", () => {
    if (isFinite(mediaEl.duration)) {
      mediaEl.currentTime =
        (seekBar.value / 1000) *
        mediaEl.duration;
    }

    isSeeking = false;

    saveLastPlaybackState();
    emitPlaybackState();
  });

  mediaEl.addEventListener("error", () => {
    const code = mediaEl.error?.code ?? "?";

    nowPlayingEl.textContent =
      `⚠️ Cannot play this file (error ${code})`;

    resetSeekBar();
  });

  // ===========================================================
  // PLAY / PAUSE BUTTON
  // ===========================================================

  function updatePlayBtn() {
    btnPlay.textContent = mediaEl.paused
      ? "▶️ Play"
      : "⏸ Pause";
  }

  mediaEl.addEventListener(
    "play",
    updatePlayBtn
  );

  mediaEl.addEventListener(
    "pause",
    updatePlayBtn
  );

  // ===========================================================
  // PLAYBACK STATE PERSISTENCE
  // ===========================================================

  function saveLastPlaybackState() {
    if (!startupReady) return;

    try {
      const p = getActivePlaylist();

      const trackId =
        p &&
        currentIndex >= 0 &&
        currentIndex < p.trackIds.length

          ? p.trackIds[currentIndex]
          : null;

      let currentTime =
        Number.isFinite(mediaEl.currentTime)
          ? mediaEl.currentTime
          : 0;

      if (!currentObjectUrl && trackId) {
        try {
          const previous = JSON.parse(
            localStorage.getItem(LAST_STATE_KEY) || "{}"
          );

          if (
            previous.activePlaylistId ===
              activePlaylistId &&

            previous.trackId === trackId
          ) {
            currentTime =
              Number(previous.currentTime) || 0;
          }

        } catch {
          // Ignore invalid previous state.
        }
      }

      localStorage.setItem(
        LAST_STATE_KEY,

        JSON.stringify({
          activePlaylistId,

          trackId,

          currentTime,

          trackListScrollTop:
            trackListEl.scrollTop ||
            window.scrollY
        })
      );

    } catch {
      // Ignore persistence errors.
    }
  }

  function restoreTrackListScroll() {
    try {
      const raw =
        localStorage.getItem(LAST_STATE_KEY);

      if (!raw) return;

      const last = JSON.parse(raw);

      const scrollTop =
        Number(last.trackListScrollTop ?? 0);

      requestAnimationFrame(() => {
        if (
          trackListEl.scrollHeight >
          trackListEl.clientHeight
        ) {
          trackListEl.scrollTop = scrollTop;

        } else {
          window.scrollTo(0, scrollTop);
        }
      });

    } catch {
      // Ignore persistence errors.
    }
  }

  function clearLastPlaybackState() {
    try {
      localStorage.removeItem(LAST_STATE_KEY);

    } catch {
      // Ignore persistence errors.
    }
  }

  // ===========================================================
  // PLAYLIST RENDERING
  // ===========================================================

  function renderPlaylists() {
    playlistListEl.innerHTML = "";

    if (playlists.length === 0) {
      const div = document.createElement("div");

      div.className = "empty";
      div.style.display = "block";

      div.textContent =
        "No playlists. Create one to get started.";

      playlistListEl.appendChild(div);

      return;
    }

    for (const p of playlists) {
      const item = document.createElement("div");

      item.className =
        `item ${
          p.id === activePlaylistId
            ? "item--active"
            : ""
        }`;

      item.style.cursor = "pointer";

      item.onclick = () => {
        setActivePlaylist(p.id);
      };

      const left = document.createElement("div");

      left.className = "item__left";

      const titleInput =
        document.createElement("input");

      titleInput.className = "inputTitle";
      titleInput.value = p.name;
      titleInput.title = "Tap to rename";

      titleInput.onclick = e => {
        e.stopPropagation();
      };

      titleInput.onkeydown = e => {
        if (e.key === "Enter") {
          titleInput.blur();
        }
      };

      titleInput.onblur = async () => {
        const newName =
          titleInput.value.trim() ||
          "Untitled";

        if (newName === p.name) return;

        await idbPut(STORES.playlists, {
          ...p,

          name: newName,
          updatedAt: Date.now()
        });

        await loadPlaylists();

        renderPlaylists();

        if (activePlaylistId === p.id) {
          activePlaylistBadge.textContent =
            newName;
        }
      };

      const meta =
        document.createElement("div");

      meta.className = "item__meta";

      meta.textContent =
        `${p.trackIds.length} track(s)`;

      left.appendChild(titleInput);
      left.appendChild(meta);

      const actions =
        document.createElement("div");

      actions.className = "item__actions";

      const btnExport =
        document.createElement("button");

      btnExport.className = "iconbtn";
      btnExport.textContent = "📤";
      btnExport.title = "Export playlist";

      btnExport.onclick = e => {
        e.stopPropagation();
        exportPlaylist(p.id);
      };

      const btnDel =
        document.createElement("button");

      btnDel.className = "iconbtn";
      btnDel.textContent = "🗑️";
      btnDel.title = "Delete playlist";

      btnDel.onclick = e => {
        e.stopPropagation();
        deletePlaylist(p.id);
      };

      actions.appendChild(btnExport);
      actions.appendChild(btnDel);

      item.appendChild(left);
      item.appendChild(actions);

      playlistListEl.appendChild(item);
    }
  }

  // ===========================================================
  // TRACK RENDERING
  // ===========================================================

  async function renderTracks() {
    const p = getActivePlaylist();

    trackListEl.innerHTML = "";

    if (mediaEl.paused && currentIndex < 0) {
      nowPlayingEl.textContent = "—";
    }

    if (!p) {
      activePlaylistBadge.textContent =
        "No playlist";

      setEmptyState(true);
      setControlsEnabled(false);

      return;
    }

    activePlaylistBadge.textContent = p.name;

    if (p.trackIds.length === 0) {
      setEmptyState(true);
      setControlsEnabled(false);

      return;
    }

    setEmptyState(false);
    setControlsEnabled(true);

    for (let i = 0; i < p.trackIds.length; i++) {
      const trackId = p.trackIds[i];

      const t = await idbGet(
        STORES.tracks,
        trackId
      );

      if (!t) continue;

      const row = document.createElement("div");

      row.className = "item";

      const left = document.createElement("div");

      left.className = "item__left";

      const titleInput =
        document.createElement("input");

      titleInput.className = "inputTitle";

      titleInput.value =
        t.title ?? "Untitled";

      titleInput.title =
        "Click to edit title (saved on blur)";

      titleInput.onkeydown = e => {
        if (e.key === "Enter") {
          titleInput.blur();
        }
      };

      titleInput.onblur = async () => {
        const newTitle =
          titleInput.value.trim() ||
          "Untitled";

        if (newTitle === t.title) return;

        await idbPut(STORES.tracks, {
          ...t,

          title: newTitle,
          updatedAt: Date.now()
        });

        const ap = getActivePlaylist();

        if (
          ap &&
          currentIndex === i &&
          ap.trackIds[currentIndex] === trackId
        ) {
          nowPlayingEl.textContent =
            `Playing: ${newTitle}`;
        }
      };

      const meta =
        document.createElement("div");

      meta.className = "item__meta";

      const typeEmoji =
        (t.mime || "").startsWith("video/")
          ? "🎬"
          : "🎵";

      meta.textContent =
        `${typeEmoji} ${t.mime || "unknown"} · ` +
        `${trackId.slice(0, 8)}…`;

      left.appendChild(titleInput);
      left.appendChild(meta);

      const actions =
        document.createElement("div");

      actions.className = "item__actions";

      // Move track up.

      const btnUp =
        document.createElement("button");

      btnUp.className = "iconbtn";
      btnUp.textContent = "↑";
      btnUp.title = "Move up";
      btnUp.disabled = i === 0;

      btnUp.onclick = e => {
        e.preventDefault();
        e.stopPropagation();

        moveTrack(i, -1);
      };

      // Move track down.

      const btnDown =
        document.createElement("button");

      btnDown.className = "iconbtn";
      btnDown.textContent = "↓";
      btnDown.title = "Move down";

      btnDown.disabled =
        i === p.trackIds.length - 1;

      btnDown.onclick = e => {
        e.preventDefault();
        e.stopPropagation();

        moveTrack(i, +1);
      };

      // Copy track to another playlist.

      const btnCopyTrack =
        document.createElement("button");

      btnCopyTrack.className = "iconbtn";
      btnCopyTrack.textContent = "📋";
      btnCopyTrack.title = "Copy to playlist";

      btnCopyTrack.onclick = () => {
        copyTrackToPlaylist(trackId);
      };

      // Play track.

      const btnPlayThis =
        document.createElement("button");

      btnPlayThis.className =
        "btn btn--primary";

      btnPlayThis.textContent = "▶️";
      btnPlayThis.title = "Play this track";

      btnPlayThis.onclick = () => {
        if (storageBusy) return;
        playIndex(i);
      };

      // Delete track.

      const btnDelTrack =
        document.createElement("button");

      btnDelTrack.className = "iconbtn";
      btnDelTrack.textContent = "🗑️";
      btnDelTrack.title = "Remove track";

      btnDelTrack.onclick = () => {
        removeTrackFromPlaylist(i);
      };

      actions.appendChild(btnUp);
      actions.appendChild(btnDown);
      actions.appendChild(btnCopyTrack);
      actions.appendChild(btnPlayThis);
      actions.appendChild(btnDelTrack);

      row.appendChild(left);
      row.appendChild(actions);

      trackListEl.appendChild(row);
    }
  }

  // ===========================================================
  // CORE PLAYLIST ACTIONS
  // ===========================================================

  async function loadPlaylists() {
    playlists = await idbGetAll(
      STORES.playlists
    );

    playlists.sort(
      (a, b) =>
        (b.updatedAt ?? 0) -
        (a.updatedAt ?? 0)
    );
  }

  async function createPlaylist() {
    if (!startupReady || storageBusy) return;

    const name = prompt(
      "Playlist name?",
      `Playlist ${playlists.length + 1}`
    );

    if (!name) return;

    const p = {
      id: uid("pl"),

      name:
        name.trim() ||
        "Untitled",

      trackIds: [],

      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    await idbPut(
      STORES.playlists,
      p
    );

    await loadPlaylists();

    activePlaylistId = p.id;
    currentIndex = -1;

    await stopPlayback();

    renderPlaylists();
    await renderTracks();
  }

  async function setActivePlaylist(playlistId) {
    if (!startupReady || storageBusy) return;

    activePlaylistId = playlistId;
    currentIndex = -1;

    await stopPlayback();

    saveLastPlaybackState();

    renderPlaylists();

    await renderTracks();
  }

  // ===========================================================
  // COPY TRACK TO ANOTHER PLAYLIST
  //
  // Each playlist keeps its independent track record.
  // No shared track IDs or media reference counting.
  // ===========================================================

  async function copyTrackToPlaylist(trackId) {
    if (!startupReady || storageBusy) return;

    const sourceTrack = await idbGet(
      STORES.tracks,
      trackId
    );

    if (!sourceTrack) return;

    const dialog =
      document.createElement("dialog");

    dialog.className = "panel";

    dialog.style.background = "var(--bg)";
    dialog.style.color = "var(--text)";
    dialog.style.border = "1px solid var(--stroke)";
    dialog.style.borderRadius = "var(--radius)";
    dialog.style.padding = "var(--pad)";
    dialog.style.boxShadow = "var(--shadow)";

    let selectedPlaylist = null;

    const list =
      document.createElement("div");

    list.className = "list";

    for (const p of playlists) {
      const row =
        document.createElement("div");

      row.className = "item";
      row.style.cursor = "pointer";
      row.textContent = p.name;

      row.onclick = () => {
        selectedPlaylist = p;

        [...list.children].forEach(el => {
          el.classList.remove("item--active");
        });

        row.classList.add("item--active");
      };

      list.appendChild(row);
    }

    dialog.appendChild(list);

    const btnCopy =
      document.createElement("button");

    btnCopy.className = "btn btn--primary";
    btnCopy.textContent = "📋 Copy";

    const btnCancel =
      document.createElement("button");

    btnCancel.className = "btn";
    btnCancel.textContent = "Cancel";

    dialog.appendChild(btnCopy);
    dialog.appendChild(btnCancel);

    document.body.appendChild(dialog);

    btnCancel.onclick = () => {
      dialog.close();
      dialog.remove();
    };

    btnCopy.onclick = async () => {
      const targetPlaylist =
        selectedPlaylist;

      if (!targetPlaylist) return;

      const newTrackId = uid("tr");

      await idbPut(STORES.tracks, {
        ...sourceTrack,

        id: newTrackId,

        createdAt: Date.now(),
        updatedAt: Date.now()
      });

      await idbPut(STORES.playlists, {
        ...targetPlaylist,

        trackIds: [
          ...targetPlaylist.trackIds,
          newTrackId
        ],

        updatedAt: Date.now()
      });

      dialog.close();
      dialog.remove();

      await loadPlaylists();

      renderPlaylists();

      await renderTracks();
      await refreshStorageInfo();
    };

    dialog.showModal();
  }

  // ===========================================================
  // REORDER TRACKS MANUALLY
  // ===========================================================

  async function moveTrack(index, delta) {
    if (!startupReady || storageBusy) return;

    if (isReorderingTrack) return;

    isReorderingTrack = true;

    try {
      const p = getActivePlaylist();

      if (!p) return;

      const scrollTop =
        trackListEl.scrollTop ||
        window.scrollY;

      const nextIndex = clamp(
        index + delta,
        0,
        p.trackIds.length - 1
      );

      if (nextIndex === index) return;

      const ids = [...p.trackIds];

      const [moved] = ids.splice(index, 1);

      ids.splice(nextIndex, 0, moved);

      // Preserve updatedAt so playlist order does not jump.

      const updated = {
        ...p,
        trackIds: ids
      };

      await idbPut(
        STORES.playlists,
        updated
      );

      const playlistIndex =
        playlists.findIndex(
          pl => pl.id === p.id
        );

      if (playlistIndex !== -1) {
        playlists[playlistIndex] =
          updated;
      }

      if (currentIndex === index) {
        currentIndex = nextIndex;

      } else if (currentIndex === nextIndex) {
        currentIndex = index;
      }

      await renderTracks();

      requestAnimationFrame(() => {
        if (
          trackListEl.scrollHeight >
          trackListEl.clientHeight
        ) {
          trackListEl.scrollTop =
            scrollTop;

        } else {
          window.scrollTo(0, scrollTop);
        }

        saveLastPlaybackState();
      });

    } finally {
      isReorderingTrack = false;
    }
  }

  // ===========================================================
  // REMOVE TRACK
  // ===========================================================

  async function removeTrackFromPlaylist(trackIndex) {
    if (!startupReady || storageBusy) return;

    const p = getActivePlaylist();

    if (!p) return;

    const trackId = p.trackIds[trackIndex];

    const newTrackIds = p.trackIds.filter(
      (_, i) => i !== trackIndex
    );

    await idbPut(STORES.playlists, {
      ...p,

      trackIds: newTrackIds,
      updatedAt: Date.now()
    });

    await idbDelete(
      STORES.tracks,
      trackId
    );

    try {
      const raw = localStorage.getItem(
        LAST_STATE_KEY
      );

      if (raw) {
        const last = JSON.parse(raw);

        if (last?.trackId === trackId) {
          clearLastPlaybackState();
        }
      }

    } catch {
      clearLastPlaybackState();
    }

    if (currentIndex === trackIndex) {
      await stopPlayback();

      currentIndex = -1;

    } else if (currentIndex > trackIndex) {
      currentIndex--;
    }

    await loadPlaylists();

    renderPlaylists();

    await renderTracks();
    await refreshStorageInfo();
  }

  // ===========================================================
  // DELETE PLAYLIST
  // ===========================================================

  async function deletePlaylist(playlistId) {
    if (!startupReady || storageBusy) return;

    const p = playlists.find(
      pl => pl.id === playlistId
    );

    if (!p) return;

    if (
      !confirm(
        `Delete playlist "${p.name}" and all its tracks?`
      )
    ) {
      return;
    }

    for (const trackId of p.trackIds) {
      await idbDelete(
        STORES.tracks,
        trackId
      );
    }

    await idbDelete(
      STORES.playlists,
      playlistId
    );

    try {
      const raw = localStorage.getItem(
        LAST_STATE_KEY
      );

      if (raw) {
        const last = JSON.parse(raw);

        if (
          last?.activePlaylistId ===
          playlistId
        ) {
          clearLastPlaybackState();
        }
      }

    } catch {
      clearLastPlaybackState();
    }

    if (activePlaylistId === playlistId) {
      activePlaylistId = null;
      currentIndex = -1;

      await stopPlayback();
    }

    await loadPlaylists();

    renderPlaylists();

    await renderTracks();
    await refreshStorageInfo();
  }

  // ===========================================================
  // EXPORT PLAYLIST
  //
  // JSON version 1 preserved exactly.
  // ===========================================================

  async function exportPlaylist(playlistId) {
    if (!startupReady || storageBusy) return;

    const p = playlists.find(
      pl => pl.id === playlistId
    );

    if (!p) return;

    nowPlayingEl.textContent =
      "⏳ Exporting…";

    try {
      const tracks = [];

      for (const trackId of p.trackIds) {
        const t = await idbGet(
          STORES.tracks,
          trackId
        );

        if (!t) continue;

        const data = await blobToBase64(
          t.blob
        );

        tracks.push({
          title: t.title,
          mime: t.mime,
          data
        });
      }

      const payload = JSON.stringify({
        version: 1,

        playlist: {
          name: p.name,
          createdAt: p.createdAt
        },

        tracks
      });

      const blob = new Blob(
        [payload],
        {
          type: "application/json"
        }
      );

      const url = URL.createObjectURL(blob);

      const a = Object.assign(
        document.createElement("a"),

        {
          href: url,

          download:
            `${p.name.replace(/[^a-z0-9]/gi, "_")}_playlist.json`
        }
      );

      a.click();

      URL.revokeObjectURL(url);

    } catch (err) {
      alert(
        `Export failed: ${err.message}`
      );

    } finally {
      nowPlayingEl.textContent =
        mediaEl.paused
          ? "—"
          : nowPlayingEl.textContent;
    }
  }

  // ===========================================================
  // PLAYBACK
  // ===========================================================

  async function stopPlayback() {
    if (currentObjectUrl) {
      URL.revokeObjectURL(
        currentObjectUrl
      );

      currentObjectUrl = null;
    }

    mediaEl.pause();

    mediaEl.removeAttribute("src");
    mediaEl.load();

    mediaEl.classList.remove("visible");

    nowPlayingEl.textContent = "—";

    resetSeekBar();

    await releaseWakeLock();

    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState =
        "none";
    }
  }

  async function playIndex(
    index,
    startTime = 0
  ) {
    if (!startupReady) return;

    const p = getActivePlaylist();

    if (!p || p.trackIds.length === 0) {
      return;
    }

    currentIndex = clamp(
      index,
      0,
      p.trackIds.length - 1
    );

    const trackId =
      p.trackIds[currentIndex];

    const t = await idbGet(
      STORES.tracks,
      trackId
    );

    const latestPlaylist =
      getActivePlaylist();

    if (
      !latestPlaylist ||
      latestPlaylist.id !== p.id ||
      latestPlaylist.trackIds[currentIndex] !== trackId
    ) {
      return;
    }

    if (!t) {
      clearLastPlaybackState();

      currentIndex = -1;
      nowPlayingEl.textContent = "—";

      return;
    }

    if (!(t.blob instanceof Blob)) {
      nowPlayingEl.textContent =
        "⚠️ Invalid media storage. Restart the application.";

      return;
    }

    if (currentObjectUrl) {
      URL.revokeObjectURL(
        currentObjectUrl
      );
    }

    currentObjectUrl =
      URL.createObjectURL(t.blob);

    mediaEl.src = currentObjectUrl;

    mediaEl.addEventListener(
      "loadedmetadata",

      () => {
        if (
          Number.isFinite(startTime) &&
          startTime > 0 &&
          Number.isFinite(mediaEl.duration) &&
          startTime < mediaEl.duration
        ) {
          mediaEl.currentTime = startTime;
        }
      },

      { once: true }
    );

    const isVideo =
      (t.mime || "").startsWith("video/");

    mediaEl.classList.toggle(
      "visible",
      isVideo
    );

    nowPlayingEl.textContent =
      `Playing: ${t.title ?? "Untitled"}`;

    saveLastPlaybackState();

    setMediaSessionMetadata(t);

    emitCurrentTrack("track-selected");

    try {
      await mediaEl.play();
      await acquireWakeLock();

      emitCurrentTrack("play-started");

    } catch {
      // Autoplay blocked.
    }
  }

  async function playCurrentOrFirst() {
    const p = getActivePlaylist();

    if (!p || p.trackIds.length === 0) {
      return;
    }

    if (
      currentIndex >= 0 &&
      mediaEl.src &&
      mediaEl.paused
    ) {
      try {
        await mediaEl.play();
        await acquireWakeLock();

        return;

      } catch {
        // Fall through.
      }
    }

    if (currentIndex < 0) {
      currentIndex = 0;
    }

    let startTime = 0;

    try {
      const last = JSON.parse(
        localStorage.getItem(
          LAST_STATE_KEY
        ) || "{}"
      );

      const trackId =
        p.trackIds[currentIndex];

      if (
        last?.activePlaylistId === activePlaylistId &&
        last?.trackId === trackId
      ) {
        startTime =
          Number(last.currentTime ?? 0);
      }

    } catch {
      startTime = 0;
    }

    await playIndex(
      currentIndex,
      startTime
    );
  }

  async function togglePlayPause() {
    if (!startupReady || storageBusy) return;

    if (!mediaEl.paused) {
      mediaEl.pause();

      await releaseWakeLock();

    } else {
      await playCurrentOrFirst();
    }
  }

  // ===========================================================
  // ORIGINAL RANDOM PLAYBACK
  // ===========================================================

  function getRandomTrackIndex(
    excludeIndex = -1
  ) {
    const p = getActivePlaylist();

    if (!p || p.trackIds.length === 0) {
      return -1;
    }

    if (p.trackIds.length === 1) {
      return 0;
    }

    let idx;

    do {
      idx = Math.floor(
        Math.random() *
        p.trackIds.length
      );

    } while (idx === excludeIndex);

    return idx;
  }

  async function nextTrack() {
    const p = getActivePlaylist();

    if (!p || p.trackIds.length === 0) {
      return;
    }

    if (isShuffleActive) {
      await playIndex(
        getRandomTrackIndex(currentIndex)
      );

      return;
    }

    const next = currentIndex < 0
      ? 0
      : (currentIndex + 1) %
        p.trackIds.length;

    await playIndex(next);
  }

  async function prevTrack() {
    const p = getActivePlaylist();

    if (!p || p.trackIds.length === 0) {
      return;
    }

    if (isShuffleActive) {
      await playIndex(
        getRandomTrackIndex(currentIndex)
      );

      return;
    }

    const prev = currentIndex <= 0

      ? 0

      : currentIndex - 1;

    await playIndex(prev);
  }

  function shuffleTrack() {
    if (!startupReady || storageBusy) return;

    isShuffleActive =
      !isShuffleActive;

    btnShuffle.classList.toggle(
      "active",
      isShuffleActive
    );

    btnShuffle.setAttribute(
      "aria-pressed",
      String(isShuffleActive)
    );

    btnShuffle.textContent =
      isShuffleActive

        ? "🔀 ON"

        : "🔀 OFF";
  }

  // ===========================================================
  // NEW FEATURE: LANGUAGE DETECTION
  //
  // Priority:
  // 1. Japanese: Hiragana or Katakana
  // 2. Russian: Cyrillic
  // 3. Chinese: Han characters
  // 4. Latin: all letters use Latin script
  // 5. Other
  //
  // No external API or dependency.
  // ===========================================================

  function detectTrackLanguage(title) {
    const text = String(
      title ?? ""
    ).normalize("NFC");

    // Japanese.

    if (
      /[\p{Script=Hiragana}\p{Script=Katakana}]/u
        .test(text)
    ) {
      return "japanese";
    }

    // Russian / Cyrillic.

    if (/\p{Script=Cyrillic}/u.test(text)) {
      return "russian";
    }

    // Chinese / Han characters.

    if (/\p{Script=Han}/u.test(text)) {
      return "chinese";
    }

    // Latin: English, French, Spanish, Malagasy, etc.
    // Punctuation, numbers and symbols are ignored.

    const letters =
      text.match(/\p{L}/gu) || [];

    if (
      letters.length > 0 &&

      letters.every(letter =>
        /\p{Script=Latin}/u.test(letter)
      )
    ) {
      return "latin";
    }

    // Korean, Arabic, Greek, numeric titles, etc.

    return "other";
  }

  // ===========================================================
  // NEW FEATURE: FISHER-YATES SHUFFLE
  //
  // Randomise tracks within each language bucket.
  // ===========================================================

  function shuffleLanguageBucket(array) {
    const shuffled = [...array];

    for (
      let i = shuffled.length - 1;
      i > 0;
      i--
    ) {
      const j = Math.floor(
        Math.random() * (i + 1)
      );

      [shuffled[i], shuffled[j]] =
        [shuffled[j], shuffled[i]];
    }

    return shuffled;
  }

  // ===========================================================
  // NEW FEATURE: PROPORTIONAL LANGUAGE MIXING
  //
  // Objectives:
  // 1. Preserve every track occurrence.
  // 2. Minimise consecutive same-language tracks.
  // 3. Respect original language proportions.
  // 4. Randomise the sequence.
  //
  // Complexity: O(n) for five fixed language categories.
  // ===========================================================

  function mixLanguageBuckets(groups) {
    const buckets = Object.values(groups).map(
      group => shuffleLanguageBucket(group)
    );

    const counts = buckets.map(
      bucket => bucket.length
    );

    const remaining = [...counts];

    const total = counts.reduce(
      (sum, count) => sum + count,
      0
    );

    const result = [];

    let previousLanguage = -1;

    // Calculate the minimum number of unavoidable
    // same-language transitions in the remaining sequence.

    function minimumRepeats(left, lastLanguage) {
      return Math.max(
        0,

        ...remaining.map((count, index) =>
          2 * count -
          left -
          (index === lastLanguage ? 0 : 1)
        )
      );
    }

    for (
      let step = 0;
      step < total;
      step++
    ) {
      let bestLanguage = -1;
      let bestCost = Infinity;
      let bestScore = -Infinity;

      for (
        let language = 0;
        language < buckets.length;
        language++
      ) {
        if (remaining[language] === 0) {
          continue;
        }

        // Simulate selecting this language.

        remaining[language]--;

        const cost =
          Number(language === previousLanguage) +

          minimumRepeats(
            total - step - 1,
            language
          );

        remaining[language]++;

        const used =
          counts[language] -
          remaining[language];

        // Expected language count at this position,
        // according to its original playlist proportion.

        const expected =
          (step + 1) *
          counts[language] /
          total;

        const deficit =
          expected - used;

        // Random variation between eligible categories.

        const score =
          deficit +
          Math.random() * 0.5;

        // First optimise consecutive-language transitions.
        // Then optimise proportional distribution.

        if (
          cost < bestCost ||

          (
            cost === bestCost &&
            score > bestScore
          )
        ) {
          bestLanguage = language;
          bestCost = cost;
          bestScore = score;
        }
      }

      if (bestLanguage === -1) {
        throw new Error(
          "Unable to generate language mix."
        );
      }

      remaining[bestLanguage]--;

      result.push(
        buckets[bestLanguage][
          remaining[bestLanguage]
        ]
      );

      previousLanguage = bestLanguage;
    }

    return result;
  }

  // ===========================================================
  // NEW FEATURE: VALIDATE SHUFFLED TRACK ORDER
  //
  // Compare occurrence counts rather than just array length.
  // This also preserves repeated track IDs, if any exist.
  // ===========================================================

  function validateShuffledOrder(
    originalOrder,
    newOrder
  ) {
    if (
      originalOrder.length !==
      newOrder.length
    ) {
      return false;
    }

    const occurrences = new Map();

    for (const id of originalOrder) {
      occurrences.set(
        id,
        (occurrences.get(id) || 0) + 1
      );
    }

    for (const id of newOrder) {
      const count = occurrences.get(id) || 0;

      if (count === 0) return false;

      if (count === 1) {
        occurrences.delete(id);

      } else {
        occurrences.set(id, count - 1);
      }
    }

    return occurrences.size === 0;
  }

  // ===========================================================
  // NEW FEATURE: SHUFFLE ACTIVE PLAYLIST BY LANGUAGE
  //
  // Only playlist.trackIds is reordered.
  // No Blob writes.
  // No additional persistent audio storage.
  // No database migration.
  // ===========================================================

  async function shufflePlaylistByLanguage() {
    if (
      !startupReady ||
      storageBusy ||
      isReorderingTrack
    ) {
      return;
    }

    const p = getActivePlaylist();

    if (!p || p.trackIds.length < 2) {
      return;
    }

    const originalOrder = [...p.trackIds];

    const scrollTop =
      trackListEl.scrollTop ||
      window.scrollY;

    const groups = {
      chinese: [],
      russian: [],
      japanese: [],
      latin: [],
      other: []
    };

    let committed = false;

    openStorageProgress("Mix languages");

    try {
      const total = originalOrder.length;

      // -------------------------------------------------------
      // STEP 1: Detect language of every track.
      // -------------------------------------------------------

      for (let i = 0; i < total; i++) {
        const trackId = originalOrder[i];

        const track = await idbGet(
          STORES.tracks,
          trackId
        );

        if (!track) {
          throw new Error(
            `Track ${trackId} could not be found.`
          );
        }

        const language =
          detectTrackLanguage(track.title);

        groups[language].push(trackId);

        updateStorageProgress(
          `Analysing track ${i + 1}/${total}\n` +
          `${track.title || "Untitled"} — ${language}`,

          (i + 1) / total * 80,

          100
        );

        if ((i + 1) % 20 === 0) {
          await yieldToUI();
        }
      }

      // -------------------------------------------------------
      // STEP 2: Calculate language distribution.
      // -------------------------------------------------------

      const counts = Object.fromEntries(
        Object.entries(groups).map(
          ([language, tracks]) => [
            language,
            tracks.length
          ]
        )
      );

      console.info(
        "[Shenyin] Language distribution:",
        counts
      );

      const distribution = [
        ["Chinese", counts.chinese],
        ["Russian", counts.russian],
        ["Japanese", counts.japanese],
        ["Latin", counts.latin],
        ["Other", counts.other]
      ];

      if (storageDialog) {
        storageDialog.details.textContent =
          distribution
            .map(([language, count]) => {
              return (
                `${language}: ${count} ` +
                `(${(count / total * 100).toFixed(1)}%)`
              );
            })
            .join("\n");
      }

      updateStorageProgress(
        "Calculating proportional language mix…",
        85,
        100
      );

      await yieldToUI();

      // -------------------------------------------------------
      // STEP 3: Generate new track order.
      // -------------------------------------------------------

      const newOrder =
        mixLanguageBuckets(groups);

      if (
        !validateShuffledOrder(
          originalOrder,
          newOrder
        )
      ) {
        throw new Error(
          "Shuffle validation failed. Original order preserved."
        );
      }

      // Calculate the resulting same-language transitions.

      const languageByTrackId = new Map();

      for (
        const [language, ids]
        of Object.entries(groups)
      ) {
        for (const id of ids) {
          languageByTrackId.set(
            id,
            language
          );
        }
      }

      let actualRepeats = 0;

      for (
        let i = 1;
        i < newOrder.length;
        i++
      ) {
        if (
          languageByTrackId.get(newOrder[i]) ===

          languageByTrackId.get(newOrder[i - 1])
        ) {
          actualRepeats++;
        }
      }

      const minimumPossibleRepeats =
        Math.max(
          0,

          2 * Math.max(
            ...Object.values(counts)
          ) - total - 1
        );

      if (
        actualRepeats !==
        minimumPossibleRepeats
      ) {
        throw new Error(
          "Language distribution validation failed."
        );
      }

      updateStorageProgress(
        "Saving shuffled playlist…",
        90,
        100
      );

      // -------------------------------------------------------
      // STEP 4: Save only the playlist's trackIds array.
      //
      // Preserve timestamps and playlist metadata.
      // -------------------------------------------------------

      let updatedPlaylist;

      await atomicStorageWrite(
        [STORES.playlists],

        (transaction, abort) => {
          const store =
            transaction.objectStore(
              STORES.playlists
            );

          const request = store.get(p.id);

          request.onsuccess = () => {
            try {
              const latest = request.result;

              if (!latest) {
                throw new Error(
                  "Playlist no longer exists."
                );
              }

              const unchanged =
                Array.isArray(latest.trackIds) &&

                latest.trackIds.length ===
                  originalOrder.length &&

                latest.trackIds.every(
                  (id, index) =>
                    id === originalOrder[index]
                );

              if (!unchanged) {
                throw new Error(
                  "Playlist changed during shuffle. Retry."
                );
              }

              updatedPlaylist = {
                ...latest,
                trackIds: newOrder
              };

              store.put(updatedPlaylist);

            } catch (error) {
              abort(error);
            }
          };
        }
      );

      committed = true;

      // -------------------------------------------------------
      // STEP 5: Preserve currently selected / playing track.
      // -------------------------------------------------------

      const currentTrackId =
        currentIndex >= 0
          ? originalOrder[currentIndex]
          : null;

      const playlistIndex =
        playlists.findIndex(
          playlist => playlist.id === p.id
        );

      if (playlistIndex !== -1) {
        playlists[playlistIndex] =
          updatedPlaylist;
      }

      currentIndex = currentTrackId
        ? newOrder.indexOf(currentTrackId)
        : -1;

      // Save the current track with its new playlist position.

      saveLastPlaybackState();

      // -------------------------------------------------------
      // STEP 6: Refresh track display.
      //
      // Do not stop or restart playback.
      // Do not modify the existing Rnd mode.
      // -------------------------------------------------------

      updateStorageProgress(
        "Refreshing playlist…",
        95,
        100
      );

      await renderTracks();

      closeStorageProgress();

      requestAnimationFrame(() => {
        if (
          trackListEl.scrollHeight >
          trackListEl.clientHeight
        ) {
          trackListEl.scrollTop = scrollTop;

        } else {
          window.scrollTo(0, scrollTop);
        }

        saveLastPlaybackState();
      });

      console.info(
        "[Shenyin] Language shuffle complete:",
        {
          total,
          counts,
          actualRepeats,
          minimumPossibleRepeats
        }
      );

    } catch (error) {
      console.error(
        "[Shenyin] Language shuffle failed:",
        error
      );

      finishStorageProgress({
        title: "Shuffle failed",

        message: committed

          ? "Order saved, but interface refresh failed. Reload the app."

          : "Playlist order has not been changed.",

        details:
          storageErrorMessage(error),

        failed: true
      });
    }
  }

  // ===========================================================
  // NEW FEATURE: CREATE LANGUAGE SHUFFLE BUTTON
  //
  // No modification to index.html or styles.js.
  // Insert the button next to Add media.
  // ===========================================================

  const btnShuffleByLanguage =
    document.createElement("button");

  btnShuffleByLanguage.id =
    "btnShuffleByLanguage";

  btnShuffleByLanguage.className =
    "btn btn--ghost";

  btnShuffleByLanguage.textContent =
    "🌐 Mix languages";

  btnShuffleByLanguage.title =
    "Shuffle playlist proportionally by language";

  btnShuffleByLanguage.type = "button";

  btnShuffleByLanguage.disabled = true;

  btnShuffleByLanguage.addEventListener(
    "click",
    shufflePlaylistByLanguage
  );

  fileInput.insertAdjacentElement(
    "afterend",
    btnShuffleByLanguage
  );

  // ===========================================================
  // EVENT WIRING
  // ===========================================================

  btnNewPlaylist.addEventListener(
    "click",
    createPlaylist
  );

  // Add media to active playlist.
  // Supports multiple JSON/audio/video files.

  fileInput.addEventListener(
    "change",

    async () => {
      const files = Array.from(
        fileInput.files || []
      );

      fileInput.value = "";

      if (!files.length) return;

      await runStorageImports(
        files,
        "append"
      );
    }
  );

  // Import JSON as an entirely new playlist.

  importPlaylistInput.addEventListener(
    "change",

    async () => {
      const file =
        importPlaylistInput.files?.[0];

      importPlaylistInput.value = "";

      if (!file) return;

      await runStorageImports(
        [file],
        "new"
      );
    }
  );

  btnPlay.addEventListener(
    "click",
    togglePlayPause
  );

  btnNext.addEventListener(
    "click",
    () => {
      if (!startupReady || storageBusy) return;

      nextTrack();
    }
  );

  btnPrev.addEventListener(
    "click",
    () => {
      if (!startupReady || storageBusy) return;

      prevTrack();
    }
  );

  btnShuffle.addEventListener(
    "click",
    shuffleTrack
  );

  // Automatic next track.

  mediaEl.addEventListener(
    "ended",

    async () => {
      if (!startupReady) return;

      const p = getActivePlaylist();

      if (!p || p.trackIds.length === 0) {
        return;
      }

      if (isShuffleActive) {
        await playIndex(
          getRandomTrackIndex(currentIndex)
        );

        return;
      }

      await playIndex(
        (currentIndex + 1) %
        p.trackIds.length
      );
    }
  );

  // Save playback state before page closure.

  window.addEventListener(
    "beforeunload",

    () => {
      saveLastPlaybackState();

      if (currentObjectUrl) {
        URL.revokeObjectURL(
          currentObjectUrl
        );
      }
    }
  );

  // Karaoke synchronization every 1.5 seconds.

  setInterval(() => {
    if (!startupReady) return;

    if (
      !mediaEl.paused &&
      mediaEl.src
    ) {
      emitPlaybackState();
    }
  }, 1500);

  // ===========================================================
  // IFRAME REMOTE CONTROL
  // ===========================================================

  window.addEventListener(
    "message",

    async event => {
      if (!startupReady || storageBusy) return;

      // Accept commands only from the existing karaoke iframe.

      if (
        event.origin !== KARAOKE_ORIGIN ||
        event.source !== getKaraokeFrameWindow()
      ) {
        return;
      }

      const msg = event.data || {};

      const action =
        msg.action ||
        msg.type;

      switch (action) {
        case "play":
          await togglePlayPause();
          break;

        case "next":
          await nextTrack();
          break;

        case "previous":
        case "prev":
          await prevTrack();
          break;

        case "random":
        case "shuffle":
          await playIndex(
            getRandomTrackIndex(currentIndex)
          );
          break;
      }
    }
  );

  // ===========================================================
  // RESTORE LAST PLAYBACK STATE
  // ===========================================================

  async function restoreLastPlaybackState() {
    try {
      const raw = localStorage.getItem(
        LAST_STATE_KEY
      );

      if (!raw) return false;

      const last = JSON.parse(raw);

      if (!last?.activePlaylistId) {
        clearLastPlaybackState();

        return false;
      }

      const p = playlists.find(
        pl => pl.id === last.activePlaylistId
      );

      if (!p) {
        clearLastPlaybackState();

        return false;
      }

      activePlaylistId = p.id;

      if (!last.trackId) {
        currentIndex = -1;

        return true;
      }

      const idx = p.trackIds.indexOf(
        last.trackId
      );

      if (idx === -1) {
        clearLastPlaybackState();

        currentIndex = -1;

        return true;
      }

      const t = await idbGet(
        STORES.tracks,
        last.trackId
      );

      if (!t) {
        clearLastPlaybackState();

        currentIndex = -1;

        return true;
      }

      currentIndex = idx;

      nowPlayingEl.textContent =
        `Ready: ${t.title ?? "Untitled"}`;

      return true;

    } catch {
      clearLastPlaybackState();

      currentIndex = -1;

      return false;
    }
  }

  // ===========================================================
  // APPLICATION BOOT
  //
  // 1. Lock application.
  // 2. Open existing IndexedDB database.
  // 3. Check and migrate legacy Base64 media.
  // 4. Load playlists.
  // 5. Restore playback state.
  // 6. Render interface.
  // 7. Register Media Session handlers.
  // 8. Unlock application.
  // ===========================================================

  (async function init() {
    openStorageProgress(
      "Starting Shenyin"
    );

    try {
      updateStorageProgress(
        "Opening media database…"
      );

      await yieldToUI();

      db = await openDB();

      // Mandatory migration BEFORE application access.

      await migrateLegacyAudioStorage();

      updateStorageProgress(
        "Loading playlists…"
      );

      await loadPlaylists();

      const restored =
        await restoreLastPlaybackState();

      if (
        !restored &&
        playlists.length > 0
      ) {
        activePlaylistId =
          playlists[0].id;
      }

      renderPlaylists();

      updateStorageProgress(
        "Restoring player…"
      );

      await renderTracks();

      restoreTrackListScroll();

      await refreshStorageInfo();

      setupMediaSessionHandlers();

      startupReady = true;

      updateStorageProgress(
        "Shenyin is ready.",
        1,
        1
      );

      closeStorageProgress();

    } catch (error) {
      startupReady = false;
      storageBusy = true;

      console.error(
        "[Shenyin] Startup migration failed:",
        error
      );

      finishStorageProgress({
        title: "Startup failed",

        message:
          "The application is locked to protect your media.",

        details:
          storageErrorMessage(error) +

          "\n\nThe failed track has not been overwritten. " +

          "Previously committed migrations remain saved. " +

          "You can retry startup without resetting the database.",

        failed: true,

        startupFailure: true
      });
    }
  })();

})();
