import { useEffect, useState } from "react";
import api from "@/lib/api";

// The same number as VERSION in public/engine/messages.js and in the overlay page in server.py.
export const MESSAGES_VERSION = "2";

let engine = null;
/** The code that draws the bubbles. The vMix page loads the same file. */
function loadEngine() {
  if (!engine) {
    engine = new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = `/engine/messages.js?v=${MESSAGES_VERSION}`;
      tag.onload = () => resolve(window.ClaraMessages);
      tag.onerror = () => { engine = null; tag.remove(); reject(new Error("The message bubbles did not load")); };
      document.head.appendChild(tag);
    });
  }
  return engine;
}

export function useMessagesEngine() {
  const [ready, setReady] = useState(window.ClaraMessages || null);
  useEffect(() => {
    let alive = true;
    loadEngine().then((e) => { if (alive) setReady(e); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return ready;
}

/** Approved messages of a form as they come on screen, and the fields that may be shown: {items, fields}. */
export function useBubbles(formId, nameField, textField) {
  const [data, setData] = useState(null);
  useEffect(() => {
    setData(null);
    if (!formId) return undefined;
    let alive = true;
    const pull = () => api.get(`/forms/${formId}/bubbles`, { params: { name: nameField || "", text: textField || "" } })
      .then((r) => { if (alive) setData(r.data); }).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [formId, nameField, textField]);
  return data;
}

// To see the design before there is an approved message.
export const SAMPLES = [
  { id: "s1", at: 0, name: "Lena", text: "Groetjes aan iedereen in de studio!" },
  { id: "s2", at: 0, name: "Tom", text: "Wat een topmuziek vandaag, doe zo voort." },
  { id: "s3", at: 0, name: "Mira", text: "Wij luisteren met het hele gezin mee." },
  { id: "s4", at: 0, name: "Jef", text: "Mag het volume nog wat harder?" },
];
