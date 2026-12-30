// Days as text, like 2026-12-31, the way the program knows them.
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const parse = (text) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d, 12); };
export const text = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const shift = (day, n) => { const d = parse(day); d.setDate(d.getDate() + n); return text(d); };
export const weekday = (day) => (parse(day).getDay() + 6) % 7;
export const long = (day) => `${parse(day).getDate()} ${MONTHS[parse(day).getMonth()]}`;
