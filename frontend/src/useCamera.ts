import { useEffect, useRef, useState, useCallback } from "react";

export type FilterPreset =
    | "none"
    | "bw"
    | "noir"
    | "vintage"
    | "warm"
    | "cool"
    | "vivid"
    | "dreamy";

export function getFilterCSS(filter: FilterPreset): string {
    switch (filter) {
        case "bw":
            return "grayscale(100%) contrast(1.22) brightness(1.03)";
        case "noir":
            return "grayscale(100%) contrast(1.6) brightness(0.92)";
        case "vintage":
            return "sepia(45%) contrast(1.12) brightness(0.96) saturate(0.85)";
        case "warm":
            return "sepia(22%) saturate(1.25) brightness(1.04) contrast(1.05)";
        case "cool":
            return "hue-rotate(12deg) saturate(0.92) brightness(1.02) contrast(1.08)";
        case "vivid":
            return "contrast(1.2) saturate(1.38) brightness(1.04)";
        case "dreamy":
            return "brightness(1.08) contrast(0.92) saturate(1.15) sepia(10%)";
        case "none":
        default:
            return "none";
    }
}

export function useCamera() {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);

    const [error, setError] = useState<string | null>(null);
    const [isReady, setIsReady] = useState(false);
    const [stream, setStream] = useState<MediaStream | null>(null);

    const stopCamera = useCallback(() => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
        setStream(null);
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
        setIsReady(false);
    }, []);

    const startCamera = useCallback(async () => {
        setError(null);
        stopCamera();

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            setError("Tu navegador no soporta acceso a cámara o necesitas HTTPS / localhost.");
            return;
        }

        try {
            const mediaStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    width: { ideal: 640 },
                    height: { ideal: 480 },
                    facingMode: "user",
                },
                audio: false,
            });

            streamRef.current = mediaStream;
            setStream(mediaStream);
            const video = videoRef.current;

            if (!video) {
                setError("Elemento de video no disponible.");
                return;
            }

            video.srcObject = mediaStream;

            await new Promise<void>((resolve, reject) => {
                const onReady = () => {
                    cleanup();
                    resolve();
                };
                const onErr = () => {
                    cleanup();
                    reject(new Error("Error cargando stream de video"));
                };
                const cleanup = () => {
                    video.removeEventListener("loadedmetadata", onReady);
                    video.removeEventListener("canplay", onReady);
                    video.removeEventListener("error", onErr);
                };

                if (video.readyState >= 2) {
                    resolve();
                    return;
                }
                video.addEventListener("loadedmetadata", onReady);
                video.addEventListener("canplay", onReady);
                video.addEventListener("error", onErr);
            });

            await video.play();
            setIsReady(true);
        } catch (err) {
            setIsReady(false);
            if (err instanceof DOMException) {
                if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
                    setError("Permiso denegado. Revisa el ícono de cámara en la barra de direcciones.");
                } else if (err.name === "NotFoundError") {
                    setError("No se detectó ninguna cámara conectada.");
                } else {
                    setError(`Error de cámara (${err.name}): ${err.message}`);
                }
            } else {
                setError("No se pudo iniciar la cámara.");
            }
            console.error(err);
        }
    }, [stopCamera]);

    useEffect(() => {
        return () => {
            stopCamera();
        };
    }, [stopCamera]);

    const capturePhotoBlob = useCallback(
        (filter: FilterPreset, mirror = true): Promise<Blob | null> => {
            return new Promise((resolve) => {
                const video = videoRef.current;
                if (!video || !isReady || video.videoWidth === 0) {
                    resolve(null);
                    return;
                }

                const targetAspect = 4 / 3;
                const srcW = video.videoWidth;
                const srcH = video.videoHeight;
                const srcAspect = srcW / srcH;

                let cropW = srcW;
                let cropH = srcH;
                let cropX = 0;
                let cropY = 0;

                if (srcAspect > targetAspect) {
                    cropW = srcH * targetAspect;
                    cropX = (srcW - cropW) / 2;
                } else if (srcAspect < targetAspect) {
                    cropH = srcW / targetAspect;
                    cropY = (srcH - cropH) / 2;
                }

                const canvas = document.createElement("canvas");
                canvas.width = 640;
                canvas.height = 480;

                const ctx = canvas.getContext("2d");
                if (!ctx) {
                    resolve(null);
                    return;
                }

                ctx.save();
                if (mirror) {
                    ctx.translate(canvas.width, 0);
                    ctx.scale(-1, 1);
                }
                ctx.filter = getFilterCSS(filter);
                ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);
                ctx.restore();

                canvas.toBlob(
                    (blob) => {
                        if (!blob || blob.size === 0) {
                            resolve(null);
                            return;
                        }
                        resolve(blob);
                    },
                    "image/png",
                    0.95
                );
            });
        },
        [isReady]
    );

    return { videoRef, stream, error, isReady, startCamera, stopCamera, capturePhotoBlob };
}