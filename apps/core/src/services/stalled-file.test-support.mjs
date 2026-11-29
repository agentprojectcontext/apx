import fs from "node:fs";

const open = fs.openSync;
const stat = fs.statSync;
const stall = (file) => {
  fs.writeFileSync(`${file}.waiting`, "ready");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
};
fs.openSync = (file, ...args) => {
  if (String(file).endsWith(".stall-read")) stall(file);
  return open(file, ...args);
};
fs.statSync = (file, ...args) => {
  if (String(file).endsWith(".stall-stat")) stall(file);
  return stat(file, ...args);
};
