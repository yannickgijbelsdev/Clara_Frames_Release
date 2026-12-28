import fs from "fs";
import path from "path";
import { BANDS, LOUDNESS, preset, PRESETS } from "@/lib/processing";

const python = fs.readFileSync(path.join(__dirname, "../../../backend/studio/clara_studio/processing.py"), "utf-8");

test("every preset is complete and exists for the server", () => {
  const loudness = LOUDNESS.map(([v]) => v);
  expect(python).toContain(`LOUDNESS = (None, ${loudness.filter(Boolean).join(", ")})`);
  Object.keys(PRESETS).forEach((name) => {
    const p = preset(name);
    expect(p.preset).toBe(name);
    expect(p.label).toBeUndefined();
    expect(p.bands).toHaveLength(BANDS.length);
    expect(loudness).toContain(p.loudness);
  });
});
