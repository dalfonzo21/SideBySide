import { useEffect, useRef, useState, useCallback } from "react";
import { useCamera, getFilterCSS } from "./useCamera";

export type FilterPreset = "bw" | "vintage" | "vivid" | "none";

const API_URL = "http://localhost:8080";

interface PhotoSlot {
  side: "left" | "right";
  index: number;
  filename: string;
}

interface SessionData {
  id: string;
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

export function App() {
  const { videoRef, error: camError, isReady, startCamera, stopCamera, capturePhotoBlob } =
    useCamera();

  const [sessionId, setSessionId] = useState<string>("");
  const [inputId, setInputId] = useState<string>("");
  const [photos, setPhotos] = useState<PhotoSlot[]>([]);
  const [side, setSide] = useState<"left" | "right">("left");
  const [nextIndex, setNextIndex] = useState<number>(0);
  const [filter, setFilter] = useState<FilterPreset>("bw");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>(
    "Crea una tira o ingresa un ID existente para empezar."
  );
  const [busy, setBusy] = useState<boolean>(false);

  const stripCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const didInitRef = useRef<boolean>(false);

  const fetchSession = useCallback(async (id: string) => {
    const res = await fetch(`${API_URL}/api/sessions/${id}`, { cache: "no-store" });
    if (!res.ok) throw new Error("Sesión no encontrada");
    const data: SessionData = await res.json();
    setSessionId(data.id);
    setPhotos(Array.isArray(data.photos) ? data.photos : []);
    return data;
  }, []);

  const createSession = useCallback(async (): Promise<SessionData> => {
    const res = await fetch(`${API_URL}/api/sessions`, { method: "POST" });
    if (!res.ok) throw new Error("Error al crear sesión");
    const data: SessionData = await res.json();
    setSessionId(data.id);
    setInputId(data.id);
    setPhotos([]);
    setNextIndex(0);
    setStatusMsg(`Nueva tira creada: ${data.id}`);
    return data;
  }, []);

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    createSession().catch(() => {
      setStatusMsg("No se pudo conectar con el backend en http://localhost:8080");
    });
  }, [createSession]);

  const handleCreateSession = async () => {
    setBusy(true);
    try {
      await createSession();
    } catch {
      setStatusMsg("No se pudo conectar con el backend en http://localhost:8080");
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputId.trim()) return;
    setBusy(true);
    try {
      await fetchSession(inputId.trim());
      setStatusMsg(`Sesión cargada: ${inputId.trim()}`);
    } catch {
      setStatusMsg("No existe esa sesión.");
    } finally {
      setBusy(false);
    }
  };

  const renderStrip = useCallback(async () => {
    const canvas = stripCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const cellW = 220;
    const cellH = 165;
    const gap = 14;
    const padX = 24;
    const padTop = 36;
    const padBottom = 42;

    canvas.width = padX * 2 + cellW * 2 + gap;
    canvas.height = padTop + padBottom + cellH * 4 + gap * 3;

    ctx.fillStyle = "#f4efe8";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#18181b";
    ctx.font = "bold 14px monospace";
    ctx.fillText(`SIDEBYSIDE // ${sessionId || "PREVIEW"}`, padX, 22);

    // Toma la última foto subida para cada (side, index)
    const latestBySlot = new Map<string, PhotoSlot>();
    for (const p of photos) {
      latestBySlot.set(`${p.side}-${p.index}`, p);
    }

    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 2; col++) {
        const currentSide: "left" | "right" = col === 0 ? "left" : "right";
        const x = padX + col * (cellW + gap);
        const y = padTop + row * (cellH + gap);

        const match = latestBySlot.get(`${currentSide}-${row}`);

        if (match) {
          try {
            const img = await loadImageSafe(`${API_URL}${match.filename}`);
            ctx.drawImage(img, x, y, cellW, cellH);
          } catch (err) {
            console.error("Error dibujando slot:", match.filename, err);
            ctx.fillStyle = "#3f3f46";
            ctx.fillRect(x, y, cellW, cellH);
            ctx.fillStyle = "#fafafa";
            ctx.font = "11px monospace";
            ctx.fillText("Error al cargar", x + 12, y + cellH / 2);
          }
        } else {
          ctx.fillStyle = "#18181b";
          ctx.fillRect(x, y, cellW, cellH);
          ctx.strokeStyle = "#52525b";
          ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
        }
      }
    }

    ctx.fillStyle = "#52525b";
    ctx.font = "12px monospace";
    ctx.fillText("TWO PLACES · ONE STRIP", padX, canvas.height - 15);

  }, [photos, sessionId]);

  useEffect(() => {
    renderStrip();
  }, [renderStrip]);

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

  const handleTakeWithCountdown = async () => {
    if (!isReady) {
      setStatusMsg("Enciende la cámara primero.");
      return;
    }

    setBusy(true);
    try {
      let activeSessionId = sessionId;
      if (!activeSessionId) {
        const created = await createSession();
        activeSessionId = created.id;
      }

      await runCountdown(3);

      const blob = await capturePhotoBlob(filter, true);
      if (!blob) {
        setStatusMsg("No se pudo capturar la foto desde la cámara.");
        return;
      }

      const formData = new FormData();
      formData.append("side", side);
      formData.append("index", String(nextIndex));
      formData.append("photo", blob, `${side}_${nextIndex}.png`);

      const res = await fetch(`${API_URL}/api/sessions/${activeSessionId}/photos`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || "Error subiendo foto");
      }

      await fetchSession(activeSessionId);
      setStatusMsg(`Foto guardada (${side === "left" ? "Izquierda" : "Derecha"} #${nextIndex + 1})`);
      setNextIndex((prev) => (prev + 1) % 4);
    } catch (err) {
      console.error(err);
      setStatusMsg("Ocurrió un error al tomar o subir la foto.");
    } finally {
      setCountdown(null);
      setBusy(false);
    }
  };

  const handleDownload = () => {
    const canvas = stripCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = `sidebyside-${sessionId || "strip"}.png`;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  };

  return (
    <main style={{ maxWidth: 980, margin: "2rem auto", padding: "0 1rem", fontFamily: "sans-serif" }}>
      <h1>SideBySide</h1>
      <p>{statusMsg}</p>

      <section style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginBottom: "1.5rem" }}>
        <button onClick={handleCreateSession} disabled={busy}>
          + Nueva tira
        </button>

        <form onSubmit={handleLoadSession} style={{ display: "flex", gap: "0.5rem" }}>
          <input
            type="text"
            placeholder="ID de sesión"
            value={inputId}
            onChange={(e) => setInputId(e.target.value)}
            disabled={busy}
          />
          <button type="submit" disabled={busy}>
            Cargar
          </button>
        </form>

        {!isReady ? (
          <button onClick={startCamera} disabled={busy}>
            Encender cámara
          </button>
        ) : (
          <button onClick={stopCamera} disabled={busy}>
            Apagar cámara
          </button>
        )}
      </section>

      {camError && <p style={{ color: "crimson", fontWeight: 600 }}>{camError}</p>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "2rem", alignItems: "start" }}>
        <div>
          <div style={{ position: "relative", width: "100%", maxWidth: 460 }}>
            <video
              ref={videoRef}
              playsInline
              muted
              style={{
                width: "100%",
                borderRadius: 8,
                background: "#111",
                display: "block",
                transform: "scaleX(-1)",
                filter: getFilterCSS(filter),
              }}
            />

            {countdown !== null && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "grid",
                  placeItems: "center",
                  background: "rgba(0, 0, 0, 0.45)",
                  borderRadius: 8,
                  color: "#fff",
                  fontSize: "4rem",
                  fontWeight: 700,
                }}
              >
                {countdown}
              </div>
            )}
          </div>

          <div
            style={{
              display: "flex",
              gap: "0.75rem",
              marginTop: "1rem",
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <label>
              Filtro:{" "}
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as FilterPreset)}
                disabled={busy}
              >
                <option value="bw">Blanco y negro</option>
                <option value="vintage">Vintage / Sepia</option>
                <option value="vivid">Vívido</option>
                <option value="none">Sin filtro</option>
              </select>
            </label>

            <label>
              Mitad:{" "}
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as "left" | "right")}
                disabled={busy}
              >
                <option value="left">Izquierda (Persona A)</option>
                <option value="right">Derecha (Persona B)</option>
              </select>
            </label>

            <label>
              Foto #:{" "}
              <select
                value={nextIndex}
                onChange={(e) => setNextIndex(Number(e.target.value))}
                disabled={busy}
              >
                <option value={0}>1</option>
                <option value={1}>2</option>
                <option value={2}>3</option>
                <option value={3}>4</option>
              </select>
            </label>

            <button onClick={handleTakeWithCountdown} disabled={!isReady || busy}>
              {countdown !== null ? `Capturando (${countdown})...` : "📸 Tomar foto (3s)"}
            </button>
          </div>
        </div>

        <div style={{ textAlign: "center" }}>
          <canvas
            ref={stripCanvasRef}
            style={{ borderRadius: 4, boxShadow: "0 8px 24px rgba(0,0,0,0.15)", maxWidth: "100%" }}
          />
          <div style={{ marginTop: "0.75rem" }}>
            <button onClick={handleDownload} disabled={busy}>
              Descargar PNG
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

export default App;