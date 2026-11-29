// electrobun ships its TS source and imports three without types
declare module "three";
// Vite handles CSS imports
declare module "*.css";

interface Window {
	loopViewPin?: string; // set by the desktop window's preload
}
