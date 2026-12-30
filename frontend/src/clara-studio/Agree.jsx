import { useState } from "react";
import { Btn } from "./parts";
import mark from "./mark.png";
import "./style.css";

/** Somebody who is signed in to Clara Frames also signs in to the window of the program on this computer. The browser goes back to
 * the program with a key, and with the code of the window that asked. */
export default function Agree({ name, port, code, session, onClose }) {
  const [text, setText] = useState("");
  const go = async () => {
    setText("One moment");
    try {
      const form = document.createElement("form");
      form.method = "post";
      form.action = `http://127.0.0.1:${port}/signed-in`;
      Object.entries({ code, key: await session() }).forEach(([key, value]) => {
        const field = document.createElement("input");
        field.type = "hidden"; field.name = key; field.value = value;
        form.append(field);
      });
      document.body.append(form);
      form.submit();
    } catch (e) { setText(e.message); }
  };
  return <div className="cs"><div className="hello"><img src={mark} alt="" /><h1>Sign in to Clara Studio</h1><p className="dim">{text || `Clara Studio on this computer asks to sign in as ${name}. Only go on if you pressed Ctrl + M there just now.`}</p>
    <div className="row g10"><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={go}>Go to Clara Studio</Btn></div></div></div>;
}
