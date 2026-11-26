import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HeartRate } from "./HeartRate";

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<HeartRate />
	</StrictMode>,
);
