import { useEffect, useRef, useState, useCallback } from "react";
import { useCamera, getFilterCSS, type FilterPreset } from "./useCamera";
import { useLiveRoom, type LiveCountdownEvent } from "./useLiveRoom";
import { STICKER_ICONS, getStickerIcon } from "./stickers";

export type FramePreset = "classic" | "film" | "pastel" | "sky" | "kraft" | "check" | "grid";
export type BorderPreset = "clean" | "thin" | "double" | "dashed" | "bold";

const rawApiUrl = (import.meta.env.VITE_API_URL || "http://localhost:8080")
  .trim()
  .replace(/\/+$/, "");
const API_URL =
  typeof window !== "undefined" &&
  window.location.protocol === "https:" &&
  rawApiUrl.startsWith("http://")
    ? "https://" + rawApiUrl.slice("http://".length)
    : rawApiUrl;

interface PhotoSlot {
  side: "left" | "right";
  index: number;
  filename: string;
}

interface PlacedSticker {
  id: string;
  iconId: string;
  x: number; // porcentaje 0..100
  y: number; // porcentaje 0..100
}

interface SessionData {
  id: string;
  title?: string;
  frame?: string;
  photos: PhotoSlot[];
}

async function loadImageSafe(url: string): Promise<HTMLImageElement> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} al pedir ${url}`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    img.src = objectUrl;
  });
}

function getInitialSessionFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get("s")?.trim() || "";
}

function syncUrlSession(id: string) {
  const url = new URL(window.location.href);
  if (id) {
    url.searchParams.set("s", id);
  } else {
    url.searchParams.delete("s");
  }
  window.history.replaceState({}, "", url.toString());
}

function getFormattedDate(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}·${mm}·${yyyy}`;
}

export function App() {
  const { videoRef, stream, error: camError, isReady, startCamera, stopCamera, capturePhotoBlob } =
    useCamera();

  const [sessionId, setSessionId] = useState<string>("");
  const [stripTitle, setStripTitle] = useState<string>("");
  const [frame, setFrame] = useState<FramePreset>("classic");
  const [borderStyle, setBorderStyle] = useState<BorderPreset>("clean");
  const [placedStickers, setPlacedStickers] = useState<PlacedSticker[]>([]);
  const [trayDrag, setTrayDrag] = useState<{
    iconId: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const [photos, setPhotos] = useState<PhotoSlot[]>([]);
  const [side, setSide] = useState<"left" | "right">("left");
  const [nextIndex, setNextIndex] = useState<number | null>(0);
  const [photoVersion, setPhotoVersion] = useState<number>(0);
  const [filter, setFilter] = useState<FilterPreset>("none");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>("Preparando cabina...");
  const [copied, setCopied] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stripBoxRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const didInitRef = useRef<boolean>(false);

  const applySessionData = useCallback((data: SessionData) => {
    setSessionId(data.id);
    setStripTitle(data.title || "");
    if (data.frame) setFrame(data.frame as FramePreset);
    setPhotos(Array.isArray(data.photos) ? data.photos : []);
    setPhotoVersion((v) => v + 1);
    syncUrlSession(data.id);
  }, []);

  const fetchSession = useCallback(
    async (id: string) => {
      const res = await fetch(`${API_URL}/api/sessions/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Sesión no encontrada");
      const data: SessionData = await res.json();
      applySessionData(data);
      return data;
    },
    [applySessionData]
  );

  const createSession = useCallback(async (): Promise<SessionData> => {
    const res = await fetch(`${API_URL}/api/sessions`, { method: "POST" });
    if (!res.ok) throw new Error("Error al crear sesión");
    const data: SessionData = await res.json();
    applySessionData(data);
    setSide("left");
    setNextIndex(0);
    setPlacedStickers([]);
    setStatusMsg("Enciende tu cámara para empezar.");
    return data;
  }, [applySessionData]);

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;

    const urlSession = getInitialSessionFromUrl();
    if (urlSession) {
      fetchSession(urlSession)
        .then((data) => {
          const hasLeft = data.photos?.some((p) => p.side === "left");
          const hasRight = data.photos?.some((p) => p.side === "right");
          if (hasLeft && !hasRight) {
            setSide("right");
          }
          setStatusMsg("Te uniste a una cabina compartida.");
        })
        .catch(() => {
          createSession().catch(() => {
            setStatusMsg("No se pudo conectar con el servidor.");
          });
        });
    } else {
      createSession().catch(() => {
        setStatusMsg("No se pudo conectar con el servidor.");
      });
    }
  }, [createSession, fetchSession]);

  // Re-vincula la cámara local al cambiar de lado o avanzar de recuadro
  useEffect(() => {
    const video = videoRef.current;
    if (video && stream && isReady) {
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      video.play().catch(() => {});
    }
  }, [videoRef, stream, isReady, side, nextIndex]);

  const runCountdown = (seconds = 3): Promise<void> => {
    return new Promise((resolve) => {
      let current = seconds;
      setCountdown(current);

      const interval = window.setInterval(() => {
        current -= 1;
        if (current > 0) {
          setCountdown(current);
        } else {
          window.clearInterval(interval);
          setCountdown(null);
          resolve();
        }
      }, 1000);
    });
  };

  const captureAndUploadSlot = useCallback(
    async (targetSessionId: string, targetSide: "left" | "right", targetIndex: number) => {
      const blob = await capturePhotoBlob(filter, true);
      if (!blob) {
        throw new Error("No se pudo capturar la foto desde la cámara.");
      }

      const formData = new FormData();
      formData.append("side", targetSide);
      formData.append("index", String(targetIndex));
      formData.append("photo", blob, `${targetSide}_${targetIndex}.png`);

      const res = await fetch(`${API_URL}/api/sessions/${targetSessionId}/photos`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || "Error subiendo foto");
      }

      await fetchSession(targetSessionId);
    },
    [capturePhotoBlob, fetchSession, filter]
  );

  const takePhotoAtSlot = useCallback(
    async (targetIndex: number) => {
      if (!isReady) {
        setStatusMsg("Enciende tu cámara antes de tomar la foto.");
        return;
      }

      setBusy(true);
      try {
        let activeSessionId = sessionId;
        if (!activeSessionId) {
          const created = await createSession();
          activeSessionId = created.id;
        }

        setNextIndex(targetIndex);
        await runCountdown(3);
        await captureAndUploadSlot(activeSessionId, side, targetIndex);

        if (targetIndex >= 3) {
          setNextIndex(null);
          stopCamera();
          setStatusMsg("¡Listo! Completaste tus 4 fotos de la tira.");
        } else {
          setNextIndex(targetIndex + 1);
          setStatusMsg(`Foto #${targetIndex + 1} guardada.`);
        }
      } catch (err) {
        console.error(err);
        setStatusMsg("Ocurrió un error al tomar o guardar la foto.");
      } finally {
        setCountdown(null);
        setBusy(false);
      }
    },
    [captureAndUploadSlot, createSession, isReady, sessionId, side, stopCamera]
  );

  const handleLiveCountdownEvent = useCallback(
    (evt: LiveCountdownEvent) => {
      if (busy) return;
      takePhotoAtSlot(evt.index);
    },
    [busy, takePhotoAtSlot]
  );

  const { wsConnected, peersCount, remoteStream, iceFailed, triggerLiveCountdown } =
    useLiveRoom<SessionData>({
      apiUrl: API_URL,
      sessionId,
      side,
      localStream: stream,
      onSessionUpdated: applySessionData,
      onLiveCountdown: handleLiveCountdownEvent,
    });

  useEffect(() => {
    const video = remoteVideoRef.current;
    if (video) {
      video.srcObject = remoteStream;
      if (remoteStream) {
        video.play().catch(() => {});
      }
    }
  }, [remoteStream, side, nextIndex]);

  const handleCreateSession = async () => {
    setBusy(true);
    try {
      await createSession();
    } catch {
      setStatusMsg("No se pudo conectar con el servidor.");
    } finally {
      setBusy(false);
    }
  };

  const patchSessionMeta = async (patch: { title?: string; frame?: string }) => {
    if (!sessionId) return;
    try {
      await fetch(`${API_URL}/api/sessions/${sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    } catch {
      // Ignora error temporal de red
    }
  };

  const handleSaveTitle = (newTitle: string) => {
    setStripTitle(newTitle);
    patchSessionMeta({ title: newTitle });
  };

  const handleFrameChange = (newFrame: FramePreset) => {
    setFrame(newFrame);
    patchSessionMeta({ frame: newFrame });
  };

  const handleAddSticker = useCallback((iconId: string, x = 50, y = 50) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setPlacedStickers((prev) => [...prev, { id, iconId, x, y }]);
  }, []);

  // Arrastrar icono desde la bandeja hacia dentro de la cabina
  useEffect(() => {
    if (!trayDrag) return;

    const onMove = (e: PointerEvent) => {
      setTrayDrag((prev) => {
        if (!prev) return null;
        const dist = Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY);
        return {
          ...prev,
          x: e.clientX,
          y: e.clientY,
          moved: prev.moved || dist > 6,
        };
      });
    };

    const onUp = (e: PointerEvent) => {
      const box = stripBoxRef.current;
      if (trayDrag.moved && box) {
        const rect = box.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
        if (inside) {
          const px = Math.min(95, Math.max(5, ((e.clientX - rect.left) / rect.width) * 100));
          const py = Math.min(95, Math.max(5, ((e.clientY - rect.top) / rect.height) * 100));
          handleAddSticker(trayDrag.iconId, px, py);
        }
      } else if (!trayDrag.moved) {
        const offset = (placedStickers.length * 8) % 32;
        handleAddSticker(trayDrag.iconId, 24 + offset, 22 + offset);
      }
      setTrayDrag(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [trayDrag, handleAddSticker, placedStickers.length]);

  const handleStripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dragId = draggingIdRef.current;
    const box = stripBoxRef.current;
    if (!dragId || !box) return;

    const rect = box.getBoundingClientRect();
    const x = Math.min(96, Math.max(4, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.min(96, Math.max(4, ((e.clientY - rect.top) / rect.height) * 100));

    setPlacedStickers((prev) =>
      prev.map((st) => (st.id === dragId ? { ...st, x, y } : st))
    );
  };

  const handleStripPointerUp = () => {
    draggingIdRef.current = null;
  };

  const handleCopyLink = async () => {
    if (!sessionId) return;
    const url = new URL(window.location.href);
    url.searchParams.set("s", sessionId);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setStatusMsg(`Copia este enlace: ${url.toString()}`);
    }
  };

  const renderExportCanvas = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    const canvas = exportCanvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const cellW = 220;
    const cellH = 165;
    const colGap = 0;
    const rowGap = 12;
    const padX = 26;
    const padTop = 36;
    const padBottom = 46;

    canvas.width = padX * 2 + cellW * 2 + colGap;
    canvas.height = padTop + padBottom + cellH * 4 + rowGap * 3;

    const paletteMap: Record<
      FramePreset,
      { bg: string; header: string; footer: string; empty: string }
    > = {
      classic: { bg: "#f9f5ee", header: "#1c1917", footer: "#6b6359", empty: "#1c1917" },
      film: { bg: "#171614", header: "#f9f5ee", footer: "#b8b0a4", empty: "#2b2825" },
      pastel: { bg: "#f8e8e6", header: "#6b1f17", footer: "#8c2f23", empty: "#2b1c1a" },
      sky: { bg: "#e8eff5", header: "#1e3a5f", footer: "#3b5978", empty: "#1a2533" },
      kraft: { bg: "#d8c3a5", header: "#2f2419", footer: "#5a4632", empty: "#2f2419" },
      check: { bg: "#f7f2e8", header: "#1c1917", footer: "#575048", empty: "#1c1917" },
      grid: { bg: "#fbf9f5", header: "#1c1917", footer: "#6b6359", empty: "#1c1917" },
    };

    const pal = paletteMap[frame] || paletteMap.classic;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (frame === "check") {
      ctx.fillStyle = "rgba(140, 47, 35, 0.12)";
      const size = 16;
      for (let y = 0; y < canvas.height; y += size) {
        for (let x = 0; x < canvas.width; x += size) {
          if (((x / size) + (y / size)) % 2 === 0) {
            ctx.fillRect(x, y, size, size);
          }
        }
      }
      ctx.fillStyle = pal.bg;
      ctx.fillRect(padX - 6, padTop - 6, cellW * 2 + 12, cellH * 4 + rowGap * 3 + 12);
    } else if (frame === "grid") {
      ctx.strokeStyle = "rgba(28, 25, 23, 0.08)";
      ctx.lineWidth = 1;
      for (let x = 0; x < canvas.width; x += 18) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y < canvas.height; y += 18) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }
    } else if (frame === "film") {
      ctx.fillStyle = "#f9f5ee";
      for (let y = 14; y < canvas.height - 14; y += 22) {
        ctx.fillRect(7, y, 7, 11);
        ctx.fillRect(canvas.width - 14, y, 7, 11);
      }
    }

    // Borde configurable de la tira
    if (borderStyle !== "clean") {
      ctx.save();
      ctx.strokeStyle = pal.header;
      if (borderStyle === "thin") {
        ctx.lineWidth = 2;
        ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
      } else if (borderStyle === "bold") {
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
      } else if (borderStyle === "dashed") {
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);
      } else if (borderStyle === "double") {
        ctx.lineWidth = 2;
        ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
        ctx.lineWidth = 1;
        ctx.strokeRect(9, 9, canvas.width - 18, canvas.height - 18);
      }
      ctx.restore();
    }

    ctx.fillStyle = pal.header;
    ctx.font = "bold 12px monospace";
    ctx.fillText("CABINA SIDEBYSIDE", padX, 23);

    ctx.fillStyle = pal.footer;
    ctx.textAlign = "right";
    ctx.fillText(getFormattedDate(), canvas.width - padX, 23);
    ctx.textAlign = "left";

    const latestBySlot = new Map<string, PhotoSlot>();
    for (const p of photos) {
      latestBySlot.set(`${p.side}-${p.index}`, p);
    }

    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 2; col++) {
        const currentSide: "left" | "right" = col === 0 ? "left" : "right";
        const x = padX + col * (cellW + colGap);
        const y = padTop + row * (cellH + rowGap);
        const match = latestBySlot.get(`${currentSide}-${row}`);

        if (match) {
          try {
            const img = await loadImageSafe(`${API_URL}${match.filename}`);
            ctx.drawImage(img, x, y, cellW, cellH);
          } catch {
            ctx.fillStyle = "#3f3f46";
            ctx.fillRect(x, y, cellW, cellH);
          }
        } else {
          ctx.fillStyle = pal.empty;
          ctx.fillRect(x, y, cellW, cellH);
        }
      }
    }

    // Dibujar stickers vectoriales en su posición exacta dentro de la cabina
    if (placedStickers.length > 0) {
      ctx.save();
      ctx.fillStyle = frame === "film" ? "#f4d35e" : "#8c2f23";
      for (const st of placedStickers) {
        const def = getStickerIcon(st.iconId);
        const sx = (st.x / 100) * canvas.width;
        const sy = (st.y / 100) * canvas.height;
        const scale = 1.15;
        ctx.save();
        ctx.translate(sx - 12 * scale, sy - 12 * scale);
        ctx.scale(scale, scale);
        ctx.fill(new Path2D(def.path));
        ctx.restore();
      }
      ctx.restore();
    }

    ctx.fillStyle = pal.footer;
    ctx.font = "bold 12px monospace";
    const footer = (stripTitle.trim() || "DOS LUGARES · UNA TIRA").toUpperCase().slice(0, 34);
    ctx.fillText(footer, padX, canvas.height - 16);
    return canvas;
  }, [borderStyle, frame, photos, placedStickers, stripTitle]);

  const handleDownload = async () => {
    setBusy(true);
    try {
      const canvas = await renderExportCanvas();
      if (!canvas || canvas.width === 0 || canvas.height === 0) return;

      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.download = `cabina-sidebyside-${getFormattedDate()}.png`;
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, "image/png");
    } finally {
      setBusy(false);
    }
  };

  const latestBySlot = new Map<string, PhotoSlot>();
  for (const p of photos) {
    latestBySlot.set(`${p.side}-${p.index}`, p);
  }

  const leftCount = new Set(photos.filter((p) => p.side === "left").map((p) => p.index)).size;
  const rightCount = new Set(photos.filter((p) => p.side === "right").map((p) => p.index)).size;

  const handleStartCamera = async () => {
    if (nextIndex === null) {
      const firstEmpty = [0, 1, 2, 3].find((i) => !latestBySlot.has(`${side}-${i}`));
      setNextIndex(firstEmpty ?? 0);
    }
    await startCamera();
  };

  const activeSlot = nextIndex ?? 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1>SideBySide</h1>
          <span className="brand-sub">Cabina compartida</span>
          <span className={`pill ${peersCount >= 2 ? "live" : ""}`}>
            {peersCount >= 2
              ? "● En vivo (2 conectados)"
              : wsConnected
              ? "● Por turnos (solo tú)"
              : "○ Sin conexión"}
          </span>
        </div>

        <div className="session-bar">
          <button onClick={handleCreateSession} disabled={busy}>
            + Nueva tira
          </button>
          <button className="primary" onClick={handleCopyLink} disabled={!sessionId}>
            {copied ? "✓ Enlace copiado" : "Copiar enlace"}
          </button>
        </div>
      </header>

      <main className="main-grid">
        <aside className="controls-panel">
          <div className="panel-section">
            <span className="section-label">1. Cámara y lado</span>
            <p className="status-note">{statusMsg}</p>
            {camError && <p className="error-text">{camError}</p>}
            {iceFailed && (
              <p className="error-text">
                La red bloqueó el video en vivo (falta servidor TURN), pero aún pueden tomar fotos juntos.
              </p>
            )}

            <div className="two-col">
              {!isReady ? (
                <button className="primary" onClick={handleStartCamera} disabled={busy}>
                  Encender cámara
                </button>
              ) : (
                <button onClick={stopCamera} disabled={busy}>
                  Apagar cámara
                </button>
              )}

              <select
                aria-label="Tu lado"
                value={side}
                onChange={(e) => setSide(e.target.value as "left" | "right")}
                disabled={busy || peersCount >= 2}
                title={
                  peersCount >= 2
                    ? "Bloqueado mientras están en vivo para evitar interferencia"
                    : "Elige tu mitad"
                }
              >
                <option value="left">Izquierda</option>
                <option value="right">Derecha</option>
              </select>
            </div>
          </div>

          <div className="panel-section">
            <span className="section-label">2. Recuadro y captura</span>
            <div className="slot-pills" aria-label="Recuadro de foto">
              {[0, 1, 2, 3].map((idx) => {
                const taken = latestBySlot.has(`${side}-${idx}`);
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`slot-pill ${nextIndex === idx ? "active" : ""}`}
                    onClick={() => setNextIndex(idx)}
                    disabled={busy}
                  >
                    #{idx + 1} {taken ? "✓" : ""}
                  </button>
                );
              })}
            </div>

            <div className="action-stack">
              <button
                className="stamp-btn"
                onClick={() => takePhotoAtSlot(activeSlot)}
                disabled={!isReady || busy || nextIndex === null}
              >
                {countdown !== null
                  ? `Capturando (${countdown})...`
                  : nextIndex === null
                  ? "Tira completa (elige # para repetir)"
                  : `Tomar foto #${activeSlot + 1}`}
              </button>

              {peersCount >= 2 && (
                <button
                  className="live-btn"
                  onClick={() => triggerLiveCountdown(activeSlot, false)}
                  disabled={!isReady || busy || nextIndex === null}
                >
                  Tomar juntos en vivo (#{activeSlot + 1})
                </button>
              )}
            </div>
          </div>

          <div className="panel-section">
            <span className="section-label">3. Estilo y stickers</span>
            <div className="two-col">
              <label className="field">
                Marco
                <select
                  value={frame}
                  onChange={(e) => handleFrameChange(e.target.value as FramePreset)}
                >
                  <option value="classic">Crema clásico</option>
                  <option value="film">Rollo negro</option>
                  <option value="kraft">Papel kraft</option>
                  <option value="check">Cuadros retro</option>
                  <option value="grid">Cuadrícula</option>
                  <option value="pastel">Rosa postal</option>
                  <option value="sky">Azul cielo</option>
                </select>
              </label>

              <label className="field">
                Borde
                <select
                  value={borderStyle}
                  onChange={(e) => setBorderStyle(e.target.value as BorderPreset)}
                >
                  <option value="clean">Sin borde</option>
                  <option value="thin">Fino</option>
                  <option value="double">Doble línea</option>
                  <option value="dashed">Punteado</option>
                  <option value="bold">Grueso</option>
                </select>
              </label>
            </div>

            <div className="two-col">
              <label className="field">
                Filtro
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as FilterPreset)}
                  disabled={busy}
                >
                  <option value="none">Sin filtro</option>
                  <option value="bw">Blanco y negro</option>
                  <option value="noir">Noir (contraste)</option>
                  <option value="vintage">Vintage</option>
                  <option value="warm">Cálido</option>
                  <option value="cool">Frío</option>
                  <option value="vivid">Color vivo</option>
                  <option value="dreamy">Suave retro</option>
                </select>
              </label>

              <label className="field">
                Frase al pie
                <input
                  type="text"
                  placeholder="Nuestro recuerdo"
                  value={stripTitle}
                  onChange={(e) => handleSaveTitle(e.target.value)}
                  maxLength={34}
                />
              </label>
            </div>

            <div className="sticker-tray">
              {STICKER_ICONS.map((icon) => (
                <button
                  key={icon.id}
                  type="button"
                  className="sticker-pick"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setTrayDrag({
                      iconId: icon.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      x: e.clientX,
                      y: e.clientY,
                      moved: false,
                    });
                  }}
                  title={`Arrastra o haz clic: ${icon.label}`}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d={icon.path} />
                  </svg>
                </button>
              ))}
            </div>

            <div className="sticker-hint">
              <span>Arrastra iconos a la cabina; doble clic quita</span>
              {placedStickers.length > 0 && (
                <button
                  type="button"
                  className="mini-link"
                  onClick={() => setPlacedStickers([])}
                >
                  Limpiar
                </button>
              )}
            </div>

            <div className="progress-meta">
              <span>Izquierda: {leftCount}/4</span>
              <span>Derecha: {rightCount}/4</span>
            </div>

            <button className="primary" onClick={handleDownload} disabled={busy}>
              Descargar tira en PNG
            </button>
          </div>
        </aside>

        <section className="booth-stage">
          <div className="booth-canopy">
            <span className="canopy-dot" />
            <span>CABINA FOTOGRÁFICA · DOS LUGARES</span>
            <span className="canopy-dot" />
          </div>

          <div
            ref={stripBoxRef}
            className={`interactive-strip frame-${frame} border-${borderStyle}`}
            onPointerMove={handleStripPointerMove}
            onPointerUp={handleStripPointerUp}
            onPointerLeave={handleStripPointerUp}
          >
            <span className="washi-tape left" />
            <span className="washi-tape right" />

            {placedStickers.map((st) => {
              const def = getStickerIcon(st.iconId);
              return (
                <span
                  key={st.id}
                  className="draggable-sticker"
                  style={{
                    left: `${st.x}%`,
                    top: `${st.y}%`,
                    color: frame === "film" ? "#f4d35e" : "#8c2f23",
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingIdRef.current = st.id;
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setPlacedStickers((prev) => prev.filter((item) => item.id !== st.id));
                  }}
                  title="Arrastra dentro de la cabina · Doble clic para quitar"
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d={def.path} />
                  </svg>
                </span>
              );
            })}

            <div className="strip-header-bar">
              <span>CABINA SIDEBYSIDE</span>
              <span>{getFormattedDate()}</span>
            </div>

            <div className="strip-rows">
              {[0, 1, 2, 3].map((row) => {
                const isActiveRow = nextIndex !== null && row === nextIndex;
                return (
                  <div
                    key={row}
                    className={`strip-row ${isActiveRow ? "is-active-row" : ""}`}
                  >
                    {(["left", "right"] as const).map((cellSide) => {
                      const isMine = cellSide === side;
                      const match = latestBySlot.get(`${cellSide}-${row}`);
                      const isLocalSlot = isMine && isActiveRow;
                      const isRemoteLive = !isMine && isActiveRow && Boolean(remoteStream);

                      return (
                        <div
                          key={cellSide}
                          className="strip-cell"
                          onClick={() => {
                            if (isMine && !busy) setNextIndex(row);
                          }}
                          title={
                            isMine ? `Clic para posar o repetir foto #${row + 1}` : undefined
                          }
                        >
                          {isLocalSlot ? (
                            <>
                              {/* Siempre montado y visible en layout para que video.play() funcione en móvil/Safari */}
                              <video
                                ref={videoRef}
                                playsInline
                                muted
                                style={{
                                  position: "absolute",
                                  inset: 0,
                                  opacity: isReady ? 1 : 0,
                                  pointerEvents: "none",
                                  transform: "scaleX(-1)",
                                  filter: getFilterCSS(filter),
                                }}
                              />
                              {isReady ? (
                                <span className="cell-badge">Tú · #{row + 1}</span>
                              ) : match ? (
                                <img
                                  src={`${API_URL}${match.filename}?v=${photoVersion}`}
                                  alt={`Foto ${cellSide} #${row + 1}`}
                                />
                              ) : (
                                <span className="cell-empty-text">Enciende tu cámara</span>
                              )}
                            </>
                          ) : isRemoteLive ? (
                            <>
                              <video
                                ref={remoteVideoRef}
                                autoPlay
                                playsInline
                                muted
                                style={{
                                  transform: "scaleX(-1)",
                                  filter: getFilterCSS(filter),
                                }}
                              />
                              <span className="cell-badge">En vivo · #{row + 1}</span>
                            </>
                          ) : match ? (
                            <img
                              src={`${API_URL}${match.filename}?v=${photoVersion}`}
                              alt={`Foto ${cellSide} #${row + 1}`}
                            />
                          ) : (
                            <span className="cell-empty-text">
                              {isMine
                                ? `Foto #${row + 1}`
                                : isActiveRow && peersCount >= 2
                                ? "Conectando..."
                                : `Esperando #${row + 1}`}
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {isActiveRow && countdown !== null && (
                      <div className="countdown-overlay">{countdown}</div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="strip-footer-bar">
              <span>{(stripTitle.trim() || "DOS LUGARES · UNA TIRA").toUpperCase()}</span>
            </div>
          </div>
        </section>
      </main>

      <canvas ref={exportCanvasRef} style={{ display: "none" }} />

      {trayDrag?.moved && (
        <div
          className="drag-ghost"
          style={{ left: trayDrag.x, top: trayDrag.y }}
          aria-hidden="true"
        >
          <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor">
            <path d={getStickerIcon(trayDrag.iconId).path} />
          </svg>
        </div>
      )}
    </div>
  );
}

export default App;
