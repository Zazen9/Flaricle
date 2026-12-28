/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { SessionFile } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
);
const { RunState } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/RunState.sys.mjs"
);
const Paths = SessionFile.Paths;

const STATE = { windows: [] };

function assertNoWriteTelemetry() {
  let metrics = Glean.sessionRestore;
  for (let metric of [
    metrics.writeAttempts,
    metrics.writeOutcome.success,
    metrics.writeOutcome.failed,
    metrics.writeOutcome.session_written_backup_failed,
    metrics.writeFile,
    metrics.fileSizeBytes,
    metrics.writeFailure,
  ]) {
    Assert.equal(metric.testGetValue(), null);
  }
}

/**
 * Lists the session files and directories in the profile, including legacy
 * ones and the backups directory, but not the sessionstore-logs directory.
 *
 * @returns {Promise<string[]>}
 */
async function getSessionEntries() {
  let children = await IOUtils.getChildren(PathUtils.profileDir);
  return children.filter(path => {
    let name = PathUtils.filename(path);
    return name.startsWith("sessionstore") && name != "sessionstore-logs";
  });
}

/**
 * Removes all session files, reads the session so that later writes start
 * from the corresponding writer state, and resets telemetry.
 *
 * @param {object} [options]
 * @param {boolean} [options.withCleanFile] Whether to start from a clean
 *   session file rather than from "empty".
 */
async function resetSession({ withCleanFile = false } = {}) {
  await SessionFile.wipe();
  if (withCleanFile) {
    await IOUtils.writeJSON(Paths.clean, STATE, { compress: true });
  }
  await SessionFile.read();
  Services.fog.testResetFOG();
}

/**
 * Puts a plain file where the backups directory should be, so writes fail
 * until it is removed.
 */
async function breakBackupsDir() {
  await IOUtils.remove(Paths.backups, { recursive: true, ignoreAbsent: true });
  await IOUtils.writeUTF8(Paths.backups, "not a directory");
}

add_setup(async function () {
  Services.fog.initializeFOG();

  // Put the profile's session files back as we found them, whatever the
  // tasks leave behind.
  let savedDir = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "test_write_outcome"
  );
  for (let path of await getSessionEntries()) {
    await IOUtils.copy(
      path,
      PathUtils.join(savedDir, PathUtils.filename(path)),
      {
        recursive: true,
      }
    );
  }
  registerCleanupFunction(async () => {
    for (let path of await getSessionEntries()) {
      await IOUtils.remove(path, { recursive: true });
    }
    for (let path of await IOUtils.getChildren(savedDir)) {
      await IOUtils.copy(
        path,
        PathUtils.join(PathUtils.profileDir, PathUtils.filename(path)),
        { recursive: true }
      );
    }
    await IOUtils.remove(savedDir, { recursive: true });
  });

  await SessionFile.read();
});

add_task(async function test_success() {
  await resetSession();

  await SessionFile.write(STATE);

  Assert.ok(await IOUtils.exists(Paths.recovery));
  assertNoWriteTelemetry();
});

add_task(async function test_retry_after_repeated_failures() {
  await resetSession();
  await breakBackupsDir();
  await SessionFile.write(STATE);
  await SessionFile.write(STATE);
  Assert.equal(await IOUtils.readUTF8(Paths.backups), "not a directory");
  assertNoWriteTelemetry();

  await IOUtils.remove(Paths.backups);
  await IOUtils.makeDirectory(Paths.backups);
  await SessionFile.write(STATE);
  Assert.ok(await IOUtils.exists(Paths.recovery));
  assertNoWriteTelemetry();
});

add_task(async function test_backup_failure_after_session_written() {
  await resetSession({ withCleanFile: true });

  // The upgrade backup is copied into a directory at its path, where a
  // non-empty directory with the name of the copied file blocks it.
  await IOUtils.makeDirectory(
    PathUtils.join(
      Paths.nextUpgradeBackup,
      PathUtils.filename(Paths.cleanBackup),
      "blocker"
    )
  );

  await SessionFile.write(STATE);

  Assert.ok(
    await IOUtils.exists(Paths.recovery),
    "the session was still written"
  );
  assertNoWriteTelemetry();
});

add_task(async function test_thrown_string_causes() {
  await resetSession();

  // IOUtils.writeJSON rejects with whatever its JSON serialization throws,
  // such as the "out of memory" string SpiderMonkey throws on OOM.
  let throwing = value => ({
    windows: [],
    toJSON() {
      throw value;
    },
  });
  await SessionFile.write(throwing("out of memory"));
  await SessionFile.write(throwing("/home/user/private path"));

  assertNoWriteTelemetry();
});

// Must run last, as no writes are accepted after the final write.
add_task(async function test_final_write_failure_closes_writer() {
  await resetSession();
  await breakBackupsDir();
  await SessionFile.write(STATE);

  // Start from "empty" again so the final write fails at the same step.
  await resetSession();
  await breakBackupsDir();

  RunState.setRunning();
  RunState.setQuitting();
  RunState.setClosing();
  await SessionFile.write(STATE);

  Assert.ok(RunState.isClosed);
  assertNoWriteTelemetry();
});
