/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

export function safeAnchorURL(url: string | undefined): string {
  if (!url) {
    return "";
  }

  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return "";
  }

  if (protocol === "https:" || protocol === "http:") {
    return url;
  }
  // eslint-disable-next-line no-console
  console.warn(`Protocol ${protocol} is not allowed for anchor targets.`);
  return "";
}
