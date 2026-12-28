/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const Telemetry = Services.telemetry;
const HistogramId = "FX_SESSION_RESTORE_ALL_FILES_CORRUPT";

// Prepare the session file.
do_get_profile();
const { SessionFile } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
);

/**
 * A utility function for resetting the histogram and the contents
 * of the backup directory. This will also compress the file using lz4 compression.
 */
function promise_reset_session(backups = {}) {
  return (async function () {
    // Reset the histogram.
    Telemetry.getHistogramById(HistogramId).clear();

    // Reset the contents of the backups directory
    await IOUtils.makeDirectory(SessionFile.Paths.backups);
    let basePath = do_get_cwd().path;
    for (let key of SessionFile.Paths.loadOrder) {
      if (backups.hasOwnProperty(key)) {
        let path = backups[key];
        const fullPath = PathUtils.join(basePath, ...path);
        let s = await IOUtils.read(fullPath);
        await IOUtils.write(SessionFile.Paths[key], s, {
          compress: true,
        });
      } else {
        await IOUtils.remove(SessionFile.Paths[key]);
      }
    }
  })();
}

async function checkPrivateRead(origin) {
  let result = await SessionFile.read();
  Assert.equal(result.origin, origin);
  let { values } = Telemetry.getHistogramById(HistogramId).snapshot();
  Assert.equal(values[0] ?? 0, 0);
  Assert.equal(values[1] ?? 0, 0);
}

add_task(async function test_no_files_exist() {
  // No session files are available to SessionFile.
  await promise_reset_session();

  await checkPrivateRead("empty");
});

add_task(async function test_one_file_valid() {
  // Corrupting some backup files.
  let invalidSession = ["data", "sessionstore_invalid.js"];
  let validSession = ["data", "sessionstore_valid.js"];
  await promise_reset_session({
    clean: invalidSession,
    cleanBackup: validSession,
    recovery: invalidSession,
    recoveryBackup: invalidSession,
  });

  await checkPrivateRead("cleanBackup");
});

add_task(async function test_all_files_corrupt() {
  // Corrupting all backup files.
  let invalidSession = ["data", "sessionstore_invalid.js"];
  await promise_reset_session({
    clean: invalidSession,
    cleanBackup: invalidSession,
    recovery: invalidSession,
    recoveryBackup: invalidSession,
  });

  await checkPrivateRead("empty");
});
