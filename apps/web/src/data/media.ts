import { loadMedia } from "../lazy.ts";

export const attachmentUrl = async (id: string) => (await loadMedia()).attachmentUrl(id);
export const mediaUrl = async (id: string) => (await loadMedia()).mediaUrl(id);
export const downloadMedia = async (id: string, name: string) => (await loadMedia()).downloadMedia(id, name);
export const widgetMedia = async (surface: string, version: number, ref: string) =>
  (await loadMedia()).widgetMedia(surface, version, ref);
export const posterUrl = async (id: string) => (await loadMedia()).posterUrl(id);
