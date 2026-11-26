import { render } from "preact";
import { App } from "./App";
import "./styles/index.css";

const mountNode = document.getElementById("app");
if (mountNode) {
  render(<App />, mountNode);
}
