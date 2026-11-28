import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./index.css";
import { applyTheme, getStoredTheme } from "./lib/theme.js";
import App from "./App.jsx";

// The phosphor-green dark theme is the no-flash default baked into
// index.html (ticket #11); a stored choice (ticket #14) takes over here
// as soon as the app boots.
applyTheme(getStoredTheme());

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
