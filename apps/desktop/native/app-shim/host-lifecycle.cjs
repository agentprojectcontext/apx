function closePage(id, pages, closeNative = () => {}, schedule = (close) => close()) {
  const page = pages.get(id);
  if (!page) return false;
  pages.delete(id);
  schedule(() => {
    try {
      closeNative(id);
    } finally {
      if (!page.webContents.isDestroyed()) page.webContents.close();
    }
  });
  return true;
}

function closeAllPages(pages, closeNative) {
  for (const id of [...pages.keys()]) closePage(id, pages, closeNative);
}

module.exports = { closePage, closeAllPages };
