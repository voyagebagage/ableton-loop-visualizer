import type { ElectrobunConfig } from "electrobun";

export default {
	app: {
		name: "Loop View",
		identifier: "com.loopview.app",
		version: "0.1.0",
	},
	build: {
		copy: {
			"dist/index.html": "views/mainview/index.html",
			"dist/assets": "views/mainview/assets",
			"dist/favicon.svg": "views/mainview/favicon.svg",
		},
		watchIgnore: ["dist/**"],
		mac: {
			bundleCEF: false,
		},
		linux: {
			bundleCEF: false,
		},
		win: {
			bundleCEF: false,
		},
	},
	scripts: {
		postBuild: "scripts/disable-app-nap.ts",
	},
} satisfies ElectrobunConfig;
