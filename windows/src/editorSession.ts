import type { Project } from "./model";

export interface EditorSession {
  project: Project;
  projectPath: string | null;
  time: number;
  savedAt: number;
}
const key = "dogsc-editor-session-v1";
export function readSession(): EditorSession | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value?.project?.id && Array.isArray(value.project.segments) && value.project.canvas
      ? value : null;
  } catch { return null; }
}
export function writeSession(value: EditorSession) {
  localStorage.setItem(key, JSON.stringify(value));
}
export function clearSession() { localStorage.removeItem(key); }

async function mediaDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("dogsc-preview-media", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("media");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function storePreviewMedia(id: string, file: Blob) {
  const db = await mediaDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("media", "readwrite");
      transaction.objectStore("media").put(file, id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
export async function loadPreviewMedia(id: string): Promise<Blob | null> {
  const db = await mediaDatabase();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const request = db.transaction("media").objectStore("media").get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
