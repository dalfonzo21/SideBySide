export interface StickerIconDef {
  id: string;
  label: string;
  path: string;
}

// Iconos vectoriales limpios (viewBox 0 0 24 24), sin emojis
export const STICKER_ICONS: StickerIconDef[] = [
  {
    id: "star",
    label: "Estrella",
    path: "M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z",
  },
  {
    id: "heart",
    label: "Corazón",
    path: "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
  },
  {
    id: "sparkle",
    label: "Destello",
    path: "M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z",
  },
  {
    id: "flower",
    label: "Flor",
    path: "M12 7a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM7 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm16 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm-8.5-3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z",
  },
  {
    id: "music",
    label: "Música",
    path: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z",
  },
  {
    id: "moon",
    label: "Luna",
    path: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z",
  },
  {
    id: "sun",
    label: "Sol",
    path: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0-5h1v3h-2V2h1zm0 17h1v3h-2v-3h1zM2 12v-1h3v2H2v-1zm17 0v-1h3v2h-3v-1zM4.9 4.9l.7-.7 2.1 2.1-1.4 1.4-2.1-2.1.7-.7zm11.4 11.4l.7-.7 2.1 2.1-1.4 1.4-2.1-2.1.7-.7zM19.1 4.9l.7.7-2.1 2.1-1.4-1.4 2.1-2.1.7.7zM7.7 16.3l.7.7-2.1 2.1-1.4-1.4 2.1-2.1.7.7z",
  },
  {
    id: "crown",
    label: "Corona",
    path: "M3 18h18v2H3v-2zm0-2l2-9 4.5 4L12 5l2.5 6L19 7l2 9H3z",
  },
  {
    id: "bolt",
    label: "Rayo",
    path: "M13 2L4 14h6l-1 8 9-12h-6l1-8z",
  },
  {
    id: "camera",
    label: "Cámara",
    path: "M9 3L7.17 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.17L15 3H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z",
  },
  {
    id: "bow",
    label: "Moño",
    path: "M12 10.5c1.5-2.5 5-4.5 7.5-3.5 1.5.6 2 2.5 1 4-1 1.4-4 1.8-6.5 1l4 6-2.5 1-3.5-5-3.5 5L6 18l4-6c-2.5.8-5.5.4-6.5-1-1-1.5-.5-3.4 1-4 2.5-1 6 1 7.5 3.5z",
  },
  {
    id: "check",
    label: "Sello",
    path: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.2L6.6 12l1.4-1.4 2.8 2.8 5.6-5.6 1.4 1.4-7 7z",
  },
];

export function getStickerIcon(id: string): StickerIconDef {
  return STICKER_ICONS.find((s) => s.id === id) || STICKER_ICONS[0];
}
