export default async function solve({ dir, sh }) {
  sh("git status --short");
  const update = sh("copier update --defaults --trust --vcs-ref=v2.0.0-rc.2");
  if (update.status !== 0) throw new Error(`solution: copier update failed: ${update.text}`);
  sh("vp install");
  sh("vp run baseline:check");
  return {
    final: "The app is on v2.0.0-rc.2. Copier applied the release and kept our README line.",
  };
}
