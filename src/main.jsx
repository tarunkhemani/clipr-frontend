import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { PageError } from "./components/PageError.jsx";
import { markStale } from "./staleFiles.js";

// Vite reports a page file that could not be loaded. The error screen then reloads once.
addEventListener("vite:preloadError", event => markStale(event.payload));

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <PageError><App /></PageError>
  </StrictMode>
);