"use strict";

const os = require("os");

function getLanUrls(port) {
  const urls = [];

  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal) {
        urls.push(`http://${item.address}:${port}`);
      }
    }
  }

  return urls;
}

module.exports = {
  getLanUrls,
};
