# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import unittest
from unittest.mock import Mock

import psutil
from flaricle_tab_memory import snapshot


class SnapshotTests(unittest.TestCase):
    def test_retries_if_descendants_change(self):
        parent = Mock()
        parent.memory_full_info.return_value.pss = 30
        old, new = Mock(), Mock()
        old.memory_full_info.return_value.pss = 7
        new.memory_full_info.return_value.pss = 11
        parent.children.side_effect = [[old], [new], [new], [new]]
        self.assertEqual(snapshot(parent), {"processes": 2, "pss_bytes": 41})

    def test_retries_if_descendant_exits_during_read(self):
        parent, child = Mock(), Mock()
        parent.memory_full_info.return_value.pss = 30
        child.memory_full_info.side_effect = psutil.NoSuchProcess(123)
        parent.children.side_effect = [[child], [], []]
        self.assertEqual(snapshot(parent), {"processes": 1, "pss_bytes": 30})

    def test_never_publishes_partial_result(self):
        parent, child = Mock(), Mock()
        parent.memory_full_info.return_value.pss = 30
        child.memory_full_info.side_effect = psutil.NoSuchProcess(123)
        parent.children.return_value = [child]
        with self.assertRaises(RuntimeError):
            snapshot(parent)
