const Module = require("module");
const path = require("path");
const crypto = require("crypto");

const distRoot = path.resolve(__dirname, "..", ".test-dist");
const ALPHABET = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

function fallbackNanoid(size = 21) {
  const bytes = crypto.randomBytes(size);
  let id = "";
  for (let i = 0; i < size; i++) {
    id += ALPHABET[bytes[i] & 63];
  }
  return id;
}

const origResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    const target = path.join(distRoot, request.slice(2));
    return origResolveFilename.call(this, target, parent, isMain, options);
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};

// On Node 20.x, requiring ESM-only nanoid from CJS throws ERR_REQUIRE_ESM.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  try {
    return origLoad.call(this, request, parent, isMain);
  } catch (err) {
    if (request === "nanoid" && err && err.code === "ERR_REQUIRE_ESM") {
      return { nanoid: fallbackNanoid };
    }
    throw err;
  }
};
