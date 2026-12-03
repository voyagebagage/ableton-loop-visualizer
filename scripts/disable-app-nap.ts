// macOS App Nap throttles Loop View while Live is in front, which stalls the
// iPad/LAN view. Electrobun has no Info.plist option, so patch it after build
// (before signing). Non-macOS builds have no .app, so this does nothing there.
const buildDir = process.env.ELECTROBUN_BUILD_DIR ?? "build";
for (const plist of new Bun.Glob("*.app/Contents/Info.plist").scanSync(buildDir)) {
	const path = `${buildDir}/${plist}`;
	const result = Bun.spawnSync(["plutil", "-replace", "LSAppNapIsDisabled", "-bool", "YES", path]);
	if (result.exitCode !== 0) throw new Error(`plutil failed on ${path}`);
	console.log("App Nap disabled in", path);
}
