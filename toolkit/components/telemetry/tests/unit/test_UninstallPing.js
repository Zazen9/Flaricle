/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */
"use strict";

const { BasePromiseWorker } = ChromeUtils.importESModule(
  "resource://gre/modules/PromiseWorker.sys.mjs"
);
const { TelemetryStorage } = ChromeUtils.importESModule(
  "resource://gre/modules/TelemetryStorage.sys.mjs"
);
const { FileUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/FileUtils.sys.mjs"
);

const gFakeInstallPathHash = "0123456789ABCDEF";
let gFakeVendorDirectory;

add_setup(async function setup() {
  do_get_profile();

  let fakeVendorDirectoryNSFile = new FileUtils.File(
    PathUtils.join(PathUtils.profileDir, "uninstall-ping-test")
  );
  fakeVendorDirectoryNSFile.createUnique(
    Ci.nsIFile.DIRECTORY_TYPE,
    FileUtils.PERMS_DIRECTORY
  );
  gFakeVendorDirectory = fakeVendorDirectoryNSFile.path;

  fakeUninstallPingPath(id => ({
    directory: fakeVendorDirectoryNSFile.clone(),
    file: `uninstall_ping_${gFakeInstallPathHash}_${id}.json`,
  }));

  registerCleanupFunction(async () => {
    await IOUtils.remove(gFakeVendorDirectory, { recursive: true });
  });
});

add_task(async function test_remove_legacy_ping() {
  const own = PathUtils.join(
    gFakeVendorDirectory,
    `uninstall_ping_${gFakeInstallPathHash}_a.json`
  );
  const second = PathUtils.join(
    gFakeVendorDirectory,
    `uninstall_ping_${gFakeInstallPathHash}_b.json`
  );
  const other = PathUtils.join(
    gFakeVendorDirectory,
    "uninstall_ping_00112233_a.json"
  );
  await TelemetryStorage.removeUninstallPings();
  for (const path of [own, second, other]) {
    await IOUtils.writeUTF8(path, "{}");
  }
  await TelemetryStorage.removeUninstallPings();
  Assert.deepEqual(await IOUtils.getChildren(gFakeVendorDirectory), [other]);
  await IOUtils.writeUTF8(own, "{}");

  // Use a worker to keep the ping file open, so a delete should fail.
  const worker = new BasePromiseWorker(
    "resource://test/file_UninstallPing.worker.js"
  );
  await worker.post("open", [own]);

  // Check that there is no error if the file can't be removed.
  await TelemetryStorage.removeUninstallPings();

  // And file should still exist.
  Assert.ok(await IOUtils.exists(own));

  // Close the file, so it should be possible to remove now.
  await worker.post("close");
  await TelemetryStorage.removeUninstallPings();
  Assert.ok(!(await IOUtils.exists(own)));
});
