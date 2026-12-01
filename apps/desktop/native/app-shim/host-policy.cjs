function trustedPanel(event, pages, origin) {
  try {
    return [...pages.values()].some(
      (page) =>
        event.sender === page.webContents &&
        event.senderFrame === page.webContents.mainFrame &&
        new URL(event.senderFrame.url).origin === new URL(origin).origin,
    );
  } catch {
    return false;
  }
}

function parseLaunch(args, apps) {
  const argument = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const id = argument("--app-shim-id");
  const channel = argument("--app-shim-channel");
  const entry = apps.find((entry) => entry.bundleId === id);
  if (!entry || !channel || !/^[a-zA-Z0-9.-]{1,200}$/.test(channel)) return undefined;
  return { id, channel, entry };
}

module.exports = { trustedPanel, parseLaunch };
