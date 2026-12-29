// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

const path = require("node:path");
const { createRequire } = require("node:module");
const vendor = createRequire(
  path.resolve(__dirname, "../../third_party/node/package.json")
);
const babel = vendor("@babel/core");
const [filename, sourceFileName] = process.argv.slice(2);
const result = babel.transformFileSync(filename, {
  babelrc: false,
  configFile: false,
  sourceType: "module",
  plugins: [vendor.resolve("@babel/plugin-transform-typescript")],
  sourceMaps: true,
  sourceFileName,
});
process.stdout.write(
  JSON.stringify({
    code: result.code,
    sourceMap: Buffer.from(JSON.stringify(result.map)).toString("base64"),
    dependencies: Object.keys(require.cache),
  })
);
