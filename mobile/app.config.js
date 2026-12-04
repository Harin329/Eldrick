// Everything lives in app.json; this only points expo-updates at the EAS
// project's update URL. Linking the project with `eas init` writes
// extra.eas.projectId to app.json, and that alone switches updates on, so a
// build can't quietly ship without them.
module.exports = ({ config }) => {
  const projectId = config.extra?.eas?.projectId;
  if (!projectId) {
    return config;
  }
  return {
    ...config,
    updates: { ...config.updates, url: `https://u.expo.dev/${projectId}` },
  };
};
