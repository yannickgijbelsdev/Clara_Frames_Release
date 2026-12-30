import "@/App.css";
import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { WorkspaceProvider } from "@/context/WorkspaceContext";
import { Toaster } from "@/components/ui/sonner";
import Shell from "@/components/shell/Shell";
import { useMode } from "@/lib/modes";
import { ShellSkeleton } from "@/components/shell/LoadingSkeleton";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import Scenes from "@/pages/Scenes";
import SceneEditor from "@/pages/SceneEditor";
import SceneOverview from "@/pages/SceneOverview";
import Timeline from "@/pages/Timeline";
import Studio from "@/pages/Studio";
import Presenter from "@/pages/Presenter";
import StreamDeck from "@/pages/StreamDeck";
import Pancartes from "@/pages/Pancartes";
import PancarteEditor from "@/pages/PancarteEditor";
import NowPlaying from "@/pages/NowPlaying";
import NowPlayingEditor from "@/pages/NowPlayingEditor";
import Screens from "@/pages/Screens";
import ScreensEditor from "@/pages/ScreensEditor";
import Flows from "@/pages/Flows";
import FlowEditor from "@/pages/FlowEditor";
import ShowEditor from "@/pages/ShowEditor";
import FlowLive from "@/pages/FlowLive";
import Forms from "@/pages/Forms";
import FormEditor from "@/pages/FormEditor";
import Messages from "@/pages/Messages";
import PublicForm from "@/pages/PublicForm";
import ExportPage from "@/pages/ExportPage";
import Sources from "@/pages/Sources";
import MediaLibrary from "@/pages/MediaLibrary";
import Overlays from "@/pages/Overlays";
import Fonts from "@/pages/Fonts";
import Branding from "@/pages/Branding";
import Help from "@/pages/Help";
import Settings from "@/pages/Settings";
import Users from "@/pages/Users";
import Customers from "@/pages/Customers";

const ClaraStudio = lazy(() => import("@/pages/ClaraStudio"));

function Protected({ children }) {
  const { user } = useAuth();
  const { pathname, search } = useLocation();
  const { can, home, shows } = useMode();
  if (user === null) return <ShellSkeleton />;
  if (!user) {
    if (pathname === "/clara-studio" && search.includes("sign-in=")) sessionStorage.setItem("clara-studio-sign-in", search); // goes on after signing in
    return <Navigate to="/login" replace />;
  }
  // The server refuses everything else until a leaked password or 2FA secret is renewed.
  if (user.security_actions?.length && pathname !== "/settings") return <Navigate to="/settings" replace />;
  if (!shows(pathname)) {
    // Who can't change a flow can often still play it.
    const flow = pathname.match(/^\/flows\/([^/]+)$/);
    return <Navigate to={flow && can("air") ? `/flows/${flow[1]}/live` : home} replace />;
  }
  return children;
}

function Public({ children }) {
  const { user } = useAuth();
  if (user === null) return <div className="min-h-screen clara-canvas-bg" />;
  if (user) return <Home />;
  return children;
}

function Home() {
  const { home } = useMode();
  const asked = sessionStorage.getItem("clara-studio-sign-in");
  return <Navigate to={asked ? `/clara-studio${asked}` : home} replace />;
}

// Flows used to be called sequences.
function OldSequences() {
  const { pathname } = useLocation();
  return <Navigate to={pathname.replace("/sequences", "/flows")} replace />;
}

function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <AuthProvider>
          <WorkspaceProvider>
            <Routes>
              <Route path="/login" element={<Public><Login /></Public>} />
              <Route path="/f/:token" element={<PublicForm />} />
              {/* public/engine/tv.js is already on its way to the TV page */}
              <Route path="/tv" element={null} />
              <Route path="/clara-studio" element={<Protected><Suspense fallback={null}><ClaraStudio /></Suspense></Protected>} />
              <Route element={<Protected><Shell /></Protected>}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/scenes" element={<Scenes />} />
                <Route path="/scenes/:id" element={<SceneEditor />} />
                <Route path="/scenes/:id/overview" element={<SceneOverview />} />
                <Route path="/scenes/:id/export" element={<ExportPage />} />
                <Route path="/overlays" element={<Pancartes />} />
                <Route path="/overlays/:id" element={<PancarteEditor />} />
                <Route path="/now-playing" element={<NowPlaying />} />
                <Route path="/now-playing/:id" element={<NowPlayingEditor />} />
                <Route path="/screens" element={<Screens />} />
                <Route path="/screens/:id" element={<ScreensEditor />} />
                <Route path="/flows" element={<Flows />} />
                <Route path="/flows/:id" element={<FlowEditor />} />
                <Route path="/shows/:id" element={<ShowEditor />} />
                <Route path="/sequences/*" element={<OldSequences />} />
                <Route path="/flows/:id/live" element={<FlowLive />} />
                <Route path="/timeline" element={<Timeline />} />
                <Route path="/studio" element={<Studio key="studio" />} />
                <Route path="/operator" element={<Studio key="operator" operator />} />
                <Route path="/presenter" element={<Presenter />} />
                <Route path="/stream-deck" element={<StreamDeck />} />
                <Route path="/forms" element={<Forms />} />
                <Route path="/forms/:id" element={<FormEditor />} />
                <Route path="/messages" element={<Messages />} />
                <Route path="/sources" element={<Sources />} />
                <Route path="/media" element={<MediaLibrary />} />
                <Route path="/assets" element={<Overlays />} />
                <Route path="/fonts" element={<Fonts />} />
                <Route path="/branding" element={<Branding />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/users" element={<Users />} />
                <Route path="/customers" element={<Customers />} />
                <Route path="/help" element={<Help />} />
              </Route>
              <Route path="*" element={<Home />} />
            </Routes>
            <Toaster />
          </WorkspaceProvider>
        </AuthProvider>
      </BrowserRouter>
    </div>
  );
}

export default App;
