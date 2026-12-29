/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

onmessage = async ({ data: key }) => {
  try {
    const cache = await caches.open(key);
    const response = await cache.match("empty.html");
    postMessage({ value: await response?.text() });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
