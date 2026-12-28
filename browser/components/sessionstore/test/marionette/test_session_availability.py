# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import shutil
import sys

# add this directory to the path
sys.path.append(os.path.dirname(__file__))

from session_store_test_case import SessionStoreTestCase


def inline(title):
    return f"data:text/html;charset=utf-8,<html><head><title>{title}</title></head><body></body></html>"


FIXTURE_TABS = (inline("Page 1"), inline("Page 2"))
TEST_WINDOWS = {FIXTURE_TABS}


class SessionAvailabilityTestCase(SessionStoreTestCase):
    def _quit_and_restore(self):
        self.marionette.quit()
        self.marionette.start_session()
        self.marionette.set_context("chrome")

    def _assert_fixture_tabs_absent(self):
        for window in self.convert_open_windows_to_set():
            self.assertTrue(set(FIXTURE_TABS).isdisjoint(window), window)

    def _assert_availability_is_private(self):
        self.wait_for_fog()
        events = self.marionette.execute_script(
            """
            return Glean.sessionRestore.startupSessionAvailability.testGetValue();
            """
        )
        self.assertIsNone(events)


class TestSessionAvailableAndWanted(SessionAvailabilityTestCase):
    def setUp(self):
        # browser.startup.page has to be enforced through setUp: it is
        # re-applied on every restart, so setting it later doesn't survive.
        super().setUp(
            startup_page=3,
            include_private=False,
            restore_on_demand=False,
            test_windows=TEST_WINDOWS,
        )

    def test_previous_session_is_available(self):
        self._quit_and_restore()

        self.wait_for_windows(TEST_WINDOWS, "Both fixture tabs should restore.")
        self._assert_availability_is_private()


class TestNoSessionFile(SessionAvailabilityTestCase):
    def setUp(self):
        super().setUp(
            startup_page=3,
            include_private=False,
            restore_on_demand=False,
            test_windows=TEST_WINDOWS,
        )

    def test_no_session_has_no_counts(self):
        self.marionette.quit()
        profile_dir = self.marionette.instance.profile.profile
        os.remove(os.path.join(profile_dir, "sessionstore.jsonlz4"))
        shutil.rmtree(
            os.path.join(profile_dir, "sessionstore-backups"), ignore_errors=True
        )
        self.marionette.start_session()
        self.marionette.set_context("chrome")

        self._assert_fixture_tabs_absent()
        self._assert_availability_is_private()


class TestOneOffResume(SessionAvailabilityTestCase):
    def setUp(self):
        super().setUp(
            startup_page=1,
            include_private=False,
            restore_on_demand=False,
            test_windows=TEST_WINDOWS,
        )

    def test_one_off_resume_restores_tabs(self):
        # A browser update will one-time override the "don't restore my
        # previous session" behavior via this pref
        self.marionette.set_prefs({
            "browser.sessionstore.resume_session_once": True,
        })

        self._quit_and_restore()

        self.wait_for_windows(TEST_WINDOWS, "Both fixture tabs should restore.")
        self._assert_availability_is_private()


class TestResumeArmedForOsRestart(SessionAvailabilityTestCase):
    def setUp(self):
        super().setUp(
            startup_page=1,
            include_private=False,
            restore_on_demand=False,
            test_windows=TEST_WINDOWS,
        )

    def test_one_off_resume_requires_an_os_restart_when_armed(self):
        # Quitting for an OS restart arms both of these prefs. Starting up
        # again without -os-restarted then has SessionStartup.init() clear
        # resume_session_once before the session file read completes.
        self.marionette.set_prefs({
            "browser.sessionstore.resume_session_once": True,
            "browser.sessionstore.resuming_after_os_restart": True,
        })

        self._quit_and_restore()

        self._assert_fixture_tabs_absent()
        self._assert_availability_is_private()

    def test_one_off_resume_after_os_restart(self):
        # The counterpart of the test above: started with -os-restarted, so
        # SessionStartup.init() leaves resume_session_once alone and the
        # session really is resumed.
        self.marionette.set_prefs({
            "browser.sessionstore.resume_session_once": True,
            "browser.sessionstore.resuming_after_os_restart": True,
        })

        self.marionette.quit()
        saved_args = self.marionette.instance.app_args
        try:
            self.marionette.instance.app_args = ["-os-restarted"]
            self.marionette.start_session()
            self.marionette.set_context("chrome")
        finally:
            self.marionette.instance.app_args = saved_args

        self.wait_for_windows(TEST_WINDOWS, "Both fixture tabs should restore.")
        self._assert_availability_is_private()
