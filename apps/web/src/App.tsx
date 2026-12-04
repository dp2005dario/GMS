import { lazy, Suspense, useEffect, useState } from "react";
import { Route, Routes, useNavigate } from "react-router-dom";

import { currentUser, userManager } from "./auth";
import { InvitationPage, pendingInvitation } from "./components/InvitationPage";
import { Landing } from "./components/Landing";
import { Splash } from "./components/Splash";

// La arena (Three.js) se carga aparte: quien solo usa el panel no descarga el motor 3D.
const PlayPage = lazy(() => import("./games/PlayPage"));
// El panel del estudio también: quien llega a la portada sin sesión solo descarga la portada.
const StudioApp = lazy(() => import("./StudioApp"));

export function App() {
  return (
    <Routes>
      <Route path="/callback" element={<Callback />} />
      <Route path="/invitacion" element={<InvitationPage />} />
      <Route
        path="/play"
        element={
          <Suspense fallback={<Splash message="Cargando la arena…" />}>
            <PlayPage />
          </Suspense>
        }
      />
      <Route path="/*" element={<Authenticated />} />
    </Routes>
  );
}

function Callback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    userManager
      .signinRedirectCallback()
      // Si venía de un enlace de invitación, vuelve a él para aceptarla
      .then(() => navigate(pendingInvitation() ? "/invitacion" : "/", { replace: true }))
      .catch((e) => setError(e.message));
  }, [navigate]);
  return <Splash message={error ?? "Iniciando sesión…"} />;
}

function Authenticated() {
  const [state, setState] = useState<"loading" | "anonymous" | "ready">("loading");
  useEffect(() => {
    currentUser().then((user) => setState(user ? "ready" : "anonymous"));
  }, []);
  if (state === "loading") return <Splash message="Cargando…" />;
  if (state === "anonymous") return <Landing />;
  return (
    <Suspense fallback={<Splash message="Cargando tu estudio…" />}>
      <StudioApp />
    </Suspense>
  );
}
