import { useState } from "react";

import { login, startDemo } from "../auth";
import { PLATFORM_ORDER, PLATFORMS } from "../platforms";
import { ARCHITECTURE, JOURNEY, REPO_URL, SCREENS } from "../landing";
import { PlatformLogo } from "./PlatformLogo";

// Portada pública (provisional): la versión definitiva, con su imagen asentada, llega en la fase 6.
// Sin Three.js ni imágenes pesadas: es lo primero que carga quien llega a GMS.

export function Landing() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demo = async () => {
    setBusy(true);
    setError(null);
    try {
      const slug = await startDemo();
      window.location.href = `/${slug}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="landing">
      <a className="skip-link" href="#contenido">
        Saltar al contenido
      </a>
      <header className="landing-nav">
        <a href="/" className="landing-logo" aria-label="GMS, inicio">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>GMS</span>
        </a>
        <nav aria-label="Secciones">
          <a href="#producto">Producto</a>
          <a href="#como-funciona">Cómo funciona</a>
          <a href="#arquitectura">Arquitectura</a>
        </nav>
        <div className="landing-nav-actions">
          <button className="secondary" onClick={() => login()}>
            Iniciar sesión
          </button>
          <a className="ghost-button" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </header>

      <main id="contenido">
        <section className="hero" aria-labelledby="hero-title">
          <p className="eyebrow">GMS · Game Management System</p>
          <h1 id="hero-title">
            Del primer commit al <span className="gradient">jugador.</span>
          </h1>
          <p className="hero-sub">
            Una plataforma para que cualquier estudio conecte sus juegos y tenga resuelto lo de alrededor: builds,
            despliegues, configuración en vivo, QA, telemetría, assets y equipo. Gratis y de código abierto.
          </p>
          <p className="full-name">Game Management System architected for Pipeline Integration of Upcoming Titles</p>
          <div className="hero-actions">
            <button className="primary big" onClick={demo} disabled={busy}>
              {busy ? "Abriendo la demo…" : "Probar la demo · sin registro"}
            </button>
            <button className="secondary big" onClick={() => login(true)}>
              Crear cuenta
            </button>
            <a className="secondary big" href={REPO_URL} target="_blank" rel="noreferrer">
              Ver el código
            </a>
          </div>
          {error && (
            <div className="notice problem" role="alert">
              {error}
            </div>
          )}
          <p className="hint">
            La demo abre el «Estudio Cronos» con dos juegos 3D jugables, bugs con repetición, despliegues y un museo de
            modelos. Se restablece cada noche.
          </p>
          <div className="platforms-row" aria-label="Plataformas">
            <span className="eyebrow">Builds y despliegues para</span>
            <ul>
              {PLATFORM_ORDER.map((p) => (
                <li key={p}>
                  <PlatformLogo platform={p} size={22} />
                  <span>{PLATFORMS[p].title}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="producto" className="landing-section" aria-labelledby="producto-title">
          <h2 id="producto-title">Diez pantallas, un estudio entero</h2>
          <p className="section-sub">
            Nueve de las diez funcionan hoy en la demo. La interfaz actual es provisional: en la fase 6 cada pantalla
            se rehace tal como está diseñada, y llega la vista 3D del mapa.
          </p>
          <ul className="screens">
            {SCREENS.map((s) => (
              <li key={s.name} className="screen-card">
                <div className="screen-head">
                  <span aria-hidden="true" className="screen-icon">
                    {s.icon}
                  </span>
                  <h3>{s.name}</h3>
                  <span className={`status ${s.ready ? "stable" : "muted"}`}>
                    <span className="dot" />
                    {s.ready ? "Funciona" : "Fase 6"}
                  </span>
                </div>
                <p>{s.what}</p>
                <p className="screen-today">{s.today}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="como-funciona" className="landing-section" aria-labelledby="viaje-title">
          <h2 id="viaje-title">El viaje de una build</h2>
          <ol className="journey">
            {JOURNEY.map((j, i) => (
              <li key={j.step}>
                <span className="journey-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <h3>{j.step}</h3>
                  <p>{j.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section id="arquitectura" className="landing-section" aria-labelledby="arq-title">
          <h2 id="arq-title">Arquitectura, con el porqué de cada pieza</h2>
          <p className="section-sub">
            Corre entero en un PC con Docker y no cuesta nada. Cada decisión está razonada en un{" "}
            <a href={`${REPO_URL}/tree/main/docs/adr`} target="_blank" rel="noreferrer">
              ADR
            </a>{" "}
            y probada en el{" "}
            <a href={`${REPO_URL}/actions`} target="_blank" rel="noreferrer">
              CI
            </a>
            .
          </p>
          <dl className="architecture">
            {ARCHITECTURE.map((a) => (
              <div key={a.name}>
                <dt>
                  {a.name} <span className="mono">{a.tech}</span>
                </dt>
                <dd>{a.why}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="landing-section closing" aria-labelledby="cta-title">
          <h2 id="cta-title">Pruébalo en un minuto</h2>
          <div className="hero-actions">
            <button className="primary big" onClick={demo} disabled={busy}>
              Probar la demo · sin registro
            </button>
            <button className="secondary big" onClick={() => login()}>
              Iniciar sesión
            </button>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <p>
          GMS es un proyecto de portfolio de código abierto ·{" "}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            github.com/dp2005dario/GMS
          </a>
        </p>
        <p className="legal">
          Steam es una marca de Valve Corporation. PlayStation es una marca de Sony Interactive Entertainment. Nintendo
          Switch es una marca de Nintendo. El logotipo de HTML5 es del W3C (CC BY 3.0). GMS no está afiliado a ninguna de
          ellas: los logos solo indican a qué plataforma va cada build.
        </p>
      </footer>
    </div>
  );
}
