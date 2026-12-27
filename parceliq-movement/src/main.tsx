import {createRoot} from "react-dom/client";
import {App} from "./App";
import {DemoParcelGateway} from "./domain";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App gateway={new DemoParcelGateway()}/>);
