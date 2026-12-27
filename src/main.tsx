import {createRoot} from "react-dom/client";
import {App} from "./App";
import {HttpParcelGateway} from "./api";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App gateway={new HttpParcelGateway(import.meta.env.VITE_PARCEL_API_URL || "/api")}/>);
