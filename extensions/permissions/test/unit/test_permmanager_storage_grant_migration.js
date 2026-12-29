/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

add_task(function migrate_timed_storage_grants_on_profile_load() {
  do_get_profile();
  const pref = "privacy.restrict3rdpartystorage.session_grant_limit";
  Services.prefs.setIntPref(pref, 0);
  registerCleanupFunction(() => Services.prefs.clearUserPref(pref));

  const pm = Services.perms;
  const top = Services.scriptSecurityManager.createContentPrincipalFromOrigin(
    "https://example.com"
  );
  const deadline = Date.now() + 86_400_000;
  const timed = [
    "3rdPartyStorage^https://example.org",
    "3rdPartyFrameStorage^https://example.org",
  ];
  const session = "3rdPartyStorage^https://session.example.org";
  const denied = "3rdPartyStorage^https://blocked.example.org";
  for (const type of timed) {
    pm.addFromPrincipal(top, type, pm.ALLOW_ACTION, pm.EXPIRE_TIME, deadline);
  }
  pm.addFromPrincipal(
    top,
    session,
    pm.ALLOW_ACTION,
    pm.EXPIRE_SESSION,
    deadline
  );
  pm.addFromPrincipal(top, denied, pm.DENY_ACTION, pm.EXPIRE_TIME, deadline);
  pm.addFromPrincipal(top, "cookie", pm.ALLOW_ACTION, pm.EXPIRE_NEVER);

  const reload = () =>
    Services.obs.notifyObservers(null, "testonly-reload-permissions-from-disk");
  const access = type => pm.testExactPermissionFromPrincipal(top, type);
  Assert.equal(access(session), pm.ALLOW_ACTION);
  reload();
  Assert.equal(access(session), pm.UNKNOWN_ACTION);
  for (const type of timed) {
    Assert.equal(
      access(type),
      pm.ALLOW_ACTION,
      "The legacy profile retained " + type
    );
  }

  for (const limit of [600, 0]) {
    Services.prefs.setIntPref(pref, limit);
    reload();
    for (const type of timed) {
      Assert.equal(
        access(type),
        pm.UNKNOWN_ACTION,
        "Migration removed " + type
      );
    }
    Assert.equal(access(denied), pm.DENY_ACTION);
    Assert.equal(access("cookie"), pm.ALLOW_ACTION);
  }
});
