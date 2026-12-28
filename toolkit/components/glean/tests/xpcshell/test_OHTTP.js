/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);

add_task(async function test_ohttp_transport_removed() {
  do_get_profile();
  const server = new HttpServer();
  const requests = [];
  server.registerPrefixHandler("/", request => requests.push(request.path));
  server.start(-1);
  registerCleanupFunction(() => new Promise(resolve => server.stop(resolve)));

  Services.prefs.setBoolPref("datareporting.healthreport.uploadEnabled", true);
  Services.prefs.setIntPref(
    "telemetry.fog.test.localhost_port",
    server.identity.primaryPort
  );
  Services.fog.initializeFOG();
  GleanPings.testOhttpPing.submit();
  Services.fog.testShutdownFOG();
  Assert.deepEqual(requests, [], "No relay configuration fetch or ping upload");
});
