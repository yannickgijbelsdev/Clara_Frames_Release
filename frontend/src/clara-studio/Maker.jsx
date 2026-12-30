import telos from "./makers/telos.png";
import dhd from "./makers/dhd.png";
import lawo from "./makers/lawo.png";

const LOGOS = { axia: [telos, "Axia, by Telos Alliance"], dhd: [dhd, "DHD audio"], lawo: [lawo, "Lawo"] };
/** The logo of who made the equipment. */
export const Maker = ({ id, big }) => LOGOS[id] ? <img className={`mk ${id} ${big ? "lg" : ""}`} src={LOGOS[id][0]} alt={LOGOS[id][1]} /> : null;
