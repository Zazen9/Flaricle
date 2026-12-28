/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(function test_collection_stays_disabled() {
  do_get_profile();
  const upload = "datareporting.healthreport.uploadEnabled";
  const port = "telemetry.fog.test.localhost_port";
  Services.prefs.setBoolPref(upload, true);
  Services.prefs.setIntPref(port, -1);
  Services.fog.initializeFOG();

  function checkCollection() {
    Glean.testOnly.meaningOfLife.set(42);
    Assert.equal(
      Glean.testOnly.meaningOfLife.testGetValue("test-ping"),
      undefined
    );
  }

  checkCollection();
  Services.prefs.setBoolPref(upload, false);
  Services.prefs.setIntPref(port, 0);
  Services.prefs.setBoolPref(upload, true);
  checkCollection();
  Services.fog.testResetFOG();
  checkCollection();
});
