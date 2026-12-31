import { mount } from "svelte";
import "./fonts.css";
import "./tokens.css";
import "./ui.css";
import App from "./App.svelte";
import { applyTheme, readTheme, safeStorage } from "../core/theme";
import { installTooltip } from "./tooltip";

// Before first paint, so a stored choice never flashes the other theme.
applyTheme(readTheme(safeStorage()), document.documentElement, safeStorage());

installTooltip();
mount(App, { target: document.getElementById("root")! });
