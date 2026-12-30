import { useState } from "react";
import { Btn } from "./parts";
import mark from "./mark.png";
import "./style.css";

/** Somebody who is signed in to Clara Frames also signs in to the window of the program on this computer. */
export default function Agree({ name, port, code, session, onClose }) {
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);
  const go = async () => {
    setText("One moment");
    try {
      const key = await session();
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        ws.onmessage = ({ data }) => {
          const m = JSON.parse(data);
          if (m.type === "hello") ws.send(JSON.stringify({ id: 1, cmd: "sign_in_key", args: { key, link: code } }));
          if (m.type === "reply") { ws.close(); if (m.ok) resolve(); else reject(new Error(m.error)); }
        };
        ws.onclose = () => reject(new Error("Clara Studio is not open on this computer"));
      });
      setDone(true); setText("You can close this page and go on in Clara Studio.");
    } catch (e) { setText(e.message); }
  };
  return <div className="cs"><div className="hello"><img src={mark} alt="" /><h1>{done ? "You are signed in" : "Sign in to Clara Studio"}</h1><p className="dim">{text || `The program on this computer asks to sign in as ${name}. Only go on if you pressed the button there just now.`}</p>
    {!done && <div className="row g10"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={go}>Sign in as {name}</Btn></div>}</div></div>;
}
