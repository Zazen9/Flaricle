/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { SessionFile } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
);

const VALID_SESSION = JSON.stringify({
  version: ["sessionrestore", 1],
  windows: [],
});

// A version the current SessionStore doesn't understand.
const INCOMPATIBLE_SESSION = JSON.stringify({
  version: ["sessionrestore", 999],
  windows: [],
});

const CORRUPT_SESSION = "{ this is not json";

// Parses as valid JSON, but reading a property from it throws a TypeError,
// which is not one of the errors _readInternal handles specifically.
const NULL_SESSION = "null";

/**
 * Writes the given session contents into the backup directory, removing any
 * file in the load order which wasn't supplied, and clears recorded metrics.
 *
 * @param {object} backups - Session file contents, keyed by load order key.
 */
async function promise_reset_session(backups = {}) {
  Services.fog.testResetFOG();

  await IOUtils.makeDirectory(SessionFile.Paths.backups);
  for (let key of SessionFile.Paths.loadOrder) {
    if (backups.hasOwnProperty(key)) {
      await IOUtils.writeUTF8(SessionFile.Paths[key], backups[key], {
        compress: true,
      });
    } else {
      await IOUtils.remove(SessionFile.Paths[key]);
    }
  }
}

add_setup(function () {
  Services.fog.initializeFOG();
  // Keep the load order independent of whatever upgrade backup the profile
  // happens to have.
  Services.prefs.clearUserPref(
    "browser.sessionstore.upgradeBackup.latestBuildID"
  );
});

async function checkRead(origin, noFilesFound) {
  let result = await SessionFile.read();
  Assert.equal(result.origin, origin);
  Assert.equal(result.noFilesFound, noFilesFound);
  Assert.deepEqual(
    result.parsed,
    origin == "empty" ? null : JSON.parse(VALID_SESSION)
  );

  let metrics = Glean.sessionRestore;
  for (let metric of [
    metrics.backupCanBeLoadedSessionFile,
    metrics.readFile,
    metrics.corruptFile.true,
    metrics.corruptFile.false,
    metrics.allFilesCorrupt.true,
    metrics.allFilesCorrupt.false,
  ]) {
    Assert.equal(metric.testGetValue(), null);
  }
}

add_task(async function test_readable_clean_file() {
  await promise_reset_session({ clean: VALID_SESSION });
  await checkRead("clean", false);
});

add_task(async function test_recovery_after_invalid_clean_file() {
  for (let clean of [CORRUPT_SESSION, INCOMPATIBLE_SESSION, NULL_SESSION]) {
    await promise_reset_session({ clean, recovery: VALID_SESSION });
    await checkRead("recovery", false);
  }
});

add_task(async function test_missing_files() {
  await promise_reset_session();
  await checkRead("empty", true);
});

add_task(async function test_corrupt_files() {
  await promise_reset_session({
    clean: CORRUPT_SESSION,
    recovery: CORRUPT_SESSION,
  });
  await checkRead("empty", false);
});

add_task(async function test_corrupt_legacy_file() {
  await promise_reset_session();
  let legacyClean = SessionFile.Paths.clean.replace("jsonlz4", "js");
  await IOUtils.writeUTF8(legacyClean, CORRUPT_SESSION);
  await checkRead("empty", false);
  await IOUtils.remove(legacyClean);
});
