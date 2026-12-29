/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

type RemoteBlob = { path: string; data: Blob };
export type RemoteImage = string | RemoteBlob | null | undefined;
export type LocalImage = { url: string; path?: string };
type Screenshot = RemoteImage | LocalImage;

function isBlob(
  isLocal: true,
  image: Screenshot
): image is LocalImage & { path: string };
function isBlob(isLocal: false, image: Screenshot): image is RemoteBlob;
function isBlob(isLocal: boolean, image: Screenshot): boolean {
  if (!image || typeof image === "string" || !image.path) {
    return false;
  }
  return isLocal
    ? "url" in image && !!image.url
    : "data" in image && !!image.data;
}

// Share in-flight loads across cards. Both success and failure release the entry.
const pendingImages = new Map<string, Promise<void>>();

export function loadScreenshot(url: string): Promise<void> {
  const pending = pendingImages.get(url);
  if (pending) {
    return pending;
  }
  const load = new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve());
    image.addEventListener("error", reject);
    image.src = url;
  }).finally(() => pendingImages.delete(url));
  pendingImages.set(url, load);
  return load;
}

/**
 * List of helper functions for screenshot-based images.
 *
 * There are two kinds of images:
 * 1. Remote Image: This is the image from the main process and it refers to
 *    the image in the React props. This can either be an object with the `data`
 *    and `path` properties, if it is a blob, or a string, if it is a normal image.
 * 2. Local Image: This is the image object in the content process and it refers
 *    to the image *object* in the React component's state. All local image
 *    objects have the `url` property, and an additional property `path`, if they
 *    are blobs.
 */
export const ScreenshotUtils = {
  isBlob,

  // This should always be called with a remote image and not a local image.
  createLocalImageObject(remoteImage: RemoteImage): LocalImage | null {
    if (!remoteImage) {
      return null;
    }
    if (this.isBlob(false, remoteImage)) {
      return {
        url: globalThis.URL.createObjectURL(remoteImage.data),
        path: remoteImage.path,
      };
    }
    return { url: remoteImage };
  },

  // Revokes the object URL of the image if the local image is a blob.
  // This should always be called with a local image and not a remote image.
  maybeRevokeBlobObjectURL(localImage: LocalImage | null | undefined) {
    if (this.isBlob(true, localImage)) {
      globalThis.URL.revokeObjectURL(localImage.url);
    }
  },

  // Checks if remoteImage and localImage are the same.
  isRemoteImageLocal(
    localImage: LocalImage | null | undefined,
    remoteImage: RemoteImage
  ) {
    // Both remoteImage and localImage are present.
    if (remoteImage && localImage) {
      return this.isBlob(false, remoteImage)
        ? localImage.path === remoteImage.path
        : localImage.url === remoteImage;
    }

    // This will only handle the remaining three possible outcomes.
    // (i.e. everything except when both image and localImage are present)
    return !remoteImage && !localImage;
  },
};
