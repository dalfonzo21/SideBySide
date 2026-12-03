package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/gorilla/websocket"
)

type PhotoSlot struct {
	Side     string `json:"side"`  // "left" o "right"
	Index    int    `json:"index"` // 0 a 3
	Filename string `json:"filename"`
}

type Session struct {
	ID      string      `json:"id"`
	Title   string      `json:"title,omitempty"`
	Frame   string      `json:"frame,omitempty"`
	Sticker string      `json:"sticker,omitempty"`
	Photos  []PhotoSlot `json:"photos"`
}

type Store struct {
	mu       sync.RWMutex
	sessions map[string]*Session
	dir      string
}

func newStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return nil, err
	}
	s := &Store{
		sessions: make(map[string]*Session),
		dir:      dir,
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			continue
		}
		var sess Session
		if err := json.Unmarshal(raw, &sess); err == nil && sess.ID != "" {
			if sess.Photos == nil {
				sess.Photos = []PhotoSlot{}
			}
			s.sessions[sess.ID] = &sess
		}
	}
	return s, nil
}

func (s *Store) saveLocked(sess *Session) error {
	data, err := json.MarshalIndent(sess, "", "  ")
	if err != nil {
		return err
	}
	target := filepath.Join(s.dir, sess.ID+".json")
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

type WSClient struct {
	conn *websocket.Conn
	side string
	send chan []byte
}

type Hub struct {
	mu    sync.RWMutex
	rooms map[string]map[*WSClient]bool
}

func newHub() *Hub {
	return &Hub{
		rooms: make(map[string]map[*WSClient]bool),
	}
}

func (h *Hub) addClient(sessionID string, c *WSClient) {
	h.mu.Lock()
	if h.rooms[sessionID] == nil {
		h.rooms[sessionID] = make(map[*WSClient]bool)
	}
	h.rooms[sessionID][c] = true
	h.mu.Unlock()
	h.broadcastRoomState(sessionID)
}

func (h *Hub) removeClient(sessionID string, c *WSClient) {
	h.mu.Lock()
	if room, ok := h.rooms[sessionID]; ok {
		delete(room, c)
		if len(room) == 0 {
			delete(h.rooms, sessionID)
		}
	}
	h.mu.Unlock()
	close(c.send)
	h.broadcastRoomState(sessionID)
}

func (h *Hub) broadcast(sessionID string, payload []byte, exclude *WSClient) {
	h.mu.RLock()
	room := h.rooms[sessionID]
	clients := make([]*WSClient, 0, len(room))
	for c := range room {
		if c != exclude {
			clients = append(clients, c)
		}
	}
	h.mu.RUnlock()

	for _, c := range clients {
		select {
		case c.send <- payload:
		default:
		}
	}
}

func (h *Hub) broadcastRoomState(sessionID string) {
	h.mu.RLock()
	room := h.rooms[sessionID]
	sides := make([]string, 0, len(room))
	for c := range room {
		sides = append(sides, c.side)
	}
	h.mu.RUnlock()

	msg, err := json.Marshal(map[string]any{
		"type":  "room_state",
		"peers": len(sides),
		"sides": sides,
	})
	if err != nil {
		return
	}
	h.broadcast(sessionID, msg, nil)
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		allowed := os.Getenv("ALLOWED_ORIGIN")
		if allowed == "" || allowed == "*" {
			return true
		}
		return r.Header.Get("Origin") == allowed
	},
}

func newID(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func enableCORS(w http.ResponseWriter) {
	allowed := os.Getenv("ALLOWED_ORIGIN")
	if allowed == "" {
		allowed = "*"
	}
	w.Header().Set("Access-Control-Allow-Origin", allowed)
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	if err := os.MkdirAll("uploads", 0755); err != nil {
		log.Fatal(err)
	}

	store, err := newStore("data/sessions")
	if err != nil {
		log.Fatal(err)
	}
	hub := newHub()

	mux := http.NewServeMux()

	// Servir archivos subidos
	fs := http.FileServer(http.Dir("uploads"))
	mux.Handle("GET /uploads/", http.StripPrefix("/uploads/", fs))

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "app": "SideBySide"})
	})

	mux.HandleFunc("POST /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		id, err := newID(4)
		if err != nil {
			http.Error(w, "error generando id", http.StatusInternalServerError)
			return
		}

		session := &Session{
			ID:     id,
			Photos: []PhotoSlot{},
		}

		store.mu.Lock()
		store.sessions[id] = session
		if err := store.saveLocked(session); err != nil {
			log.Println("error guardando sesión:", err)
		}
		store.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(session)
	})

	mux.HandleFunc("GET /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		r.Body = http.MaxBytesReader(w, r.Body, 10<<20)

		store.mu.RLock()
		session, ok := store.sessions[id]
		store.mu.RUnlock()

		if !ok {
			http.Error(w, "sesión no encontrada", http.StatusNotFound)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(session)
	})

	mux.HandleFunc("PATCH /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var body struct {
			Title   *string `json:"title"`
			Frame   *string `json:"frame"`
			Sticker *string `json:"sticker"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "json inválido", http.StatusBadRequest)
			return
		}

		store.mu.Lock()
		session, ok := store.sessions[id]
		if !ok {
			store.mu.Unlock()
			http.Error(w, "sesión no encontrada", http.StatusNotFound)
			return
		}
		if body.Title != nil {
			session.Title = strings.TrimSpace(*body.Title)
		}
		if body.Frame != nil {
			session.Frame = strings.TrimSpace(*body.Frame)
		}
		if body.Sticker != nil {
			session.Sticker = strings.TrimSpace(*body.Sticker)
		}
		if err := store.saveLocked(session); err != nil {
			log.Println("error guardando sesión:", err)
		}
		store.mu.Unlock()

		if msg, err := json.Marshal(map[string]any{"type": "session_updated", "session": session}); err == nil {
			hub.broadcast(id, msg, nil)
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(session)
	})

	mux.HandleFunc("POST /api/sessions/{id}/photos", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		r.Body = http.MaxBytesReader(w, r.Body, 10<<20)

		store.mu.RLock()
		_, ok := store.sessions[id]
		store.mu.RUnlock()
		if !ok {
			http.Error(w, "sesión no encontrada", http.StatusNotFound)
			return
		}

		side := r.FormValue("side")
		if side != "left" && side != "right" {
			http.Error(w, "side debe ser 'left' o 'right'", http.StatusBadRequest)
			return
		}

		var index int
		if _, err := fmt.Sscanf(r.FormValue("index"), "%d", &index); err != nil || index < 0 || index > 3 {
			http.Error(w, "index debe estar entre 0 y 3", http.StatusBadRequest)
			return
		}

		file, _, err := r.FormFile("photo")
		if err != nil {
			http.Error(w, "archivo 'photo' requerido", http.StatusBadRequest)
			return
		}
		defer file.Close()

		filename := fmt.Sprintf("%s_%s_%d.png", id, side, index)
		dstPath := filepath.Join("uploads", filename)

		dst, err := os.Create(dstPath)
		if err != nil {
			http.Error(w, "error guardando imagen", http.StatusInternalServerError)
			return
		}
		defer dst.Close()

		if _, err := io.Copy(dst, file); err != nil {
			http.Error(w, "error escribiendo imagen", http.StatusInternalServerError)
			return
		}

		slot := PhotoSlot{
			Side:     side,
			Index:    index,
			Filename: "/uploads/" + filename,
		}

		store.mu.Lock()
		session := store.sessions[id]
		replaced := false
		for i, existing := range session.Photos {
			if existing.Side == side && existing.Index == index {
				session.Photos[i] = slot
				replaced = true
				break
			}
		}
		if !replaced {
			session.Photos = append(session.Photos, slot)
		}
		if err := store.saveLocked(session); err != nil {
			log.Println("error guardando sesión:", err)
		}
		store.mu.Unlock()

		if msg, err := json.Marshal(map[string]any{"type": "session_updated", "session": session}); err == nil {
			hub.broadcast(id, msg, nil)
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(slot)
	})

	mux.HandleFunc("GET /ws/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		side := r.URL.Query().Get("side")
		if side != "left" && side != "right" {
			side = "guest"
		}

		store.mu.RLock()
		_, ok := store.sessions[id]
		store.mu.RUnlock()
		if !ok {
			http.Error(w, "sesión no encontrada", http.StatusNotFound)
			return
		}

		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}

		client := &WSClient{
			conn: conn,
			side: side,
			send: make(chan []byte, 32),
		}
		hub.addClient(id, client)

		go func() {
			defer conn.Close()
			for msg := range client.send {
				if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			}
		}()

		defer func() {
			hub.removeClient(id, client)
			conn.Close()
		}()

		for {
			_, raw, err := conn.ReadMessage()
			if err != nil {
				break
			}
			// Reenviar mensajes de señalización WebRTC y sincronización en vivo
			var envelope map[string]any
			if err := json.Unmarshal(raw, &envelope); err != nil {
				continue
			}
			msgType, _ := envelope["type"].(string)
			switch msgType {
			case "webrtc_offer", "webrtc_answer", "webrtc_ice":
				hub.broadcast(id, raw, client)
			case "live_countdown", "live_burst":
				// Enviar a todos incluyendo el emisor para sincronizar ambos lados
				hub.broadcast(id, raw, nil)
			}
		}
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	log.Printf("SideBySide backend corriendo en http://localhost:%s\n", port)
	log.Fatal(http.ListenAndServe(":"+port, withCORS(mux)))
}
