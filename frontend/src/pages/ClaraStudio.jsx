import { useNavigate } from "react-router-dom";
import ClaraStudio from "@/clara-studio/ClaraStudio";
import { useMode } from "@/lib/modes";

const download = `${process.env.REACT_APP_BACKEND_URL || ""}/api/clara-studio/download`;

/** The radio automation: a program on the computer in the studio, and this page is its remote control. It fills the whole screen. */
export default function ClaraStudioPage() {
  const navigate = useNavigate();
  const { home } = useMode();
  return <ClaraStudio download={download} back={() => navigate(home)} />;
}
