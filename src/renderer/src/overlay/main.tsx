import { createRoot } from "react-dom/client";
import { OverlayApp } from "./OverlayApp";
import "../index.css";

createRoot(document.getElementById("root") as HTMLElement).render(<OverlayApp />);
