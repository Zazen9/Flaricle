// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

use glean::net::{CapablePingUploadRequest, PingUploader, UploadResult};

/// Discard even deletion requests left in an upgraded profile without contacting a server.
#[derive(Debug)]
pub(crate) struct DiscardUploader;

impl PingUploader for DiscardUploader {
    fn upload(&self, _request: CapablePingUploadRequest) -> UploadResult {
        UploadResult::unrecoverable_failure()
    }
}
