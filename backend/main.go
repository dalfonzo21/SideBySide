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
	"sync"
)

type PhotoSlot struct {
	Side     string `json:"side"`  // "left" o "right"
	Index    int    `json:"index"` // 0 a 3
	Filename string `json:"filename"`
}

type Session struct {
	ID     string      `json:"id"`
	Photos []PhotoSlot `json:"photos"`
}

type Store struct {
	mu       sync.RWMutex
	sessions map[string]*Session
}

func newID(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func enableCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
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

	store := &Store{
		sessions: make(map[string]*Session),
	}

	mux := http.NewServeMux()

	// Servir archivos subidos
	fs := http.FileServer(http.Dir("uploads"))
	mux.Handle("GET /uploads/", http.StripPrefix("/uploads/", fs))

	mux.HandleFunc("OPTIONS /api/", func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		w.WriteHeader(http.StatusNoContent)
	})

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "app": "SideBySide"})
	})

	mux.HandleFunc("POST /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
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
		store.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(session)
	})

	mux.HandleFunc("GET /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		id := r.PathValue("id")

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

	mux.HandleFunc("POST /api/sessions/{id}/photos", func(w http.ResponseWriter, r *http.Request) {
		enableCORS(w)
		id := r.PathValue("id")

		store.mu.RLock()
		session, ok := store.sessions[id]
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
		session.Photos = append(session.Photos, slot)
		store.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(slot)
	})

	log.Println("SideBySide backend corriendo en http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", withCORS(mux)))
}
