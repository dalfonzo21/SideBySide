import { useEffect, useRef, useState, useCallback } from "react";

export interface LiveCountdownEvent {
  index: number;
  burst: boolean;
}

interface UseLiveRoomOptions<TSession> {
  apiUrl: string;
  sessionId: string;
  side: "left" | "right";
  localStream: MediaStream | null;
  onSessionUpdated: (session: TSession) => void;
  onLiveCountdown: (event: LiveCountdownEvent) => void;
}

function buildRtcConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];

  const turnUrl = import.meta.env.TURN_URL?.trim();
  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      username: import.meta.env.TURN_USERNAME?.trim() || undefined,
      credential: import.meta.env.TURN_CREDENTIAL?.trim() || undefined,
    });
  }

  return { iceServers };
}

function toWsUrl(apiUrl: string): string {
  if (apiUrl.startsWith("https://")) return "wss://" + apiUrl.slice("https://".length);
  if (apiUrl.startsWith("http://")) return "ws://" + apiUrl.slice("http://".length);
  return apiUrl;
}

export function useLiveRoom<TSession>({
  apiUrl,
  sessionId,
  side,
  localStream,
  onSessionUpdated,
  onLiveCountdown,
}: UseLiveRoomOptions<TSession>) {
  const [wsConnected, setWsConnected] = useState(false);
  const [peersCount, setPeersCount] = useState(0);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [iceFailed, setIceFailed] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoTransceiverRef = useRef<RTCRtpTransceiver | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localStreamRef = useRef<MediaStream | null>(localStream);
  const onSessionUpdatedRef = useRef(onSessionUpdated);
  const onLiveCountdownRef = useRef(onLiveCountdown);

  localStreamRef.current = localStream;
  onSessionUpdatedRef.current = onSessionUpdated;
  onLiveCountdownRef.current = onLiveCountdown;

  const closePeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    videoTransceiverRef.current = null;
    pendingIceRef.current = [];
    setRemoteStream(null);
    setIceFailed(false);
  }, []);

  const syncLocalVideoTrack = useCallback((pc: RTCPeerConnection) => {
    const videoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
    const transceiver = videoTransceiverRef.current;
    if (transceiver) {
      transceiver.sender.replaceTrack(videoTrack).catch(console.error);
      return;
    }
    const existingSender = pc.getSenders().find((s) => s.track?.kind === "video" || !s.track);
    if (existingSender) {
      existingSender.replaceTrack(videoTrack).catch(console.error);
    }
  }, []);

  const ensurePeerConnection = useCallback(
    (createTransceiver: boolean) => {
      if (pcRef.current) return pcRef.current;

      const pc = new RTCPeerConnection(buildRtcConfig());
      setIceFailed(false);

      if (createTransceiver) {
        const transceiver = pc.addTransceiver("video", { direction: "sendrecv" });
        videoTransceiverRef.current = transceiver;
        const videoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
        if (videoTrack) {
          transceiver.sender.replaceTrack(videoTrack).catch(console.error);
        }
      }

      pc.ontrack = (event) => {
        const stream = event.streams[0] || new MediaStream([event.track]);
        setRemoteStream(stream);
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: "webrtc_ice",
              candidate: event.candidate,
            })
          );
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === "failed") {
          setIceFailed(true);
        } else if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
          setIceFailed(false);
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          setRemoteStream(null);
        }
      };

      pcRef.current = pc;
      return pc;
    },
    []
  );

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error("Error agregando ICE candidate:", err);
      }
    }
  }, []);

  const startOffer = useCallback(async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    closePeerConnection();
    const pc = ensurePeerConnection(true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsRef.current.send(JSON.stringify({ type: "webrtc_offer", sdp: offer }));
  }, [closePeerConnection, ensurePeerConnection]);

  // Reemplaza la pista de video sin renegociar SDP (evita error de mid en m-sections)
  useEffect(() => {
    const pc = pcRef.current;
    if (!pc) return;
    syncLocalVideoTrack(pc);
  }, [localStream, syncLocalVideoTrack]);

  useEffect(() => {
    if (!sessionId) {
      setWsConnected(false);
      setPeersCount(0);
      closePeerConnection();
      return;
    }

    const wsUrl = `${toWsUrl(apiUrl)}/ws/sessions/${sessionId}?side=${side}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
    };

    ws.onclose = () => {
      setWsConnected(false);
      setPeersCount(0);
      closePeerConnection();
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        switch (msg.type) {
          case "room_state": {
            const count = typeof msg.peers === "number" ? msg.peers : 0;
            setPeersCount(count);
            if (count < 2) {
              closePeerConnection();
            } else if (side === "left" && !pcRef.current) {
              startOffer().catch(console.error);
            }
            break;
          }
          case "session_updated": {
            if (msg.session) {
              onSessionUpdatedRef.current(msg.session as TSession);
            }
            break;
          }
          case "live_countdown": {
            onLiveCountdownRef.current({
              index: typeof msg.index === "number" ? msg.index : 0,
              burst: Boolean(msg.burst),
            });
            break;
          }
          case "webrtc_offer": {
            closePeerConnection();
            const pc = ensurePeerConnection(false);
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            const transceiver = pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");
            if (transceiver) {
              transceiver.direction = "sendrecv";
              videoTransceiverRef.current = transceiver;
              syncLocalVideoTrack(pc);
            }
            await flushPendingIce(pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            ws.send(JSON.stringify({ type: "webrtc_answer", sdp: answer }));
            break;
          }
          case "webrtc_answer": {
            const pc = pcRef.current;
            if (pc && msg.sdp && pc.signalingState === "have-local-offer") {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
              await flushPendingIce(pc);
            }
            break;
          }
          case "webrtc_ice": {
            const pc = pcRef.current;
            if (msg.candidate) {
              if (pc && pc.remoteDescription) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
                } catch {
                  // Ignora candidatos ICE obsoletos (Unknown ufrag) tras reiniciar la conexión
                }
              } else {
                pendingIceRef.current.push(msg.candidate);
              }
            }
            break;
          }
        }
      } catch (err) {
        console.error("Error procesando mensaje WS:", err);
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
      closePeerConnection();
    };
  }, [
    apiUrl,
    sessionId,
    side,
    closePeerConnection,
    ensurePeerConnection,
    flushPendingIce,
    startOffer,
    syncLocalVideoTrack,
  ]);

  const triggerLiveCountdown = useCallback((index: number, burst: boolean) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return false;
    wsRef.current.send(
      JSON.stringify({
        type: "live_countdown",
        index,
        burst,
      })
    );
    return true;
  }, []);

  return {
    wsConnected,
    peersCount,
    remoteStream,
    iceFailed,
    triggerLiveCountdown,
  };
}
