import { app, Menu, type MenuItemConstructorOptions } from "electron";

/** The system's own menus, plus "Quick chat" in Window: reachable from the keyboard and by name. */
export function appMenu(
  openQuick: () => void,
  changeConnection: () => void,
  openAbout: () => void,
  update: MenuItemConstructorOptions | undefined,
): Menu {
  const es = app.getLocale().startsWith("es");
  const about = {
    id: "about",
    label: es ? "Acerca de APX" : "About APX",
    click: openAbout,
  };
  const change = {
    id: "change-connection",
    label: es ? "Cambiar conexión…" : "Change connection…",
    click: changeConnection,
  };
  return Menu.buildFromTemplate([
    ...(process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              about,
              ...(update ? [update] : []),
              { type: "separator" as const },
              change,
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : [
          {
            label: "APX",
            submenu: [
              about,
              ...(update ? [update] : []),
              change,
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]),
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    {
      label: es ? "Ventana" : "Window",
      role: "windowMenu",
      submenu: [
        { id: "quick", label: es ? "Chat rápido" : "Quick chat", click: openQuick },
        { type: "separator" },
        { role: "minimize" },
        { role: "zoom" },
        { role: "close" },
      ],
    },
  ]);
}
