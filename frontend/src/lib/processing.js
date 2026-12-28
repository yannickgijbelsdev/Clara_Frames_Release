// The same settings as DEFAULTS in backend/studio/clara_studio/processing.py.
export const BANDS = [["Bass", "to 150 Hz"], ["Low mid", "to 500 Hz"], ["Mid", "to 2 kHz"], ["Presence", "to 6 kHz"], ["Treble", "over 6 kHz"]];
export const LOUDNESS = [
  [-14, "-14 LUFS, YouTube and Twitch"], [-16, "-16 LUFS, web radio"], [-18, "-18 LUFS, calmer"], [-23, "-23 LUFS, television"], [null, "Not fixed"]];

// limit: the loudest peak of a band in dB, 0 is no limiter.
const bands = (amounts, gains = [0, 0, 0, 0, 0], limits = [0, 0, 0, 0, 0]) => amounts.map((amount, i) => ({ amount, gain: gains[i], limit: limits[i] }));
export const PRESETS = {
  gentle: { label: "Gentle", level: true, rumble: true, width: 100, loudness: -16, bands: bands([20, 20, 20, 20, 20]) },
  balanced: { label: "Balanced", level: true, rumble: true, width: 100, loudness: -16, bands: bands([45, 45, 45, 45, 45]) },
  radio: { label: "FM radio", level: true, rumble: true, width: 120, loudness: -14, bands: bands([75, 70, 65, 70, 65], [2, 0, 0, 1.5, 2], [-12, -13, -14, -16, -18]) },
  speech: { label: "Speech", level: true, rumble: true, width: 100, loudness: -16, bands: bands([60, 50, 50, 55, 50], [-3, 0, 1, 2, 0]) },
  tv: { label: "Television", level: true, rumble: true, width: 100, loudness: -23, bands: bands([35, 35, 35, 35, 35]) },
};

/** The settings of a preset, for the server. */
export function preset(name) {
  const { label, ...settings } = PRESETS[name];
  return { ...settings, preset: name };
}

/** The settings of a preset that somebody saved. */
export function ownPreset({ id, name, ...settings }) {
  return { ...settings, preset: id };
}
