import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./index.css";
import { applyTheme } from "./lib/theme.js";
import App from "./App.jsx";

// The phosphor-green dark theme is active from the first paint (ticket
// #11); the `data-theme` attribute on the document root drives it.
applyTheme();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
